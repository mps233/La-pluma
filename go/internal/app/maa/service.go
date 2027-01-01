package maa

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"time"

	runapp "github.com/mps233/la-pluma/go/internal/app/agentrun"
	"github.com/mps233/la-pluma/go/internal/app/execution"
	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	"github.com/mps233/la-pluma/go/internal/infra/maa/results"
	"github.com/mps233/la-pluma/go/internal/infra/maacore"
	"github.com/mps233/la-pluma/go/internal/infra/maaworker"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

const (
	sanitySearchLimit        = 16 * 1024 * 1024
	roguelikeProgressMaxRead = 16 * 1024 * 1024
	maxRecentCallbackEvents  = 2000
)

var sanityMarker = []byte("SanityBeforeStage")

// ConnectionResolver resolves the active device connection settings (from Profiles).
type ConnectionResolver func() maaworker.ConnectionParams

// CopilotURIResolver downloads and normalizes a prts:// or maa:// URI to a local JSON path.
type CopilotURIResolver func(ctx context.Context, uri, raidMode string) (string, error)

type Service struct {
	cfg            config.Config
	logger         *slog.Logger
	worker         *maaworker.Client
	execution      *execution.Manager
	runs           *runapp.Service
	resolveCon     ConnectionResolver
	resolveCopilot CopilotURIResolver

	mu     sync.Mutex
	onLine func(stream, line string)

	// In-memory ring of recent native callback lines emitted by the resident worker.
	eventMu           sync.Mutex
	recentCallbacks   []string
	liveSanity        results.SanityReading
	liveSanityOK      bool
	liveRoguelikeLog  strings.Builder
	liveRoguelikeProg results.RoguelikeProgress
	liveRoguelikeOK   bool

	// File-stat cache for fallback asst.log scanning (when process restarted).
	sanityMu            sync.Mutex
	sanitySize          int64
	sanityModTime       time.Time
	sanityBakSize       int64
	sanityBakModTime    time.Time
	sanityReading       results.SanityReading
	sanityOK            bool
	sanityValid         bool
	roguelikeMu         sync.Mutex
	roguelikeSize       int64
	roguelikeModTime    time.Time
	roguelikeBakSize    int64
	roguelikeBakModTime time.Time
	roguelikeProgress   results.RoguelikeProgress
	roguelikeOK         bool
	roguelikeValid      bool
}

type RunRequest struct {
	OperationID    string
	Command        string
	Args           []string
	TaskName       string
	TaskType       string
	LongTask       bool
	Wait           bool
	Input          any
	Metadata       any
	Trigger        any
	IdempotencyKey *string
	OnFinish       func()
}

type RunTaskOptions struct {
	OperationID  string
	Address      string
	UserResource bool
}

type StartGameOptions struct {
	ClientType       string
	Address          string
	AccountName      string
	StartGameEnabled bool
	Wait             bool
	IdempotencyKey   *string
}

type StopResult struct {
	Success bool
	Message string
	Err     error
}

func NewService(cfg config.Config, logger *slog.Logger, worker *maaworker.Client, execMgr *execution.Manager, runs *runapp.Service) *Service {
	if logger == nil {
		logger = slog.Default()
	}
	if worker == nil {
		worker = maaworker.NewClient(nil)
	}
	return &Service{cfg: cfg, logger: logger, worker: worker, execution: execMgr, runs: runs}
}

func (s *Service) SetConnectionResolver(fn ConnectionResolver) {
	s.mu.Lock()
	s.resolveCon = fn
	s.mu.Unlock()
}

func (s *Service) SetCopilotURIResolver(fn CopilotURIResolver) {
	s.mu.Lock()
	s.resolveCopilot = fn
	s.mu.Unlock()
}

// SetWorker replaces the underlying worker client (used in integration tests).
func (s *Service) SetWorker(worker *maaworker.Client) {
	if worker == nil {
		return
	}
	s.mu.Lock()
	s.worker = worker
	s.mu.Unlock()
}

func (s *Service) fallbackAddress() string {
	if v := strings.TrimSpace(s.cfg.Tuning.ADBAddress); v != "" {
		return v
	}
	return "127.0.0.1:16384"
}

func (s *Service) DefaultAddress() string {
	s.mu.Lock()
	resolver := s.resolveCon
	s.mu.Unlock()
	if resolver != nil {
		if v := strings.TrimSpace(resolver().Address); v != "" {
			return v
		}
	}
	return s.fallbackAddress()
}

