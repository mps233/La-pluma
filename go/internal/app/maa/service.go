package maa

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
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
	infraMaa "github.com/mps233/la-pluma/go/internal/infra/maa"
	"github.com/mps233/la-pluma/go/internal/infra/maa/results"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

const (
	dynamicTaskDir           = "_lapluma"
	sanitySearchLimit        = 16 * 1024 * 1024
	roguelikeProgressMaxRead = 1024 * 1024
)

var sanityMarker = []byte("SanityBeforeStage")

type Service struct {
	cfg                 config.Config
	logger              *slog.Logger
	runner              *infraMaa.Runner
	execution           *execution.Manager
	runs                *runapp.Service
	mu                  sync.Mutex
	onLine              func(stream, line string)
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

func NewService(cfg config.Config, logger *slog.Logger, runner *infraMaa.Runner, execMgr *execution.Manager, runs *runapp.Service) *Service {
	if logger == nil {
		logger = slog.Default()
	}
	return &Service{cfg: cfg, logger: logger, runner: runner, execution: execMgr, runs: runs}
}

func (s *Service) DefaultAddress() string {
	if v := strings.TrimSpace(s.cfg.Tuning.ADBAddress); v != "" {
		return v
	}
	return "127.0.0.1:16384"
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

func (s *Service) runProcess(ctx context.Context, runID string, req RunRequest) (infraMaa.Result, error) {
	lease, err := s.execution.Acquire(ctx, execution.Request{
		Source: req.TaskType, TaskName: stringPtr(req.TaskName), Command: stringPtr(req.Command), RunID: stringPtr(runID),
	})
	if err != nil {
		return infraMaa.Result{}, err
	}
	defer lease.Release()
	task, err := s.runner.Exec(ctx, req.Command, req.Args, infraMaa.ExecOptions{
		TaskName: req.TaskName, Wait: true, Dir: s.cfg.Paths.MaaConfigDir, Env: os.Environ(), OnLine: s.lineHandler(),
	})
	if err != nil {
		return infraMaa.Result{}, err
	}
	res := task.Wait(ctx)
	return res, res.Err
}

func commandResult(r infraMaa.Result) map[string]any {
	return map[string]any{"exitCode": r.ExitCode, "stdout": r.Stdout, "stderr": r.Stderr}
}

func copilotRaidArg(args []string) string {
	for i := 0; i < len(args); i++ {
		arg := strings.TrimSpace(args[i])
		var val string
		if arg == "--raid" && i+1 < len(args) {
			val = strings.ToLower(strings.TrimSpace(args[i+1]))
		} else if strings.HasPrefix(arg, "--raid=") {
			val = strings.ToLower(strings.TrimSpace(strings.TrimPrefix(arg, "--raid=")))
		}
		if val == "raid" || val == "both" || val == "normal" {
			return val
		}
	}
	return "normal"
}

func detectCopilotRaidStarted(logText string) bool {
	if strings.Contains(logText, `"is_raid":true`) || strings.Contains(logText, `"is_raid": true`) {
		return true
	}
	return strings.Count(logText, "CopilotListLoadTaskFileSuccess") >= 2
}

func (s *Service) startCopilotModeTracker(ctx context.Context, scope *runapp.Scope, req RunRequest) func() {
	if req.Command != "copilot" || scope == nil {
		return func() {}
	}
	raidArg := copilotRaidArg(req.Args)
	initialMode := "normal"
	if raidArg == "raid" {
		initialMode = "raid"
	}
	_, _ = scope.Progress(map[string]any{"currentMode": initialMode, "currentTask": req.TaskName}, nil)
	if raidArg != "both" || strings.TrimSpace(s.cfg.Paths.MaaStateDir) == "" {
		return func() {}
	}
	logPath := filepath.Join(s.cfg.Paths.MaaStateDir, "debug", "asst.log")
	var startOffset int64
	if info, err := os.Stat(logPath); err == nil {
		startOffset = info.Size()
	}
	tCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-tCtx.Done():
				return
			case <-ticker.C:
				info, err := os.Stat(logPath)
				if err != nil {
					continue
				}
				offset := startOffset
				if info.Size() < offset {
					offset = 0
				}
				if info.Size() <= offset {
					continue
				}
				f, err := os.Open(logPath)
				if err != nil {
					continue
				}
				buf := make([]byte, min(info.Size()-offset, 2*1024*1024))
				n, _ := f.ReadAt(buf, offset)
				_ = f.Close()
				if n > 0 && detectCopilotRaidStarted(string(buf[:n])) {
					_, _ = scope.Progress(map[string]any{"currentMode": "raid", "currentTask": req.TaskName}, nil)
					return
				}
			}
		}
	}()
	return func() { cancel(); <-done }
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

