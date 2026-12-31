package maaworker

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"runtime"
	"sort"
	"strings"
	"sync"

	"github.com/mps233/la-pluma/go/internal/infra/maacore"
)

const maxLineBytes = 16 * 1024 * 1024

// CoreOpener constructs a maacore.Core. Overridden in tests with maacore.OpenWithAPI.
type CoreOpener func(cfg maacore.CoreConfig) (*maacore.Core, error)

// Server hosts a warm MaaCore Core + Session inside the dedicated worker process.
type Server struct {
	opener CoreOpener

	writeMu sync.Mutex
	enc     *json.Encoder

	mu          sync.Mutex
	core        *maacore.Core
	coreKey     string
	session     *maacore.Session
	connKey     string
	userResLoad bool

	runMu      sync.Mutex
	runCancel  context.CancelFunc
	runActive  bool
	shutdownCh chan struct{}
}

// RunStdio runs the worker JSON-RPC server over os.Stdin / os.Stdout until EOF or shutdown.
func RunStdio(ctx context.Context) error {
	return RunServer(ctx, os.Stdin, os.Stdout, maacore.Open)
}

// RunServer runs the worker JSON-RPC server over arbitrary streams.
func RunServer(ctx context.Context, in io.Reader, out io.Writer, opener CoreOpener) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if opener == nil {
		opener = maacore.Open
	}
	srv := &Server{
		opener:     opener,
		enc:        json.NewEncoder(out),
		shutdownCh: make(chan struct{}),
	}
	defer srv.closeAll()

	scanner := bufio.NewScanner(in)
	scanner.Buffer(make([]byte, 64*1024), maxLineBytes)

	var wg sync.WaitGroup
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var req Request
		if err := json.Unmarshal([]byte(line), &req); err != nil {
			srv.sendError(0, "WORKER_BAD_REQUEST", err.Error())
			continue
		}
		switch req.Method {
		case MethodPing:
			srv.sendResult(req.ID, map[string]any{"ok": true})
		case MethodVersion:
			var params CoreInitParams
			_ = json.Unmarshal(req.Params, &params)
			ver, libPath, err := srv.handleVersion(params)
			if err != nil {
				code := "MAA_CORE_UNAVAILABLE"
				if errors.Is(err, maacore.ErrCoreNotFound) {
					code = "MAA_CORE_NOT_FOUND"
				}
				srv.sendError(req.ID, code, err.Error())
			} else {
				srv.sendResult(req.ID, VersionResponse{Version: ver, LibraryPath: libPath})
			}
		case MethodRunBatch:
			var params RunBatchRequest
			if err := json.Unmarshal(req.Params, &params); err != nil {
				srv.sendError(req.ID, "WORKER_BAD_REQUEST", err.Error())
				continue
			}
			wg.Add(1)
			go func(id uint64, p RunBatchRequest) {
				defer wg.Done()
				srv.handleRunBatch(ctx, id, p)
			}(req.ID, params)
		case MethodStop:
			err := srv.handleStop()
			if err != nil {
				srv.sendError(req.ID, "WORKER_STOP_FAILED", err.Error())
			} else {
				srv.sendResult(req.ID, map[string]any{"ok": true})
			}
		case MethodGetImage:
			pngBytes, err := srv.handleGetImage()
			if err != nil {
				srv.sendError(req.ID, "MAA_IMAGE_UNAVAILABLE", err.Error())
			} else {
				srv.sendResult(req.ID, GetImageResponse{PNG: pngBytes})
			}
		case MethodEvalOCR:
			var params EvalOCRRequest
			if err := json.Unmarshal(req.Params, &params); err != nil {
				srv.sendError(req.ID, "WORKER_BAD_REQUEST", err.Error())
				continue
			}
			srv.handleEvalOCR(req.ID, params)
		case MethodShutdown:
			_ = srv.handleStop()
			srv.closeAll()
			srv.sendResult(req.ID, map[string]any{"ok": true})
			wg.Wait()
			return nil
		default:
			srv.sendError(req.ID, "WORKER_UNKNOWN_METHOD", fmt.Sprintf("unknown method %q", req.Method))
		}
	}
	wg.Wait()
	return scanner.Err()
}