func (s *Service) SetLineHandler(handler func(stream, line string)) {
	s.mu.Lock()
	s.onLine = handler
	s.mu.Unlock()
}

func (s *Service) lineHandler() func(stream, line string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.onLine
}

func (s *Service) connectionParams(addrOverride, clientTypeOverride string) maaworker.ConnectionParams {
	s.mu.Lock()
	resolver := s.resolveCon
	s.mu.Unlock()
	var conn maaworker.ConnectionParams
	if resolver != nil {
		conn = resolver()
	}
	if strings.TrimSpace(conn.ADBPath) == "" {
		conn.ADBPath = s.cfg.Tuning.ADBPath
	}
	if strings.TrimSpace(conn.Address) == "" {
		conn.Address = s.fallbackAddress()
	}
	if strings.TrimSpace(conn.ClientType) == "" {
		conn.ClientType = s.cfg.Tuning.MAAClientType
	}
	if strings.TrimSpace(addrOverride) != "" {
		conn.Address = strings.TrimSpace(addrOverride)
	}
	if strings.TrimSpace(clientTypeOverride) != "" {
		conn.ClientType = strings.TrimSpace(clientTypeOverride)
	}
	return conn
}

func (s *Service) coreInitParams(gpuOCR string) maaworker.CoreInitParams {
	return maaworker.CoreInitParams{
		CoreDir:         s.cfg.Paths.MaaCoreDir(),
		ResourceDir:     s.cfg.Paths.MaaResourceDir(),
		UserResourceDir: s.cfg.Paths.MaaUserResourceDir(),
		StateDir:        s.cfg.Paths.MaaStateDir(),
		GPUOCR:          gpuOCR,
	}
}

// CoreVersion queries the native MaaCore version via the resident worker.
func (s *Service) CoreVersion(ctx context.Context) (string, error) {
	resp, err := s.worker.Version(ctx, s.coreInitParams(""))
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(resp.Version), nil
}

// RestartWorker recycles the resident worker so updated Core/resources take effect immediately.
func (s *Service) RestartWorker(ctx context.Context) error {
	return s.worker.Restart(ctx)
}

// CachedFrame returns the latest PNG screenshot cached in memory by the resident
// MaaCore session when a task is actively running (zero extra ADB round-trip).
func (s *Service) CachedFrame(ctx context.Context) ([]byte, error) {
	if running, _ := s.TaskRunning(); !running {
		return nil, maacore.ErrSessionClosed
	}
	return s.worker.GetImage(ctx)
}

// Close shuts down the resident worker cleanly.
func (s *Service) Close(ctx context.Context) error {
	_ = s.Stop(ctx)
	return s.worker.Close(ctx)
}

// TaskRunning reports whether the worker is actively executing a batch and its name.
func (s *Service) TaskRunning() (bool, string) {
	return s.worker.Running(), s.worker.CurrentTaskName()
}

// RecentCallbacks returns a copy of recent native callback lines emitted by the worker.
func (s *Service) RecentCallbacks(limit int) []string {
	s.eventMu.Lock()
	defer s.eventMu.Unlock()
	if limit <= 0 || limit > len(s.recentCallbacks) {
		limit = len(s.recentCallbacks)
	}
	start := len(s.recentCallbacks) - limit
	out := make([]string, limit)
	copy(out, s.recentCallbacks[start:])
	return out
}

func formatCallbackLine(ev maacore.Event) string {
	raw := strings.TrimSpace(string(ev.Raw))
	if raw == "" {
		raw = "{}"
	}
	return fmt.Sprintf("%s%s %s", results.CallbackMarker, ev.Type, raw)
}

func nativeEventStream(ev maacore.Event, line string) string {
	switch ev.MessageID {
	case maacore.MsgTaskChainError, maacore.MsgSubTaskError, maacore.MsgInternalError, maacore.MsgInitFailed:
		return "error"
	case maacore.MsgTaskChainStopped, maacore.MsgSubTaskStopped:
		return "warn"
	case maacore.MsgSubTaskStart:
		if strings.Contains(line, "FightMissionFailed") {
			return "error"
		}
		if strings.Contains(line, "StageDrops-Stars-3") || strings.Contains(line, "StageDrops-Adverse") || strings.Contains(line, "StageDrops-Stars-Adverse") {
			return "stdout"
		}
		return "debug"
	case maacore.MsgSubTaskCompleted, maacore.MsgAllTasksCompleted:
		return "debug"
	case maacore.MsgConnectionInfo:
		if ev.What == "ScreencapCost" || ev.What == "EmulatorFPS" {
			return "debug"
		}
		return "stdout"
	case maacore.MsgSubTaskExtraInfo:
		if ev.What == "RecruitSpecialTag" || ev.What == "RecruitNoPermit" {
			return "warn"
		}
		return "stdout"
	default:
		return "stdout"
	}
}

