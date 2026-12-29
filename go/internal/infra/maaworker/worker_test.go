package maaworker

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/infra/maacore"
)

type pipeTransport struct {
	stdinW  *io.PipeWriter
	stdoutR *io.PipeReader
	cancel  context.CancelFunc
	doneCh  chan struct{}
}

func (p *pipeTransport) Stdin() io.Writer  { return p.stdinW }
func (p *pipeTransport) Stdout() io.Reader { return p.stdoutR }
func (p *pipeTransport) Kill() error {
	p.cancel()
	_ = p.stdinW.Close()
	_ = p.stdoutR.Close()
	return nil
}
func (p *pipeTransport) Wait() error {
	<-p.doneCh
	return nil
}

type mockNativeAPI struct {
	mu           sync.Mutex
	openCount    *atomic.Int32
	connCount    *atomic.Int32
	cb           maacore.CallbackFunc
	connected    bool
	running      atomic.Bool
	nextTaskID   int32
	nextAsyncID  int32
	tasks        []maacore.TaskID
	holdRun      bool
	instanceOpts map[maacore.InstanceOptionKey]string
	pngFrame     []byte
}

func (m *mockNativeAPI) SetUserDir(string) bool                               { return true }
func (m *mockNativeAPI) LoadResource(string) bool                             { return true }
func (m *mockNativeAPI) SetStaticOption(maacore.StaticOptionKey, string) bool { return true }
func (m *mockNativeAPI) SetInstanceOption(_ uintptr, key maacore.InstanceOptionKey, val string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.instanceOpts == nil {
		m.instanceOpts = make(map[maacore.InstanceOptionKey]string)
	}
	m.instanceOpts[key] = val
	return true
}
func (m *mockNativeAPI) GetImage(uintptr) ([]byte, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.pngFrame) == 0 {
		return nil, false
	}
	return append([]byte(nil), m.pngFrame...), true
}
func (m *mockNativeAPI) SetTaskParams(uintptr, maacore.TaskID, string) bool { return true }
func (m *mockNativeAPI) BackToHome(uintptr) bool                            { return true }
func (m *mockNativeAPI) GetVersion() string                                 { return "v6.23.5" }
func (m *mockNativeAPI) Close() error                                       { return nil }
func (m *mockNativeAPI) Destroy(uintptr)                                    {}

func (m *mockNativeAPI) CreateEx(cb maacore.CallbackFunc) (uintptr, func(), error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.cb = cb
	return 1, func() {}, nil
}

func (m *mockNativeAPI) AppendTask(_ uintptr, _, _ string) maacore.TaskID {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.nextTaskID++
	id := maacore.TaskID(m.nextTaskID)
	m.tasks = append(m.tasks, id)
	return id
}

func (m *mockNativeAPI) Start(uintptr) bool {
	if !m.running.CompareAndSwap(false, true) {
		return false
	}
	go func() {
		m.mu.Lock()
		cb := m.cb
		ids := append([]maacore.TaskID{}, m.tasks...)
		m.tasks = nil
		hold := m.holdRun
		m.mu.Unlock()

		for _, id := range ids {
			b, _ := json.Marshal(map[string]any{"taskid": id, "taskchain": "Fight"})
			cb(maacore.MsgTaskChainStart, string(b))
		}
		if hold {
			return
		}
		for _, id := range ids {
			b, _ := json.Marshal(map[string]any{"taskid": id, "taskchain": "Fight", "what": "SubTaskExtraInfo"})
			cb(maacore.MsgTaskChainCompleted, string(b))
		}
		cb(maacore.MsgAllTasksCompleted, `{}`)
		m.running.Store(false)
	}()
	return true
}

func (m *mockNativeAPI) Stop(uintptr) bool {
	go func() {
		time.Sleep(15 * time.Millisecond)
		m.mu.Lock()
		cb := m.cb
		lastID := m.nextTaskID
		m.mu.Unlock()
		b, _ := json.Marshal(map[string]any{"taskid": lastID, "taskchain": "Fight"})
		if cb != nil {
			cb(maacore.MsgTaskChainStopped, string(b))
		}
		m.running.Store(false)
	}()
	return true
}

func (m *mockNativeAPI) Running(uintptr) bool { return m.running.Load() }
func (m *mockNativeAPI) Connected(uintptr) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.connected
}

