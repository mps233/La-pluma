package maaworker

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/mps233/la-pluma/go/internal/infra/maacore"
	"github.com/mps233/la-pluma/go/internal/infra/process"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

const (
	defaultStopGrace = 5 * time.Second
	WorkerFlag       = "--maa-worker"
)

// Transport represents a running worker process (or an in-process pipe in tests).
type Transport interface {
	Stdin() io.Writer
	Stdout() io.Reader
	Kill() error
	Wait() error
}

// Spawner starts a fresh worker process.
type Spawner func() (Transport, error)

type osProcessTransport struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	stdout io.ReadCloser
}

func (t *osProcessTransport) Stdin() io.Writer { return t.stdin }
func (t *osProcessTransport) Stdout() io.Reader {
	return t.stdout
}
func (t *osProcessTransport) Kill() error {
	_ = t.stdin.Close()
	if t.cmd != nil && t.cmd.Process != nil {
		return t.cmd.Process.Kill()
	}
	return nil
}
func (t *osProcessTransport) Wait() error {
	if t.cmd == nil {
		return nil
	}
	return t.cmd.Wait()
}

// DefaultSpawner launches the current executable with --maa-worker.
func DefaultSpawner() (Transport, error) {
	exe, err := os.Executable()
	if err != nil {
		return nil, fmt.Errorf("maaworker: resolve executable: %w", err)
	}
	cmd := exec.Command(exe, WorkerFlag)
	process.HideWindow(cmd)
	cmd.Stderr = os.Stderr
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, fmt.Errorf("maaworker: stdin pipe: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, fmt.Errorf("maaworker: stdout pipe: %w", err)
	}
	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		_ = stdout.Close()
		return nil, fmt.Errorf("maaworker: start worker: %w", err)
	}
	return &osProcessTransport{cmd: cmd, stdin: stdin, stdout: stdout}, nil
}

type pendingCall struct {
	respCh  chan Message
	onEvent func(maacore.Event)
}

type activeProc struct {
	transport Transport
	writeMu   sync.Mutex
	enc       *json.Encoder

	mu      sync.Mutex
	pending map[uint64]*pendingCall
	closed  bool
	doneCh  chan struct{}
	exitErr error
}

func startActiveProc(tr Transport) *activeProc {
	p := &activeProc{
		transport: tr,
		enc:       json.NewEncoder(tr.Stdin()),
		pending:   map[uint64]*pendingCall{},
		doneCh:    make(chan struct{}),
	}
	go p.readLoop()
	return p
}

func (p *activeProc) readLoop() {
	defer func() {
		waitErr := p.transport.Wait()
		p.mu.Lock()
		p.closed = true
		p.exitErr = waitErr
		pending := p.pending
		p.pending = map[uint64]*pendingCall{}
		p.mu.Unlock()
		for _, call := range pending {
			select {
			case call.respCh <- Message{
				Kind:      "response",
				ErrorCode: "MAA_WORKER_CRASHED",
				Error:     "maa worker exited unexpectedly",
			}:
			default:
			}
		}
		close(p.doneCh)
	}()

	scanner := bufio.NewScanner(p.transport.Stdout())
	scanner.Buffer(make([]byte, 64*1024), maxLineBytes)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var msg Message
		if err := json.Unmarshal([]byte(line), &msg); err != nil {
			continue
		}
		p.mu.Lock()
		call := p.pending[msg.ID]
		if msg.Kind == "response" && call != nil {
			delete(p.pending, msg.ID)
		}
		p.mu.Unlock()
		if call == nil {
			continue
		}
		if msg.Kind == "event" && msg.Event != nil {
			if call.onEvent != nil {
				call.onEvent(*msg.Event)
			}
			continue
		}
		if msg.Kind == "response" {
			select {
			case call.respCh <- msg:
			default:
			}
		}
	}
}

func (p *activeProc) isAlive() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return !p.closed
}

func (p *activeProc) send(ctx context.Context, id uint64, method string, params any, onEvent func(maacore.Event)) (Message, error) {
	var raw json.RawMessage
	if params != nil {
		b, err := json.Marshal(params)
		if err != nil {
			return Message{}, err
		}
		raw = b
	}
	call := &pendingCall{respCh: make(chan Message, 1), onEvent: onEvent}
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return Message{}, errors.New("maaworker: process already exited")
	}
	p.pending[id] = call
	p.mu.Unlock()

	p.writeMu.Lock()
	err := p.enc.Encode(Request{ID: id, Method: method, Params: raw})
	p.writeMu.Unlock()
	if err != nil {
		p.mu.Lock()
		delete(p.pending, id)
		p.mu.Unlock()
		return Message{}, err
	}

	select {
	case msg := <-call.respCh:
		return msg, nil
	case <-p.doneCh:
		return Message{}, errors.New("maaworker: process exited while waiting for response")
	case <-ctx.Done():
		p.mu.Lock()
		delete(p.pending, id)
		p.mu.Unlock()
		return Message{}, ctx.Err()
	}
}