func (s *Service) recordNativeEvent(ev maacore.Event, scope *runapp.Scope, req RunRequest) {
	line := formatCallbackLine(ev)
	if onLine := s.lineHandler(); onLine != nil {
		onLine(nativeEventStream(ev, line), line)
	}

	s.eventMu.Lock()
	s.recentCallbacks = append(s.recentCallbacks, line)
	if len(s.recentCallbacks) > maxRecentCallbackEvents {
		s.recentCallbacks = s.recentCallbacks[len(s.recentCallbacks)-maxRecentCallbackEvents:]
	}
	if ev.What == "SanityBeforeStage" || strings.Contains(line, "SanityBeforeStage") {
		if reading, ok := results.LatestSanityState(line); ok {
			s.liveSanity = reading
			s.liveSanityOK = true
		}
	}
	if strings.Contains(ev.TaskChain, "Roguelike") || strings.Contains(ev.TaskChain, "Reclamation") || strings.Contains(ev.What, "BlackFlow") || strings.Contains(ev.What, "Roguelike") {
		if ev.MessageID == maacore.MsgTaskChainStart {
			s.liveRoguelikeLog.Reset()
		}
		s.liveRoguelikeLog.WriteString(line)
		s.liveRoguelikeLog.WriteByte('\n')
		if prog, ok := results.LatestRoguelikeProgress(s.liveRoguelikeLog.String()); ok {
			s.liveRoguelikeProg = prog
			s.liveRoguelikeOK = true
		}
	}
	s.eventMu.Unlock()

	if scope != nil && req.Command == "copilot" && detectCopilotRaidStarted(line) {
		_, _ = scope.Progress(map[string]any{"currentMode": "raid", "currentTask": req.TaskName}, nil)
	}
}

func (s *Service) runCompiledBatch(ctx context.Context, runID string, scope *runapp.Scope, req RunRequest, batch compiledBatch) (map[string]any, error) {
	lease, err := s.execution.Acquire(ctx, execution.Request{
		Source: req.TaskType, TaskName: stringPtr(req.TaskName), Command: stringPtr(req.Command), RunID: stringPtr(runID),
	})
	if err != nil {
		return nil, err
	}
	defer lease.Release()

	conn := s.connectionParams(batch.Address, batch.ClientType)
	var logBuf strings.Builder
	resp, err := s.worker.RunBatch(ctx, maaworker.RunBatchRequest{
		Core:             s.coreInitParams(conn.GPUOCR),
		Connection:       conn,
		Tasks:            batch.Tasks,
		LoadUserResource: batch.LoadUserResource,
		TaskName:         req.TaskName,
	}, func(ev maacore.Event) {
		line := formatCallbackLine(ev)
		if logBuf.Len() < 2*1024*1024 {
			logBuf.WriteString(line)
			logBuf.WriteByte('\n')
		}
		s.recordNativeEvent(ev, scope, req)
	})
	if err != nil {
		return nil, err
	}
	if resp.Failed {
		msg := strings.TrimSpace(resp.Error)
		if msg == "" {
			msg = "MaaCore 任务执行失败"
		}
		return nil, apperrors.WithStatus("MAA_COMMAND_FAILED", msg, 500, true, map[string]any{
			"outcomes": resp.Outcomes,
			"stdout":   logBuf.String(),
		})
	}
	return map[string]any{
		"exitCode": 0,
		"stdout":   logBuf.String(),
		"stderr":   "",
		"stopped":  resp.Stopped,
		"outcomes": resp.Outcomes,
	}, nil
}

func detectCopilotRaidStarted(logText string) bool {
	if strings.Contains(logText, `"is_raid":true`) || strings.Contains(logText, `"is_raid": true`) {
		return true
	}
	return strings.Count(logText, "CopilotListLoadTaskFileSuccess") >= 2
}