func (m *mockNativeAPI) AsyncConnect(_ uintptr, _, _, _ string, _ bool) maacore.AsyncID {
	m.mu.Lock()
	m.nextAsyncID++
	id := maacore.AsyncID(m.nextAsyncID)
	m.connCount.Add(1)
	m.mu.Unlock()
	go func() {
		m.mu.Lock()
		m.connected = true
		cb := m.cb
		m.mu.Unlock()
		b, _ := json.Marshal(map[string]any{
			"what":          "Connect",
			"async_call_id": int32(id),
			"details":       map[string]any{"ret": true},
		})
		cb(maacore.MsgAsyncCallInfo, string(b))
	}()
	return id
}

func newPipeSpawner(openCount, connCount *atomic.Int32, holdRun *atomic.Bool) Spawner {
	return func() (Transport, error) {
		inR, inW := io.Pipe()
		outR, outW := io.Pipe()
		ctx, cancel := context.WithCancel(context.Background())
		doneCh := make(chan struct{})
		go func() {
			defer close(doneCh)
			defer outW.Close()
			_ = RunServer(ctx, inR, outW, func(cfg maacore.CoreConfig) (*maacore.Core, error) {
				openCount.Add(1)
				api := &mockNativeAPI{
					openCount: openCount,
					connCount: connCount,
					holdRun:   holdRun != nil && holdRun.Load(),
				}
				return maacore.OpenWithAPI(api, cfg)
			})
		}()
		return &pipeTransport{stdinW: inW, stdoutR: outR, cancel: cancel, doneCh: doneCh}, nil
	}
}

func TestWorkerWarmReuseAcrossBatches(t *testing.T) {
	var opens, conns atomic.Int32
	client := NewClient(newPipeSpawner(&opens, &conns, nil))
	defer client.Close(context.Background())

	ver, err := client.Version(context.Background(), CoreInitParams{CoreDir: "/core", ResourceDir: "/res"})
	if err != nil || ver.Version != "v6.23.5" {
		t.Fatalf("Version() = %+v, %v", ver, err)
	}

	req := RunBatchRequest{
		Core:       CoreInitParams{CoreDir: "/core", ResourceDir: "/res"},
		Connection: ConnectionParams{ADBPath: "/usr/bin/adb", Address: "127.0.0.1:16384"},
		Tasks:      []maacore.TaskSpec{{Type: "Award", Params: json.RawMessage(`{}`)}},
		TaskName:   "batch-1",
	}

	var events int
	resp1, err := client.RunBatch(context.Background(), req, func(maacore.Event) { events++ })
	if err != nil || len(resp1.Outcomes) != 1 || !resp1.Outcomes[0].Succeeded {
		t.Fatalf("batch 1 failed: resp=%+v err=%v", resp1, err)
	}
	if events == 0 {
		t.Fatalf("expected live events during batch 1")
	}

	resp2, err := client.RunBatch(context.Background(), req, nil)
	if err != nil || len(resp2.Outcomes) != 1 || !resp2.Outcomes[0].Succeeded {
		t.Fatalf("batch 2 failed: resp=%+v err=%v", resp2, err)
	}
	if opens.Load() != 1 || conns.Load() != 1 {
		t.Fatalf("expected warm reuse (opens=1, conns=1), got opens=%d conns=%d", opens.Load(), conns.Load())
	}
}