func (s *Service) Run(ctx context.Context, req RunRequest) (domainrun.DTO, bool, error) {
	if strings.TrimSpace(req.Command) == "" {
		return domainrun.DTO{}, false, apperrors.Validation("MAA_COMMAND_REQUIRED", "MAA 命令不能为空", nil)
	}
	if req.Command == "copilot" || req.Command == "ssscopilot" || req.Command == "paradoxcopilot" {
		infraMaa.InvalidateCopilotCache(s.cfg.Paths.MaaCacheDir, infraMaa.CopilotIDsFromArgs(req.Args))
	}
	if parentRunID := runapp.ParentRunID(ctx); parentRunID != "" {
		return s.runUnderParent(ctx, parentRunID, req)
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
			stopTracker := s.startCopilotModeTracker(actionCtx, scope, req)
			defer stopTracker()
			res, err := s.runProcess(actionCtx, scope.RunID(), req)
			if err != nil {
				return nil, err
			}
			return commandResult(res), nil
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

func (s *Service) runUnderParent(ctx context.Context, parentRunID string, req RunRequest) (domainrun.DTO, bool, error) {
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
	res, err := s.runProcess(ctx, parentRunID, req)
	if err != nil {
		_, _ = appendResult("failed", err)
		return parent, false, err
	}
	updated, err := appendResult("succeeded", nil)
	if err != nil {
		return domainrun.DTO{}, false, err
	}
	updated.Result = commandResult(res)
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
	var suffix [4]byte
	_, _ = rand.Read(suffix[:])
	taskID := fmt.Sprintf("task_%d_%s", time.Now().UnixNano(), hex.EncodeToString(suffix[:]))
	content, err := buildTaskFile(cfgMap)
	if err != nil {
		return domainrun.DTO{}, false, err
	}
	dir := filepath.Join(s.cfg.Paths.MaaConfigDir, "tasks", dynamicTaskDir)
	if err := jsonstore.EnsureDir(dir); err != nil {
		return domainrun.DTO{}, false, apperrors.WithStatus("MAA_TASK_FILE_FAILED", "无法创建动态任务目录", 500, false, map[string]any{"error": err.Error()})
	}
	taskPath := filepath.Join(dir, taskID+".json")
	if err := jsonstore.Write(taskPath, content, true); err != nil {
		return domainrun.DTO{}, false, apperrors.WithStatus("MAA_TASK_FILE_FAILED", "无法写入动态任务文件", 500, false, map[string]any{"error": err.Error()})
	}
	var once sync.Once
	cleanup := func() { once.Do(func() { _ = os.Remove(taskPath) }) }
	addr := strings.TrimSpace(options.Address)
	if addr == "" {
		addr = s.DefaultAddress()
	}
	args := []string{"--batch", filepath.ToSlash(filepath.Join(dynamicTaskDir, taskID)), "--addr", addr}
	if options.UserResource {
		args = append(args, "--user-resource")
	}
	run, replayed, err := s.Run(ctx, RunRequest{
		OperationID: "run_task", Command: "run", Args: args, TaskName: taskName, TaskType: taskType,
		LongTask: taskConfigHasLongTask(cfgMap), Wait: wait, Input: input,
		Metadata: map[string]any{"taskName": taskName, "taskType": taskType}, IdempotencyKey: idempotencyKey, OnFinish: cleanup,
	})
	if err != nil || replayed {
		cleanup()
	}
	return run, replayed, err
}

func (s *Service) StartGame(ctx context.Context, wait bool, idempotencyKey *string) (domainrun.DTO, bool, error) {
	return s.StartGameWithOptions(ctx, StartGameOptions{ClientType: "Official", StartGameEnabled: true, Wait: wait, IdempotencyKey: idempotencyKey})
}

func (s *Service) StartGameWithOptions(ctx context.Context, o StartGameOptions) (domainrun.DTO, bool, error) {
	ct, addr, acct := strings.TrimSpace(o.ClientType), strings.TrimSpace(o.Address), strings.TrimSpace(o.AccountName)
	if ct == "" {
		ct = "Official"
	}
	if addr == "" {
		addr = s.DefaultAddress()
	}
	if o.StartGameEnabled {
		args := []string{ct, "--addr", addr}
		if acct != "" {
			args = append(args, "--account-name", acct)
		}
		return s.Run(ctx, RunRequest{
			OperationID: "start_game", Command: "startup", Args: args, TaskName: "启动游戏", TaskType: "StartUp", Wait: o.Wait,
			Input:          map[string]any{"action": "start-game", "clientType": ct, "address": addr, "accountName": acct, "startGameEnabled": true},
			Metadata:       map[string]any{"taskName": "启动游戏", "taskType": "agent"},
			IdempotencyKey: o.IdempotencyKey,
		})
	}
	params := map[string]any{"start_game_enabled": false}
	if acct != "" {
		params["account_name"] = acct
	}
	return s.RunTaskWithOptions(ctx, map[string]any{"name": "启动游戏", "type": "StartUp", "client_type": ct, "params": params}, o.Wait, o.IdempotencyKey, RunTaskOptions{Address: addr})
}

func (s *Service) QueryCommand(ctx context.Context, command string, args []string) (infraMaa.Result, error) {
	task, err := s.runner.Exec(ctx, command, args, infraMaa.ExecOptions{Wait: true, Dir: s.cfg.Paths.MaaConfigDir, Env: os.Environ(), OnLine: s.lineHandler()})
	if err != nil {
		return infraMaa.Result{}, err
	}
	res := task.Wait(ctx)
	return res, res.Err
}

func (s *Service) StopCurrent(ctx context.Context) StopResult {
	current, hasRun := s.runs.Current()
	task, hasTask := s.runner.Current()
	running, activeRun := hasTask && task != nil && task.Running(), hasRun && !current.State.Terminal()
	if scope, ok := s.runs.Scope(current.RunID); ok && activeRun {
		if _, err := scope.Stop(ctx, runapp.StopRequest{
			StopResult: map[string]any{"stopped": true},
			StopProcess: func(stopCtx context.Context) error {
				return s.runner.Stop(stopCtx, 3*time.Second)
			},
			AbortOnProcessError: true, Force: true,
		}); err != nil {
			return StopResult{Message: "终止失败: " + err.Error(), Err: err}
		}
	} else if err := s.runner.Stop(ctx, 3*time.Second); err != nil {
		return StopResult{Message: "终止失败: " + err.Error(), Err: err}
	}
	if running || activeRun {
		return StopResult{Success: true, Message: "已发送终止请求"}
	}
	return StopResult{Message: "当前没有正在运行的任务"}
}

func (s *Service) Stop(ctx context.Context) error { return s.StopCurrent(ctx).Err }

func (s *Service) LatestSanity(_ context.Context) (results.SanityReading, bool, error) {
	debugDir := filepath.Join(s.cfg.Paths.MaaStateDir, "debug")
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
	debugDir := filepath.Join(s.cfg.Paths.MaaStateDir, "debug")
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

	progress, ok, err := scanLatestRoguelikeProgress(f, size)
	if err != nil {
		return results.RoguelikeProgress{}, false, err
	}
	if !ok && bakSize > 0 {
		if bf, bErr := os.Open(backupPath); bErr == nil {
			bProgress, bOK, bScanErr := scanLatestRoguelikeProgress(bf, bakSize)
			_ = bf.Close()
			if bScanErr == nil && bOK {
				progress, ok = bProgress, true
			}
		}
	}

	s.roguelikeMu.Lock()
	s.roguelikeSize, s.roguelikeModTime = size, mtime
	s.roguelikeBakSize, s.roguelikeBakModTime = bakSize, bakMtime
	s.roguelikeProgress, s.roguelikeOK, s.roguelikeValid = progress, ok, true
	s.roguelikeMu.Unlock()
	return progress, ok, nil
}

func scanLatestRoguelikeProgress(file *os.File, size int64) (results.RoguelikeProgress, bool, error) {
	if size <= 0 {
		return results.RoguelikeProgress{}, false, nil
	}
	window := size
	if window > roguelikeProgressMaxRead {
		window = roguelikeProgressMaxRead
	}
	buf, offset, read := make([]byte, window), size-window, int64(0)
	for read < window {
		n, err := file.ReadAt(buf[read:], offset+read)
		read += int64(n)
		if err != nil {
			if err == io.EOF {
				break
			}
			return results.RoguelikeProgress{}, false, err
		}
	}
	buf = buf[:read]
	if offset > 0 {
		if nl := bytes.IndexByte(buf, '\n'); nl >= 0 && nl+1 < len(buf) {
			buf = buf[nl+1:]
		}
	}
	progress, ok := results.LatestRoguelikeProgress(string(buf))
	return progress, ok, nil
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
	out := map[string]any{"tasks": norm}
	for _, k := range []string{"client_type", "clientType"} {
		if ct, ok := input[k].(string); ok && ct != "" {
			out["client_type"] = ct
			break
		}
	}
	return out, nil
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
	typ, _ := src["type"].(string)
	if strings.TrimSpace(topName) != "" {
		name = strings.TrimSpace(topName)
	}
	if name == "" {
		name = "MAA 任务"
	}
	if typ == "" {
		typ = "Custom"
	}
	return name, typ
}

func stringPtr(v string) *string {
	if v == "" {
		return nil
	}
	return &v
}

func asAnyArray(value any) ([]any, bool) {
	if value == nil {
		return nil, false
	}
	if typed, ok := value.([]any); ok {
		return typed, true
	}
	if k := reflect.ValueOf(value).Kind(); k != reflect.Slice && k != reflect.Array {
		return nil, false
	}
	data, err := json.Marshal(value)
	if err != nil {
		return nil, false
	}
	var res []any
	err = json.Unmarshal(data, &res)
	return res, err == nil
}