func IsLongTask(taskType, command string) bool {
	for _, candidate := range []string{taskType, command} {
		switch strings.ToLower(strings.TrimSpace(candidate)) {
		case "roguelike", "reclamation", "reclamationalgorithm":
			return true
		}
	}
	return false
}

func (s *Service) withTaskTimeout(parent context.Context, req RunRequest) (context.Context, context.CancelFunc) {
	timeout := s.cfg.Tuning.ResolveTaskTimeout(req.LongTask || IsLongTask(req.TaskType, req.Command))
	if timeout <= 0 {
		return parent, func() {}
	}
	return context.WithTimeout(parent, timeout)
}

func (s *Service) resolveBatchCopilotURIs(ctx context.Context, batch compiledBatch) (compiledBatch, error) {
	s.mu.Lock()
	resolver := s.resolveCopilot
	s.mu.Unlock()

	for i, spec := range batch.Tasks {
		if spec.Type != "Copilot" && spec.Type != "SSSCopilot" && spec.Type != "ParadoxCopilot" {
			continue
		}
		var params map[string]any
		if err := json.Unmarshal(spec.Params, &params); err != nil {
			continue
		}
		raidMode, _ := params["_raid_mode"].(string)
		_, hasRaidMeta := params["_raid_mode"]
		delete(params, "_raid_mode")

		filename, _ := params["filename"].(string)
		lower := strings.ToLower(strings.TrimSpace(filename))
		if strings.HasPrefix(lower, "prts://") || strings.HasPrefix(lower, "maa://") {
			if resolver == nil {
				return compiledBatch{}, apperrors.WithStatus("COPILOT_RESOLVER_UNAVAILABLE", "作业 URI 解析服务未初始化", 503, false, map[string]any{"uri": filename})
			}
			localPath, err := resolver(ctx, filename, raidMode)
			if err != nil {
				return compiledBatch{}, err
			}
			params["filename"] = localPath
			encoded, err := json.Marshal(params)
			if err != nil {
				return compiledBatch{}, err
			}
			batch.Tasks[i].Params = encoded
		} else if hasRaidMeta {
			encoded, err := json.Marshal(params)
			if err == nil {
				batch.Tasks[i].Params = encoded
			}
		}
	}
	return batch, nil
}

func (s *Service) Run(ctx context.Context, req RunRequest) (domainrun.DTO, bool, error) {
	batch, err := compileCommandRequest(req.Command, req.Args)
	if err != nil {
		return domainrun.DTO{}, false, err
	}
	batch, err = s.resolveBatchCopilotURIs(ctx, batch)
	if err != nil {
		return domainrun.DTO{}, false, err
	}
	return s.executeBatch(ctx, req, batch)
}

func (s *Service) executeBatch(ctx context.Context, req RunRequest, batch compiledBatch) (domainrun.DTO, bool, error) {
	if parentRunID := runapp.ParentRunID(ctx); parentRunID != "" {
		return s.runUnderParent(ctx, parentRunID, req, batch)
	}
	opID := req.OperationID
	if opID == "" {
		opID = "run_task"
	}
	scope, replayed, err := s.runs.Open(runapp.Request{
		OperationID: opID, IdempotencyKey: req.IdempotencyKey, Input: req.Input, Metadata: req.Metadata, Trigger: req.Trigger,
	})
	if err != nil {
		return domainrun.DTO{}, false, err
	}
	run, _ := scope.Run()
	if replayed {
		return run, true, nil
	}
	exec := func(c context.Context) (domainrun.DTO, bool, error) {
		if req.OnFinish != nil {
			defer req.OnFinish()
		}
		dto, err := scope.Execute(c, func(actionCtx context.Context) (any, error) {
			return s.runCompiledBatch(actionCtx, scope.RunID(), scope, req, batch)
		})
		return dto, false, err
	}
	if req.Wait {
		runCtx, cancel := s.withTaskTimeout(ctx, req)
		defer cancel()
		return exec(runCtx)
	}
	go func() {
		bgCtx, cancel := s.withTaskTimeout(context.Background(), req)
		defer cancel()
		if _, _, err := exec(bgCtx); err != nil {
			s.logger.Warn("background MAA task failed", "run_id", run.RunID, "error", err)
		}
	}()
	return run, false, nil
}