func TestWorkerConcurrentStopAndRestart(t *testing.T) {
	var opens, conns atomic.Int32
	var hold atomic.Bool
	hold.Store(true)
	client := NewClient(newPipeSpawner(&opens, &conns, &hold))
	defer client.Close(context.Background())

	req := RunBatchRequest{
		Core:       CoreInitParams{CoreDir: "/core", ResourceDir: "/res"},
		Connection: ConnectionParams{ADBPath: "/usr/bin/adb", Address: "127.0.0.1:16384"},
		Tasks:      []maacore.TaskSpec{{Type: "Fight", Params: json.RawMessage(`{"stage":"1-7"}`)}},
		TaskName:   "long-fight",
	}

	done := make(chan RunBatchResponse, 1)
	go func() {
		resp, _ := client.RunBatch(context.Background(), req, nil)
		done <- resp
	}()

	time.Sleep(30 * time.Millisecond)
	if err := client.Stop(context.Background(), 2*time.Second); err != nil {
		t.Fatalf("Stop error: %v", err)
	}

	select {
	case resp := <-done:
		if !resp.Stopped {
			t.Fatalf("expected Stopped=true, got %+v", resp)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for stopped batch")
	}

	// Restart should recycle the worker so next call opens a fresh core.
	hold.Store(false)
	if err := client.Restart(context.Background()); err != nil {
		t.Fatalf("Restart error: %v", err)
	}
	resp, err := client.RunBatch(context.Background(), req, nil)
	if err != nil || !resp.Outcomes[0].Succeeded {
		t.Fatalf("batch after restart failed: resp=%+v err=%v", resp, err)
	}
	if opens.Load() != 2 {
		t.Fatalf("expected opens=2 after restart, got %d", opens.Load())
	}
}

func TestWorkerGetImageAndInstanceOptions(t *testing.T) {
	var opens, conns atomic.Int32
	var mu sync.Mutex
	var lastAPI *mockNativeAPI
	wantPNG := []byte("\x89PNG\r\n\x1a\nworker-cached-frame")

	spawner := func() (Transport, error) {
		inR, inW := io.Pipe()
		outR, outW := io.Pipe()
		ctx, cancel := context.WithCancel(context.Background())
		doneCh := make(chan struct{})
		go func() {
			defer close(doneCh)
			defer outW.Close()
			_ = RunServer(ctx, inR, outW, func(cfg maacore.CoreConfig) (*maacore.Core, error) {
				opens.Add(1)
				api := &mockNativeAPI{
					openCount: &opens,
					connCount: &conns,
					pngFrame:  wantPNG,
				}
				mu.Lock()
				lastAPI = api
				mu.Unlock()
				return maacore.OpenWithAPI(api, cfg)
			})
		}()
		return &pipeTransport{stdinW: inW, stdoutR: outR, cancel: cancel, doneCh: doneCh}, nil
	}

	client := NewClient(spawner)
	defer client.Close(context.Background())

	// Before any worker is spawned, GetImage is non-spawning and returns ErrSessionClosed.
	if img, err := client.GetImage(context.Background()); !errors.Is(err, maacore.ErrSessionClosed) || len(img) != 0 {
		t.Fatalf("idle GetImage() = %q, %v; want nil, ErrSessionClosed", img, err)
	}
	if opens.Load() != 0 {
		t.Fatalf("idle GetImage() spawned worker (opens=%d)", opens.Load())
	}

	req := RunBatchRequest{
		Core: CoreInitParams{CoreDir: "/core", ResourceDir: "/res"},
		Connection: ConnectionParams{
			ADBPath:             "/usr/bin/adb",
			Address:             "127.0.0.1:16384",
			TouchMode:           "maatouch",
			DeploymentWithPause: true,
			AdbLiteEnabled:      true,
		},
		Tasks:    []maacore.TaskSpec{{Type: "Award", Params: json.RawMessage(`{}`)}},
		TaskName: "opts-check",
	}
	if _, err := client.RunBatch(context.Background(), req, nil); err != nil {
		t.Fatalf("RunBatch failed: %v", err)
	}

	mu.Lock()
	api := lastAPI
	mu.Unlock()
	api.mu.Lock()
	gotPause := api.instanceOpts[maacore.InstanceOptionDeploymentWithPause]
	gotLite := api.instanceOpts[maacore.InstanceOptionAdbLiteEnabled]
	api.mu.Unlock()
	if gotPause != "1" || gotLite != "1" {
		t.Fatalf("instance options = pause:%q adblite:%q, want 1/1", gotPause, gotLite)
	}

	img, err := client.GetImage(context.Background())
	if err != nil {
		t.Fatalf("warm GetImage() error: %v", err)
	}
	if string(img) != string(wantPNG) {
		t.Fatalf("warm GetImage() = %q, want %q", img, wantPNG)
	}

	// Flipping DeploymentWithPause invalidates connKey and reconnects with updated option.
	req.Connection.DeploymentWithPause = false
	if _, err := client.RunBatch(context.Background(), req, nil); err != nil {
		t.Fatalf("second RunBatch failed: %v", err)
	}
	if conns.Load() != 2 {
		t.Fatalf("expected reconnect when DeploymentWithPause changes, conns=%d", conns.Load())
	}
}