func (s *Server) sendMessage(msg Message) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	_ = s.enc.Encode(msg)
}

func (s *Server) sendResult(id uint64, result any) {
	raw, _ := json.Marshal(result)
	s.sendMessage(Message{Kind: "response", ID: id, Result: raw})
}

func (s *Server) sendError(id uint64, code, message string) {
	s.sendMessage(Message{Kind: "response", ID: id, Error: message, ErrorCode: code})
}

func (s *Server) sendEvent(id uint64, ev maacore.Event) {
	cp := ev
	s.sendMessage(Message{Kind: "event", ID: id, Event: &cp})
}

func buildStaticOptions(gpuOCR string) map[maacore.StaticOptionKey]string {
	opts := map[maacore.StaticOptionKey]string{}
	trimmed := strings.TrimSpace(gpuOCR)
	if trimmed == "" || trimmed == "-1" || strings.EqualFold(trimmed, "cpu") {
		opts[maacore.StaticOptionCpuOCR] = "true"
	} else {
		opts[maacore.StaticOptionGpuOCR] = trimmed
	}
	return opts
}

func defaultConnectionConfig() string {
	switch runtime.GOOS {
	case "darwin":
		return "CompatMac"
	case "linux":
		return "CompatPOSIXShell"
	default:
		return "General"
	}
}

func (s *Server) ensureCore(params CoreInitParams) (*maacore.Core, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := strings.Join([]string{params.CoreDir, params.ResourceDir, params.StateDir, params.GPUOCR}, "|")
	if s.core != nil && s.coreKey == key {
		return s.core, nil
	}
	if s.session != nil {
		_ = s.session.Close()
		s.session = nil
		s.connKey = ""
	}
	if s.core != nil {
		_ = s.core.Close()
		s.core = nil
		s.coreKey = ""
	}
	core, err := s.opener(maacore.CoreConfig{
		LibraryPath:     params.CoreDir,
		UserDir:         params.StateDir,
		ResourceDir:     params.ResourceDir,
		UserResourceDir: params.UserResourceDir,
		StaticOptions:   buildStaticOptions(params.GPUOCR),
	})
	if err != nil {
		return nil, err
	}
	s.core = core
	s.coreKey = key
	s.userResLoad = params.UserResourceDir != ""
	return core, nil
}

func (s *Server) handleVersion(params CoreInitParams) (string, string, error) {
	core, err := s.ensureCore(params)
	if err != nil {
		return "", "", err
	}
	ver, err := core.Version()
	if err != nil {
		return "", "", err
	}
	return ver, core.LibraryPath(), nil
}