func (s *Service) runUnderParent(ctx context.Context, parentRunID string, req RunRequest, batch compiledBatch) (domainrun.DTO, bool, error) {
	if req.OnFinish != nil {
		defer req.OnFinish()
	}
	scope, ok := runapp.ScopeFrom(ctx)
	if !ok || scope.RunID() != parentRunID {
		scope, ok = s.runs.Scope(parentRunID)
	}
	if !ok {
		return domainrun.DTO{}, false, apperrors.WithStatus("AGENT_RUN_NOT_FOUND", "父级 Agent run 不存在", 404, false, map[string]any{"runId": parentRunID})
	}
	parent, ok := scope.Run()
	if !ok {
		return domainrun.DTO{}, false, apperrors.WithStatus("AGENT_RUN_NOT_FOUND", "父级 Agent run 不存在", 404, false, map[string]any{"runId": parentRunID})
	}
	if parent.State.Terminal() {
		return parent, false, apperrors.WithStatus("AGENT_RUN_NOT_RUNNING", "父级 Agent run 已结束", 409, false, map[string]any{"runId": parentRunID, "state": parent.State})
	}
	appendResult := func(state string, cause error) (domainrun.DTO, error) {
		entry := map[string]any{"taskName": req.TaskName, "taskType": req.TaskType, "command": req.Command, "state": state}
		if cause != nil {
			entry["error"] = cause.Error()
		}
		return scope.Progress(nil, append(append([]any{}, parent.TaskResults...), entry))
	}
	res, err := s.runCompiledBatch(ctx, parentRunID, scope, req, batch)
	if err != nil {
		_, _ = appendResult("failed", err)
		return parent, false, err
	}
	updated, err := appendResult("succeeded", nil)
	if err != nil {
		return domainrun.DTO{}, false, err
	}
	updated.Result = res
	return updated, false, nil
}

func (s *Service) RunTask(ctx context.Context, input any, wait bool, idempotencyKey *string) (domainrun.DTO, bool, error) {
	return s.RunTaskWithOptions(ctx, input, wait, idempotencyKey, RunTaskOptions{})
}

func (s *Service) RunTaskWithOptions(ctx context.Context, input any, wait bool, idempotencyKey *string, options RunTaskOptions) (domainrun.DTO, bool, error) {
	cfgMap, ok := input.(map[string]any)
	if !ok {
		return domainrun.DTO{}, false, apperrors.Validation("AGENT_VALIDATION_TASK_CONFIG_INVALID", "taskConfig 必须是对象", nil)
	}
	taskName, taskType := taskIdentity(cfgMap)
	content, err := buildTaskFile(cfgMap)
	if err != nil {
		return domainrun.DTO{}, false, err
	}
	addr := strings.TrimSpace(options.Address)
	if addr == "" {
		if rawAddr, ok := cfgMap["address"].(string); ok {
			addr = strings.TrimSpace(rawAddr)
		}
	}
	batch, err := compileTaskFile(content, addr, options.UserResource)
	if err != nil {
		return domainrun.DTO{}, false, err
	}
	opID := strings.TrimSpace(options.OperationID)
	if opID == "" {
		opID = "run_task"
	}
	return s.executeBatch(ctx, RunRequest{
		OperationID: opID, Command: "run", TaskName: taskName, TaskType: taskType,
		LongTask: taskConfigHasLongTask(cfgMap), Wait: wait, Input: input,
		Metadata: map[string]any{"taskName": taskName, "taskType": taskType}, IdempotencyKey: idempotencyKey,
	}, batch)
}

func (s *Service) StartGame(ctx context.Context, wait bool, idempotencyKey *string) (domainrun.DTO, bool, error) {
	return s.StartGameWithOptions(ctx, StartGameOptions{ClientType: "Official", StartGameEnabled: true, Wait: wait, IdempotencyKey: idempotencyKey})
}