// Client supervises a single resident --maa-worker process.
type Client struct {
	spawner Spawner
	nextID  atomic.Uint64

	procMu sync.Mutex
	proc   *activeProc

	execMu      sync.Mutex
	running     atomic.Bool
	currentName atomic.Value
}

// NewClient constructs a worker supervisor using spawner (defaults to DefaultSpawner).
func NewClient(spawner Spawner) *Client {
	if spawner == nil {
		spawner = DefaultSpawner
	}
	c := &Client{spawner: spawner}
	c.currentName.Store("")
	return c
}

// Running reports whether a batch is currently executing.
func (c *Client) Running() bool { return c.running.Load() }

// CurrentTaskName returns the name of the active task batch, if any.
func (c *Client) CurrentTaskName() string {
	v, _ := c.currentName.Load().(string)
	return v
}

func (c *Client) ensureProc() (*activeProc, error) {
	c.procMu.Lock()
	defer c.procMu.Unlock()
	if c.proc != nil && c.proc.isAlive() {
		return c.proc, nil
	}
	tr, err := c.spawner()
	if err != nil {
		return nil, err
	}
	p := startActiveProc(tr)
	c.proc = p
	return p, nil
}

func (c *Client) dropProc(p *activeProc) {
	c.procMu.Lock()
	if c.proc == p {
		c.proc = nil
	}
	c.procMu.Unlock()
	if p != nil {
		_ = p.transport.Kill()
		<-p.doneCh
	}
}

// Version queries MaaCore's version from the resident worker.
func (c *Client) Version(ctx context.Context, core CoreInitParams) (VersionResponse, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	p, err := c.ensureProc()
	if err != nil {
		return VersionResponse{}, apperrors.WithStatus("MAA_WORKER_START_FAILED", err.Error(), 503, true, nil)
	}
	msg, err := p.send(ctx, c.nextID.Add(1), MethodVersion, core, nil)
	if err != nil {
		c.dropProc(p)
		return VersionResponse{}, apperrors.WithStatus("MAA_VERSION_FAILED", err.Error(), 503, true, nil)
	}
	if msg.Error != "" {
		return VersionResponse{}, mapWorkerError(msg.ErrorCode, msg.Error)
	}
	var out VersionResponse
	if err := json.Unmarshal(msg.Result, &out); err != nil {
		return VersionResponse{}, err
	}
	return out, nil
}

// RunBatch executes a task batch on the warm worker with strict single-flight serialization.
func (c *Client) RunBatch(ctx context.Context, req RunBatchRequest, onEvent func(maacore.Event)) (RunBatchResponse, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if !c.execMu.TryLock() {
		return RunBatchResponse{}, apperrors.WithStatus("MAA_TASK_BUSY", "已有任务正在运行", 409, true, nil)
	}
	defer c.execMu.Unlock()

	c.running.Store(true)
	c.currentName.Store(req.TaskName)
	defer func() {
		c.running.Store(false)
		c.currentName.Store("")
	}()

	p, err := c.ensureProc()
	if err != nil {
		return RunBatchResponse{}, apperrors.WithStatus("MAA_WORKER_START_FAILED", err.Error(), 503, true, nil)
	}

	msg, err := p.send(ctx, c.nextID.Add(1), MethodRunBatch, req, onEvent)
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			_ = c.stopProc(p, defaultStopGrace)
			if errors.Is(err, context.DeadlineExceeded) {
				return RunBatchResponse{Stopped: true, ErrorKind: "timeout"}, apperrors.WithStatus("MAA_TASK_TIMEOUT", "MAA 任务执行超时", 504, true, nil)
			}
			return RunBatchResponse{Stopped: true}, nil
		}
		c.dropProc(p)
		return RunBatchResponse{Failed: true, Error: err.Error()}, apperrors.WithStatus("MAA_WORKER_CRASHED", "MaaCore 工作进程异常退出，已自动重置", 503, true, map[string]any{"cause": err.Error()})
	}
	if msg.Error != "" {
		if msg.ErrorCode == "MAA_WORKER_CRASHED" {
			c.dropProc(p)
		}
		return RunBatchResponse{Failed: true, Error: msg.Error}, mapWorkerError(msg.ErrorCode, msg.Error)
	}
	var out RunBatchResponse
	if err := json.Unmarshal(msg.Result, &out); err != nil {
		return RunBatchResponse{Failed: true, Error: err.Error()}, err
	}
	return out, nil
}

// GetImage reads the latest cached PNG screenshot from an already-running worker
// without spawning a new process or blocking active task execution.
func (c *Client) GetImage(ctx context.Context) ([]byte, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	c.procMu.Lock()
	p := c.proc
	c.procMu.Unlock()
	if p == nil || !p.isAlive() {
		return nil, maacore.ErrSessionClosed
	}
	imgCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	msg, err := p.send(imgCtx, c.nextID.Add(1), MethodGetImage, nil, nil)
	if err != nil {
		return nil, err
	}
	if msg.Error != "" {
		return nil, mapWorkerError(msg.ErrorCode, msg.Error)
	}
	var out GetImageResponse
	if err := json.Unmarshal(msg.Result, &out); err != nil {
		return nil, err
	}
	if len(out.PNG) == 0 {
		return nil, maacore.ErrRejected
	}
	return out.PNG, nil
}