func (s *Server) ensureSession(ctx context.Context, core *maacore.Core, conn ConnectionParams, loadUserRes bool, userResDir string) (*maacore.Session, error) {
	s.mu.Lock()
	if loadUserRes && strings.TrimSpace(userResDir) != "" {
		// Always reload user resource overlay when requested so dynamic tasks pick up edits.
		_ = core.LoadResource(userResDir)
		s.userResLoad = true
	}
	cfgName := strings.TrimSpace(conn.Config)
	if cfgName == "" {
		cfgName = defaultConnectionConfig()
	}
	touchMode := normalizeTouchMode(conn.TouchMode)
	adbPath := strings.TrimSpace(conn.ADBPath)
	address := strings.TrimSpace(conn.Address)
	if strings.EqualFold(touchMode, "MacPlayTools") {
		adbPath = ""
	}
	if strings.EqualFold(touchMode, "MaaFw") {
		adbPath = "N/A"
		address = "N/A"
		cfgName = "N/A"
	}
	boolStr := func(v bool) string {
		if v {
			return "1"
		}
		return "0"
	}
	extrasDigest := applyConnectionExtras(core, conn.ConnectionExtras)
	key := strings.Join([]string{
		adbPath, address, cfgName, touchMode, conn.ClientType,
		boolStr(conn.DeploymentWithPause), boolStr(conn.AdbLiteEnabled), extrasDigest,
	}, "|")

	if s.session != nil && s.connKey == key {
		sess := s.session
		s.mu.Unlock()
		if connected, err := sess.Connected(); err == nil && connected {
			return sess, nil
		}
		if _, err := sess.Connect(ctx, maacore.ConnectConfig{
			ADBPath: adbPath,
			Address: address,
			Config:  cfgName,
		}); err != nil {
			return nil, err
		}
		return sess, nil
	}

	if s.session != nil {
		old := s.session
		s.session = nil
		s.connKey = ""
		s.mu.Unlock()
		_ = old.Close()
		s.mu.Lock()
	}

	instOpts := map[maacore.InstanceOptionKey]string{
		maacore.InstanceOptionDeploymentWithPause: boolStr(conn.DeploymentWithPause),
		maacore.InstanceOptionAdbLiteEnabled:      boolStr(conn.AdbLiteEnabled),
	}
	if touchMode != "" {
		instOpts[maacore.InstanceOptionTouchMode] = touchMode
	}
	if strings.TrimSpace(conn.ClientType) != "" {
		instOpts[maacore.InstanceOptionClientType] = strings.TrimSpace(conn.ClientType)
	}
	sess, err := core.NewSession(maacore.SessionOptions{Options: instOpts})
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	s.session = sess
	s.connKey = key
	s.mu.Unlock()

	if _, err := sess.Connect(ctx, maacore.ConnectConfig{
		ADBPath: adbPath,
		Address: address,
		Config:  cfgName,
	}); err != nil {
		return nil, err
	}
	return sess, nil
}

func (s *Server) handleGetImage() ([]byte, error) {
	s.mu.Lock()
	sess := s.session
	s.mu.Unlock()
	if sess == nil {
		return nil, maacore.ErrSessionClosed
	}
	return sess.GetImage()
}

func (s *Server) handleRunBatch(parentCtx context.Context, reqID uint64, req RunBatchRequest) {
	s.runMu.Lock()
	if s.runActive {
		s.runMu.Unlock()
		s.sendError(reqID, "MAA_TASK_BUSY", "worker is already running a task batch")
		return
	}
	runCtx, cancel := context.WithCancel(parentCtx)
	s.runActive = true
	s.runCancel = cancel
	s.runMu.Unlock()

	var releaseOnce sync.Once
	releaseRun := func() {
		releaseOnce.Do(func() {
			cancel()
			s.runMu.Lock()
			s.runActive = false
			s.runCancel = nil
			s.runMu.Unlock()
		})
	}
	defer releaseRun()

	if req.Connection.GPUOCR != "" && req.Core.GPUOCR == "" {
		req.Core.GPUOCR = req.Connection.GPUOCR
	}
	core, err := s.ensureCore(req.Core)
	if err != nil {
		code := "MAA_CORE_UNAVAILABLE"
		if errors.Is(err, maacore.ErrCoreNotFound) {
			code = "MAA_CORE_NOT_FOUND"
		}
		releaseRun()
		s.sendError(reqID, code, err.Error())
		return
	}

	sess, err := s.ensureSession(runCtx, core, req.Connection, req.LoadUserResource, req.Core.UserResourceDir)
	if err != nil {
		releaseRun()
		s.sendError(reqID, "MAA_CONNECT_FAILED", err.Error())
		return
	}

	outcomes, runErr := sess.RunBatch(runCtx, req.Tasks, func(ev maacore.Event) {
		s.sendEvent(reqID, ev)
	})
	// Release platform screen capture streams (e.g. macOS MacSCK) when the batch settles.
	_ = sess.ReleaseScreencap()

	wire := make([]TaskOutcomeWire, 0, len(outcomes))
	var anyFailed, anyStopped bool
	for _, o := range outcomes {
		wire = append(wire, TaskOutcomeWire{
			TaskID:        o.TaskID,
			TerminalEvent: o.TerminalEvent,
			Succeeded:     o.Succeeded,
			Stopped:       o.Stopped,
			Failed:        o.Failed,
		})
		if o.Failed {
			anyFailed = true
		}
		if o.Stopped {
			anyStopped = true
		}
	}

	resp := RunBatchResponse{
		Outcomes: wire,
		Stopped:  anyStopped || errors.Is(runErr, context.Canceled),
		Failed:   anyFailed,
	}
	if runErr != nil && !errors.Is(runErr, context.Canceled) {
		resp.Failed = true
		resp.Error = runErr.Error()
		if errors.Is(runErr, context.DeadlineExceeded) {
			resp.ErrorKind = "timeout"
		}
	}
	// Release runActive before writing the terminal response so an immediate
	// back-to-back RunBatch from the client never races with our defer cleanup.
	releaseRun()
	s.sendResult(reqID, resp)
}