func (s *Service) StartGameWithOptions(ctx context.Context, o StartGameOptions) (domainrun.DTO, bool, error) {
	ct, addr, acct := strings.TrimSpace(o.ClientType), strings.TrimSpace(o.Address), strings.TrimSpace(o.AccountName)
	if ct == "" {
		ct = "Official"
	}
	effectiveAddr := addr
	if effectiveAddr == "" {
		effectiveAddr = s.DefaultAddress()
	}
	params := map[string]any{"client_type": ct, "start_game_enabled": o.StartGameEnabled}
	if acct != "" {
		params["account_name"] = acct
	}
	rawParams, _ := json.Marshal(params)
	batch := compiledBatch{
		Tasks:      []maacore.TaskSpec{{Type: "StartUp", Params: rawParams}},
		Address:    addr,
		ClientType: ct,
	}
	return s.executeBatch(ctx, RunRequest{
		OperationID: "start_game", Command: "startup", TaskName: "启动游戏", TaskType: "StartUp", Wait: o.Wait,
		Input:          map[string]any{"action": "start-game", "clientType": ct, "address": effectiveAddr, "accountName": acct, "startGameEnabled": o.StartGameEnabled},
		Metadata:       map[string]any{"taskName": "启动游戏", "taskType": "agent"},
		IdempotencyKey: o.IdempotencyKey,
	}, batch)
}

func (s *Service) StopCurrent(ctx context.Context) StopResult {
	current, hasRun := s.runs.Current()
	running := s.worker.Running()
	activeRun := hasRun && !current.State.Terminal()
	if scope, ok := s.runs.Scope(current.RunID); ok && activeRun {
		if _, err := scope.Stop(ctx, runapp.StopRequest{
			StopResult: map[string]any{"stopped": true},
			StopProcess: func(stopCtx context.Context) error {
				return s.worker.Stop(stopCtx, 5*time.Second)
			},
			AbortOnProcessError: true, Force: true,
		}); err != nil {
			return StopResult{Message: "终止失败: " + err.Error(), Err: err}
		}
	} else if err := s.worker.Stop(ctx, 5*time.Second); err != nil {
		return StopResult{Message: "终止失败: " + err.Error(), Err: err}
	}
	if running || activeRun {
		return StopResult{Success: true, Message: "已发送终止请求"}
	}
	return StopResult{Message: "当前没有正在运行的任务"}
}

func (s *Service) Stop(ctx context.Context) error { return s.StopCurrent(ctx).Err }

func (s *Service) LatestSanity(_ context.Context) (results.SanityReading, bool, error) {
	s.eventMu.Lock()
	if s.liveSanityOK {
		r := s.liveSanity
		s.eventMu.Unlock()
		return r, true, nil
	}
	s.eventMu.Unlock()

	debugDir := s.cfg.Paths.MaaLogDir()
	primaryPath := filepath.Join(debugDir, "asst.log")
	backupPath := filepath.Join(debugDir, "asst.bak.log")

	f, err := os.Open(primaryPath)
	if err != nil {
		return results.SanityReading{}, false, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return results.SanityReading{}, false, err
	}
	size, mtime := info.Size(), info.ModTime()
	bakSize, bakMtime := int64(-1), time.Time{}
	if bakInfo, bakErr := os.Stat(backupPath); bakErr == nil {
		bakSize, bakMtime = bakInfo.Size(), bakInfo.ModTime()
	}

	s.sanityMu.Lock()
	if s.sanityValid && s.sanitySize == size && s.sanityModTime.Equal(mtime) && s.sanityBakSize == bakSize && s.sanityBakModTime.Equal(bakMtime) {
		r, ok := s.sanityReading, s.sanityOK
		s.sanityMu.Unlock()
		return r, ok, nil
	}
	s.sanityMu.Unlock()

	reading, ok, err := scanLatestSanity(f, size)
	if err != nil {
		return results.SanityReading{}, false, err
	}
	if !ok && bakSize > 0 {
		if bf, bErr := os.Open(backupPath); bErr == nil {
			bReading, bOK, bScanErr := scanLatestSanity(bf, bakSize)
			_ = bf.Close()
			if bScanErr == nil && bOK {
				reading, ok = bReading, true
			}
		}
	}

	s.sanityMu.Lock()
	s.sanitySize, s.sanityModTime = size, mtime
	s.sanityBakSize, s.sanityBakModTime = bakSize, bakMtime
	s.sanityReading, s.sanityOK, s.sanityValid = reading, ok, true
	s.sanityMu.Unlock()
	return reading, ok, nil
}