// EvalOCR runs MaaCore's offline OCR compatibility test inside a dedicated one-shot
// worker process so faulty GPU drivers or leaked GPU sessions never affect the
// resident task worker.
func (c *Client) EvalOCR(ctx context.Context, req EvalOCRRequest, onEvent func(maacore.Event)) (EvalOCRResponse, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	tr, err := c.spawner()
	if err != nil {
		return EvalOCRResponse{}, apperrors.WithStatus("MAA_WORKER_START_FAILED", err.Error(), 503, true, nil)
	}
	p := startActiveProc(tr)
	defer func() {
		shutCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		_, _ = p.send(shutCtx, c.nextID.Add(1), MethodShutdown, nil, nil)
		cancel()
		select {
		case <-p.doneCh:
		case <-time.After(1500 * time.Millisecond):
			_ = p.transport.Kill()
			<-p.doneCh
		}
	}()

	msg, err := p.send(ctx, c.nextID.Add(1), MethodEvalOCR, req, onEvent)
	if err != nil {
		_ = p.transport.Kill()
		if errors.Is(err, context.DeadlineExceeded) {
			return EvalOCRResponse{}, apperrors.WithStatus("MAA_OCR_EVAL_TIMEOUT", "OCR 兼容性测试超时，所选 GPU 或驱动可能存在卡死风险", 504, true, nil)
		}
		return EvalOCRResponse{}, apperrors.WithStatus("MAA_OCR_EVAL_CRASHED", "OCR 兼容性测试进程异常退出，所选 GPU 或推理后端可能不兼容", 503, true, map[string]any{"cause": err.Error()})
	}
	if msg.Error != "" {
		if msg.ErrorCode == "MAA_OCR_EVAL_UNSUPPORTED" {
			return EvalOCRResponse{}, apperrors.WithStatus("MAA_OCR_EVAL_UNSUPPORTED", "当前 MaaCore 版本不支持离线 OCR 兼容性测试，请更新至 v6.24.0+", 501, false, nil)
		}
		return EvalOCRResponse{}, mapWorkerError(msg.ErrorCode, msg.Error)
	}
	var out EvalOCRResponse
	if err := json.Unmarshal(msg.Result, &out); err != nil {
		return EvalOCRResponse{}, err
	}
	return out, nil
}

// Stop requests the active worker to stop its current batch and settle to idle.
// If the worker does not respond within grace, it is force-killed so the host app never hangs.
func (c *Client) Stop(ctx context.Context, grace time.Duration) error {
	if grace <= 0 {
		grace = defaultStopGrace
	}
	c.procMu.Lock()
	p := c.proc
	c.procMu.Unlock()
	if p == nil || !p.isAlive() {
		return nil
	}
	return c.stopProc(p, grace)
}

func (c *Client) stopProc(p *activeProc, grace time.Duration) error {
	stopCtx, cancel := context.WithTimeout(context.Background(), grace)
	defer cancel()
	_, err := p.send(stopCtx, c.nextID.Add(1), MethodStop, nil, nil)
	if err != nil {
		c.dropProc(p)
		return nil
	}
	return nil
}

// Restart cleanly terminates the resident worker so the next call loads updated Core/resources.
func (c *Client) Restart(ctx context.Context) error {
	if ctx == nil {
		ctx = context.Background()
	}
	c.procMu.Lock()
	p := c.proc
	c.proc = nil
	c.procMu.Unlock()
	if p == nil || !p.isAlive() {
		return nil
	}
	shutCtx, cancel := context.WithTimeout(ctx, defaultStopGrace)
	defer cancel()
	_, err := p.send(shutCtx, c.nextID.Add(1), MethodShutdown, nil, nil)
	if err != nil {
		_ = p.transport.Kill()
	}
	select {
	case <-p.doneCh:
	case <-time.After(2 * time.Second):
		_ = p.transport.Kill()
		<-p.doneCh
	}
	return nil
}

// Close shuts down the resident worker cleanly.
func (c *Client) Close(ctx context.Context) error {
	return c.Restart(ctx)
}

func mapWorkerError(code, msg string) error {
	switch code {
	case "MAA_CORE_NOT_FOUND":
		return apperrors.WithStatus("MAA_CORE_NOT_FOUND", "未找到 MaaCore 动态库，请先在设置中安装 MaaCore", 503, false, map[string]any{"detail": msg})
	case "MAA_TASK_BUSY":
		return apperrors.WithStatus("MAA_TASK_BUSY", "已有任务正在运行", 409, true, nil)
	case "MAA_CONNECT_FAILED":
		return apperrors.WithStatus("MAA_CONNECT_FAILED", "连接设备失败: "+msg, 503, true, map[string]any{"detail": msg})
	case "MAA_WORKER_CRASHED":
		return apperrors.WithStatus("MAA_WORKER_CRASHED", "MaaCore 工作进程异常退出，已自动重置", 503, true, map[string]any{"detail": msg})
	default:
		if code == "" {
			code = "MAA_COMMAND_FAILED"
		}
		return apperrors.WithStatus(code, msg, 500, true, nil)
	}
}