func (s *Server) handleStop() error {
	s.runMu.Lock()
	cancel := s.runCancel
	s.runMu.Unlock()
	if cancel != nil {
		cancel()
	}
	s.mu.Lock()
	sess := s.session
	s.mu.Unlock()
	if sess != nil {
		_ = sess.Stop()
		_ = sess.WaitIdle(context.Background())
	}
	return nil
}

func (s *Server) closeAll() {
	s.mu.Lock()
	sess := s.session
	core := s.core
	s.session = nil
	s.core = nil
	s.connKey = ""
	s.coreKey = ""
	s.mu.Unlock()

	if sess != nil {
		_ = sess.Close()
	}
	if core != nil {
		_ = core.Close()
	}
}

func normalizeTouchMode(mode string) string {
	trimmed := strings.TrimSpace(mode)
	if strings.EqualFold(trimmed, "MaaFwAdb") {
		return "MaaTouch"
	}
	return trimmed
}

func applyConnectionExtras(core *maacore.Core, extras map[string]json.RawMessage) string {
	if core == nil || len(extras) == 0 {
		return ""
	}
	keys := make([]string, 0, len(extras))
	for k := range extras {
		if strings.TrimSpace(k) != "" {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	var b strings.Builder
	for _, k := range keys {
		raw := strings.TrimSpace(string(extras[k]))
		if raw == "" {
			continue
		}
		_ = core.SetConnectionExtras(k, raw)
		b.WriteString(k)
		b.WriteByte('=')
		b.WriteString(raw)
		b.WriteByte(';')
	}
	return b.String()
}

func (s *Server) handleEvalOCR(reqID uint64, req EvalOCRRequest) {
	core, err := s.ensureCore(req.Core)
	if err != nil {
		code := "MAA_CORE_UNAVAILABLE"
		if errors.Is(err, maacore.ErrCoreNotFound) {
			code = "MAA_CORE_NOT_FOUND"
		}
		s.sendError(reqID, code, err.Error())
		return
	}
	var seq uint64
	ok, err := core.EvalOCR(req.RequestJSON, func(msg maacore.MessageID, detailsJSON string) {
		seq++
		ev := maacore.Event{
			MessageID: msg,
			Type:      msg.String(),
			Raw:       json.RawMessage(detailsJSON),
			Sequence:  seq,
		}
		var body struct {
			What    string          `json:"what"`
			Details json.RawMessage `json:"details"`
		}
		if json.Unmarshal([]byte(detailsJSON), &body) == nil {
			ev.What = body.What
			ev.Details = body.Details
		}
		s.sendEvent(reqID, ev)
	})
	if err != nil {
		code := "MAA_OCR_EVAL_FAILED"
		if errors.Is(err, maacore.ErrUnsupportedSymbol) {
			code = "MAA_OCR_EVAL_UNSUPPORTED"
		}
		s.sendError(reqID, code, err.Error())
		return
	}
	s.sendResult(reqID, EvalOCRResponse{OK: ok})
}