func scanLatestSanity(file *os.File, size int64) (results.SanityReading, bool, error) {
	if size <= 0 {
		return results.SanityReading{}, false, nil
	}
	window := size
	if window > sanitySearchLimit {
		window = sanitySearchLimit
	}
	buf, offset, read := make([]byte, window), size-window, int64(0)
	for read < window {
		n, err := file.ReadAt(buf[read:], offset+read)
		read += int64(n)
		if err != nil {
			if err == io.EOF {
				break
			}
			return results.SanityReading{}, false, err
		}
	}
	buf = buf[:read]
	for end := len(buf); end > 0; {
		idx := bytes.LastIndex(buf[:end], sanityMarker)
		if idx < 0 {
			break
		}
		start := bytes.LastIndexByte(buf[:idx], '\n') + 1
		lineEnd := len(buf)
		if next := bytes.IndexByte(buf[idx:], '\n'); next >= 0 {
			lineEnd = idx + next
		}
		if reading, ok := results.LatestSanityState(string(buf[start:lineEnd])); ok {
			return reading, true, nil
		}
		end = idx
	}
	return results.SanityReading{}, false, nil
}

func (s *Service) LatestRoguelikeProgress(_ context.Context) (results.RoguelikeProgress, bool, error) {
	s.eventMu.Lock()
	if s.liveRoguelikeOK {
		p := s.liveRoguelikeProg
		s.eventMu.Unlock()
		return p, true, nil
	}
	s.eventMu.Unlock()

	debugDir := s.cfg.Paths.MaaLogDir()
	primaryPath := filepath.Join(debugDir, "asst.log")
	backupPath := filepath.Join(debugDir, "asst.bak.log")

	f, err := os.Open(primaryPath)
	if err != nil {
		return results.RoguelikeProgress{}, false, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return results.RoguelikeProgress{}, false, err
	}
	size, mtime := info.Size(), info.ModTime()
	bakSize, bakMtime := int64(-1), time.Time{}
	if bakInfo, bakErr := os.Stat(backupPath); bakErr == nil {
		bakSize, bakMtime = bakInfo.Size(), bakInfo.ModTime()
	}

	s.roguelikeMu.Lock()
	if s.roguelikeValid && s.roguelikeSize == size && s.roguelikeModTime.Equal(mtime) && s.roguelikeBakSize == bakSize && s.roguelikeBakModTime.Equal(bakMtime) {
		p, ok := s.roguelikeProgress, s.roguelikeOK
		s.roguelikeMu.Unlock()
		return p, ok, nil
	}
	s.roguelikeMu.Unlock()

	primaryLines, hasPrimaryStart, err := extractRoguelikeCallbackLines(f, size)
	if err != nil {
		return results.RoguelikeProgress{}, false, err
	}
	combined := primaryLines
	if !hasPrimaryStart && bakSize > 0 {
		if bf, bErr := os.Open(backupPath); bErr == nil {
			bakLines, _, bScanErr := extractRoguelikeCallbackLines(bf, bakSize)
			_ = bf.Close()
			if bScanErr == nil && bakLines != "" {
				combined = bakLines + primaryLines
			}
		}
	}
	progress, ok := results.LatestRoguelikeProgress(combined)

	s.roguelikeMu.Lock()
	s.roguelikeSize, s.roguelikeModTime = size, mtime
	s.roguelikeBakSize, s.roguelikeBakModTime = bakSize, bakMtime
	s.roguelikeProgress, s.roguelikeOK, s.roguelikeValid = progress, ok, true
	s.roguelikeMu.Unlock()
	return progress, ok, nil
}

func extractRoguelikeCallbackLines(file *os.File, size int64) (string, bool, error) {
	if size <= 0 {
		return "", false, nil
	}
	window := size
	if window > roguelikeProgressMaxRead {
		window = roguelikeProgressMaxRead
	}
	offset := size - window
	sr := io.NewSectionReader(file, offset, window)
	scanner := bufio.NewScanner(sr)
	scanner.Buffer(make([]byte, 64*1024), 1024*1024)
	var filtered strings.Builder
	hasTaskChainStart := false
	firstLine := true
	for scanner.Scan() {
		line := scanner.Text()
		if firstLine && offset > 0 {
			firstLine = false
			continue
		}
		firstLine = false
		if !strings.Contains(line, results.CallbackMarker) {
			continue
		}
		if !strings.Contains(line, "Roguelike") && !strings.Contains(line, "Reclamation") && !strings.Contains(line, "BlackFlow") {
			continue
		}
		if strings.Contains(line, "TaskChainStart") {
			hasTaskChainStart = true
		}
		filtered.WriteString(line)
		filtered.WriteByte('\n')
	}
	if err := scanner.Err(); err != nil {
		return "", false, err
	}
	return filtered.String(), hasTaskChainStart, nil
}

func buildTaskFile(input map[string]any) (map[string]any, error) {
	tasks := []any{input}
	if raw, has := input["tasks"]; has {
		arr, ok := asAnyArray(raw)
		if !ok {
			return nil, apperrors.Validation("AGENT_VALIDATION_TASK_CONFIG_INVALID", "taskConfig.tasks 必须是数组", nil)
		}
		tasks = arr
	}
	norm := make([]any, 0, len(tasks))
	for _, item := range tasks {
		task, ok := item.(map[string]any)
		if !ok {
			return nil, apperrors.Validation("AGENT_VALIDATION_TASK_CONFIG_INVALID", "任务配置必须是对象", nil)
		}
		params, _ := task["params"].(map[string]any)
		if params == nil {
			params = map[string]any{}
		}
		if task["type"] == "StartUp" {
			if _, ok := params["start_game_enabled"]; !ok {
				params["start_game_enabled"] = true
			}
		}
		entry := map[string]any{"name": task["name"], "type": task["type"], "params": params}
		for _, k := range []string{"strategy", "condition", "variants"} {
			if v, ok := task[k]; ok {
				entry[k] = v
			}
		}
		if entry["name"] == nil || entry["name"] == "" || entry["type"] == nil || entry["type"] == "" {
			return nil, apperrors.Validation("AGENT_VALIDATION_TASK_CONFIG_INVALID", "任务 name 和 type 不能为空", nil)
		}
		norm = append(norm, entry)
	}
	if needsLeadingStartUp(norm) {
		norm = append([]any{map[string]any{
			"name":   "启动游戏",
			"type":   "StartUp",
			"params": map[string]any{"start_game_enabled": true},
		}}, norm...)
	}
	out := map[string]any{"tasks": norm}
	for _, k := range []string{"client_type", "clientType"} {
		if ct, ok := input[k].(string); ok && ct != "" {
			out["client_type"] = ct
			break
		}
	}
	return out, nil
}

func needsLeadingStartUp(tasks []any) bool {
	if len(tasks) == 0 {
		return false
	}
	hasLongGameTask := false
	for _, item := range tasks {
		rec, ok := item.(map[string]any)
		if !ok {
			continue
		}
		typ, _ := rec["type"].(string)
		if strings.EqualFold(strings.TrimSpace(typ), "StartUp") {
			return false
		}
		if IsLongTask(typ, "") {
			hasLongGameTask = true
		}
	}
	return hasLongGameTask
}

func taskConfigHasLongTask(input map[string]any) bool {
	if tasks, ok := asAnyArray(input["tasks"]); ok && len(tasks) > 0 {
		for _, item := range tasks {
			if rec, ok := item.(map[string]any); ok {
				if typ, _ := rec["type"].(string); IsLongTask(typ, "") {
					return true
				}
			}
		}
		return false
	}
	typ, _ := input["type"].(string)
	return IsLongTask(typ, "")
}

func taskIdentity(input map[string]any) (string, string) {
	topName, _ := input["name"].(string)
	src := input
	if tasks, ok := asAnyArray(input["tasks"]); ok && len(tasks) > 0 {
		foundPrimary := false
		for _, raw := range tasks {
			item, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			typ, _ := item["type"].(string)
			if typ != "StartUp" && typ != "CloseDown" {
				src = item
				foundPrimary = true
				break
			}
		}
		if !foundPrimary {
			if first, ok := tasks[0].(map[string]any); ok {
				src = first
			}
		}
	}
	name, _ := src["name"].(string)
	if topName != "" {
		name = topName
	}
	typ, _ := src["type"].(string)
	if name == "" {
		name = typ
	}
	if name == "" {
		name = "自定义任务"
	}
	if typ == "" {
		typ = "custom"
	}
	return name, typ
}

func asAnyArray(v any) ([]any, bool) {
	if v == nil {
		return nil, false
	}
	if arr, ok := v.([]any); ok {
		return arr, true
	}
	rv := reflect.ValueOf(v)
	if rv.Kind() != reflect.Slice {
		return nil, false
	}
	out := make([]any, rv.Len())
	for i := 0; i < rv.Len(); i++ {
		out[i] = rv.Index(i).Interface()
	}
	return out, true
}

func stringPtr(s string) *string { return &s }
