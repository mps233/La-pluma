package maa

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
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

const dynamicTaskDir = "_lapluma"

// isCopilotCommand reports whether a maa command downloads PRTS copilot files
// into maa-cli's cache.
func isCopilotCommand(command string) bool {
	switch command {
	case "copilot", "ssscopilot", "paradoxcopilot":
		return true
	default:
		return false
	}
}

// Service executes MAA CLI commands through the shared execution lease and
// records every accepted side effect as a durable Agent run.
type Service struct {
	cfg       config.Config
	logger    *slog.Logger
	runner    *infraMaa.Runner
	execution *execution.Manager
	runs      *runapp.Service

	mu     sync.Mutex
	onLine func(stream, line string)

	// sanityCache holds the last sanity scan. /tasks/status carries the reading and is polled every
	// 2 s while a task runs, so without a cache each poll would read up to 16 MiB of asst.log. The
	// file's size and mtime decide whether the previous scan is still current.
	sanityMu      sync.Mutex
	sanitySize    int64
	sanityModTime time.Time
	sanityReading results.SanityReading
	sanityOK      bool
	sanityValid   bool
}

type RunRequest struct {
	OperationID    string
	Command        string
	Args           []string
	TaskName       string
	TaskType       string
	Wait           bool
	Input          any
	Metadata       any
	Trigger        any
	IdempotencyKey *string
	// OnFinish runs once after the command completes (including background runs).
	OnFinish func()
}

func NewService(cfg config.Config, logger *slog.Logger, runner *infraMaa.Runner, executionManager *execution.Manager, runs *runapp.Service) *Service {
	if logger == nil {
		logger = slog.Default()
	}
	return &Service{cfg: cfg, logger: logger, runner: runner, execution: executionManager, runs: runs}
}

// DefaultAddress is the configured ADB address fallback.
func (s *Service) DefaultAddress() string {
	return s.defaultAddress()
}

func (s *Service) defaultAddress() string {
	if value := strings.TrimSpace(s.cfg.Tuning.ADBAddress); value != "" {
		return value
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

func (s *Service) Run(ctx context.Context, request RunRequest) (domainrun.DTO, bool, error) {
	if strings.TrimSpace(request.Command) == "" {
		return domainrun.DTO{}, false, apperrors.Validation("MAA_COMMAND_REQUIRED", "MAA 命令不能为空", nil)
	}
	// maa-cli reuses <cache>/copilot/<id>.json without checking the remote
	// content. Drop the cached copies for the requested copilots so an edited
	// job is fetched again instead of replaying its old formation.
	if isCopilotCommand(request.Command) {
		infraMaa.InvalidateCopilotCache(s.cfg.Paths.MaaCacheDir, infraMaa.CopilotIDsFromArgs(request.Args))
	}
	if parentRunID := runapp.ParentRunID(ctx); parentRunID != "" {
		return s.runUnderParent(ctx, parentRunID, request)
	}
	operationID := request.OperationID
	if operationID == "" {
		operationID = "run_task"
	}
	scope, replayed, err := s.runs.Open(runapp.Request{
		OperationID:    operationID,
		IdempotencyKey: request.IdempotencyKey,
		Input:          request.Input,
		Metadata:       request.Metadata,
		Trigger:        request.Trigger,
	})
	if err != nil {
		return domainrun.DTO{}, false, err
	}
	if replayed {
		run, _ := scope.Run()
		return run, true, nil
	}

	run, _ := scope.Run()
	if request.Wait {
		return s.execute(ctx, scope, request)
	}
	go func() {
		execCtx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
		defer cancel()
		if _, _, err := s.execute(execCtx, scope, request); err != nil {
			s.logger.Warn("background MAA task failed", "run_id", run.RunID, "error", err)
		}
	}()
	return run, false, nil
}

// runUnderParent executes an MAA command inside an outer tracked action. The
// parent run owns the idempotency key, stop link and terminal state; the MAA
// command only contributes a task result.
func (s *Service) runUnderParent(ctx context.Context, parentRunID string, request RunRequest) (domainrun.DTO, bool, error) {
	if request.OnFinish != nil {
		defer request.OnFinish()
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
	lease, err := s.execution.Acquire(ctx, execution.Request{
		Source:   request.TaskType,
		TaskName: stringPtr(request.TaskName),
		Command:  stringPtr(request.Command),
		RunID:    &parentRunID,
	})
	if err != nil {
		return parent, false, err
	}
	defer lease.Release()

	task, err := s.runner.Exec(ctx, request.Command, request.Args, infraMaa.ExecOptions{
		TaskName: request.TaskName,
		Wait:     true,
		Dir:      s.cfg.Paths.MaaConfigDir,
		Env:      os.Environ(),
		OnLine:   s.lineHandler(),
	})
	if err != nil {
		_, _ = s.appendParentTaskResult(scope, parent, request, "failed", err)
		return parent, false, err
	}
	result := task.Wait(ctx)
	if result.Err != nil {
		_, _ = s.appendParentTaskResult(scope, parent, request, "failed", result.Err)
		return parent, false, result.Err
	}
	updated, err := s.appendParentTaskResult(scope, parent, request, "succeeded", nil)
	if err != nil {
		return domainrun.DTO{}, false, err
	}
	// The scheduler parses this command's stdout for fight summaries and drop
	// records; without it every scheduled fight records nothing. The parent
	// run's stored Result stays the outer flow summary, so the command output
	// rides on the returned snapshot only.
	updated.Result = commandResult(result)
	return updated, false, nil
}

// commandResult is the executor result convention shared with execute: the
// caller needs the child process output, not only the run lifecycle.
func commandResult(result infraMaa.Result) map[string]any {
	return map[string]any{
		"exitCode": result.ExitCode,
		"stdout":   result.Stdout,
		"stderr":   result.Stderr,
	}
}

func (s *Service) appendParentTaskResult(scope *runapp.Scope, parent domainrun.DTO, request RunRequest, state string, cause error) (domainrun.DTO, error) {
	results := append([]any{}, parent.TaskResults...)
	entry := map[string]any{
		"taskName": request.TaskName,
		"taskType": request.TaskType,
		"command":  request.Command,
		"state":    state,
	}
	if cause != nil {
		entry["error"] = cause.Error()
	}
	results = append(results, entry)
	return scope.Progress(nil, results)
}

func (s *Service) execute(ctx context.Context, scope *runapp.Scope, request RunRequest) (domainrun.DTO, bool, error) {
	if request.OnFinish != nil {
		defer request.OnFinish()
	}
	run, err := scope.Execute(ctx, func(actionCtx context.Context) (any, error) {
		lease, leaseErr := s.execution.Acquire(actionCtx, execution.Request{
			Source:   request.TaskType,
			TaskName: stringPtr(request.TaskName),
			Command:  stringPtr(request.Command),
			RunID:    stringPtr(scope.RunID()),
		})
		if leaseErr != nil {
			return nil, leaseErr
		}
		defer lease.Release()

		task, execErr := s.runner.Exec(actionCtx, request.Command, request.Args, infraMaa.ExecOptions{
			TaskName: request.TaskName,
			Wait:     true,
			Dir:      s.cfg.Paths.MaaConfigDir,
			Env:      os.Environ(),
			OnLine:   s.lineHandler(),
		})
		if execErr != nil {
			return nil, execErr
		}
		result := task.Wait(actionCtx)
		if result.Err != nil {
			return nil, result.Err
		}
		return commandResult(result), nil
	})
	return run, false, err
}

// RunTaskOptions overrides the device target for a dynamic task. Empty values
// fall back to ADB_ADDRESS and the local emulator default.
type RunTaskOptions struct {
	Address string
	// UserResource loads tasks from MaaConfigDir/resource in addition to the
	// installed resource. Activity chapter navigation needs this overlay.
	UserResource bool
}

// RunTask writes a MAA dynamic task file and executes it with `maa run
// --batch`. The temporary file lives under the MAA tasks directory and is
// removed after the run.
func (s *Service) RunTask(ctx context.Context, input any, wait bool, idempotencyKey *string) (domainrun.DTO, bool, error) {
	return s.RunTaskWithOptions(ctx, input, wait, idempotencyKey, RunTaskOptions{})
}

// RunTaskWithOptions is RunTask with an explicit device address.
func (s *Service) RunTaskWithOptions(ctx context.Context, input any, wait bool, idempotencyKey *string, options RunTaskOptions) (domainrun.DTO, bool, error) {
	configMap, ok := input.(map[string]any)
	if !ok {
		return domainrun.DTO{}, false, apperrors.Validation("AGENT_VALIDATION_TASK_CONFIG_INVALID", "taskConfig 必须是对象", nil)
	}
	taskName, taskType := taskIdentity(configMap)
	taskID := fmt.Sprintf("task_%d_%s", time.Now().UnixNano(), randomSuffix())
	taskContent, err := buildTaskFile(configMap)
	if err != nil {
		return domainrun.DTO{}, false, err
	}
	dir := filepath.Join(s.cfg.Paths.MaaConfigDir, "tasks", dynamicTaskDir)
	if err := jsonstore.EnsureDir(dir); err != nil {
		return domainrun.DTO{}, false, apperrors.WithStatus("MAA_TASK_FILE_FAILED", "无法创建动态任务目录", 500, false, map[string]any{"error": err.Error()})
	}
	taskPath := filepath.Join(dir, taskID+".json")
	if err := jsonstore.Write(taskPath, taskContent, true); err != nil {
		return domainrun.DTO{}, false, apperrors.WithStatus("MAA_TASK_FILE_FAILED", "无法写入动态任务文件", 500, false, map[string]any{"error": err.Error()})
	}
	var cleanupOnce sync.Once
	cleanup := func() { cleanupOnce.Do(func() { _ = os.Remove(taskPath) }) }
	address := strings.TrimSpace(options.Address)
	if address == "" {
		address = s.defaultAddress()
	}
	args := []string{"--batch", filepath.ToSlash(filepath.Join(dynamicTaskDir, taskID)), "--addr", address}
	if options.UserResource {
		args = append(args, "--user-resource")
	}
	run, replayed, err := s.Run(ctx, RunRequest{
		OperationID:    "run_task",
		Command:        "run",
		Args:           args,
		TaskName:       taskName,
		TaskType:       taskType,
		Wait:           wait,
		Input:          input,
		Metadata:       map[string]any{"taskName": taskName, "taskType": taskType},
		IdempotencyKey: idempotencyKey,
		OnFinish:       cleanup,
	})
	if err != nil || replayed {
		cleanup()
		if err != nil {
			return domainrun.DTO{}, false, err
		}
	}
	return run, replayed, nil
}

// StartGameOptions carries the connection and launch intent for a start-game
// request. StartGameEnabled=false means "initialize MAA only"; it must not
// launch the game.
type StartGameOptions struct {
	ClientType       string
	Address          string
	AccountName      string
	StartGameEnabled bool
	Wait             bool
	IdempotencyKey   *string
}

func (s *Service) StartGame(ctx context.Context, wait bool, idempotencyKey *string) (domainrun.DTO, bool, error) {
	return s.StartGameWithOptions(ctx, StartGameOptions{
		ClientType:       "Official",
		StartGameEnabled: true,
		Wait:             wait,
		IdempotencyKey:   idempotencyKey,
	})
}

// StartGameWithOptions mirrors the Node route: the startup command launches a
// closed game, while a dynamic StartUp task with start_game_enabled=false only
// initializes the MAA connection.
func (s *Service) StartGameWithOptions(ctx context.Context, options StartGameOptions) (domainrun.DTO, bool, error) {
	clientType := strings.TrimSpace(options.ClientType)
	if clientType == "" {
		clientType = "Official"
	}
	address := strings.TrimSpace(options.Address)
	if address == "" {
		address = s.defaultAddress()
	}
	accountName := strings.TrimSpace(options.AccountName)

	if options.StartGameEnabled {
		args := []string{clientType, "--addr", address}
		if accountName != "" {
			args = append(args, "--account-name", accountName)
		}
		return s.Run(ctx, RunRequest{
			OperationID:    "start_game",
			Command:        "startup",
			Args:           args,
			TaskName:       "启动游戏",
			TaskType:       "StartUp",
			Wait:           options.Wait,
			Input:          map[string]any{"action": "start-game", "clientType": clientType, "address": address, "accountName": accountName, "startGameEnabled": true},
			Metadata:       map[string]any{"taskName": "启动游戏", "taskType": "agent"},
			IdempotencyKey: options.IdempotencyKey,
		})
	}

	params := map[string]any{"start_game_enabled": false}
	if accountName != "" {
		params["account_name"] = accountName
	}
	taskConfig := map[string]any{
		"name":        "启动游戏",
		"type":        "StartUp",
		"client_type": clientType,
		"params":      params,
	}
	return s.RunTaskWithOptions(ctx, taskConfig, options.Wait, options.IdempotencyKey, RunTaskOptions{Address: address})
}

// QueryCommand runs a read-only MAA command without creating an Agent run.
// Use it for metadata such as `maa version`, not for device side effects.
func (s *Service) QueryCommand(ctx context.Context, command string, args []string) (infraMaa.Result, error) {
	task, err := s.runner.Exec(ctx, command, args, infraMaa.ExecOptions{
		Wait:   true,
		Dir:    s.cfg.Paths.MaaConfigDir,
		Env:    os.Environ(),
		OnLine: s.lineHandler(),
	})
	if err != nil {
		return infraMaa.Result{}, err
	}
	result := task.Wait(ctx)
	return result, result.Err
}

// StopResult reports whether an MAA task was actually running when stop was
// requested. The HTTP layer exposes this as task.success to the shared client.
type StopResult struct {
	Success bool
	Message string
	Err     error
}

// StopCurrent stops the current MAA process and settles its Agent run.
func (s *Service) StopCurrent(ctx context.Context) StopResult {
	current, hasRun := s.runs.Current()
	task, hasTask := s.runner.Current()
	running := hasTask && task != nil && task.Running()
	activeRun := hasRun && !current.State.Terminal()
	scope, hasScope := s.runs.Scope(current.RunID)
	if hasScope && activeRun {
		if _, err := scope.Stop(ctx, runapp.StopRequest{
			StopResult: map[string]any{"stopped": true},
			StopProcess: func(stopCtx context.Context) error {
				return s.runner.Stop(stopCtx, 3*time.Second)
			},
			AbortOnProcessError: true,
			Force:               true,
		}); err != nil {
			return StopResult{Message: "终止失败: " + err.Error(), Err: err}
		}
	} else if err := s.runner.Stop(ctx, 3*time.Second); err != nil {
		// No active run to settle, but a terminal run may still own a stray
		// process, so the global stop path always reaches the runner.
		return StopResult{Message: "终止失败: " + err.Error(), Err: err}
	}
	if running || activeRun {
		return StopResult{Success: true, Message: "已发送终止请求"}
	}
	return StopResult{Message: "当前没有正在运行的任务"}
}

func (s *Service) Stop(ctx context.Context) error {
	return s.StopCurrent(ctx).Err
}

func buildTaskFile(input map[string]any) (map[string]any, error) {
	tasksInput, hasTasks := input["tasks"]
	tasks := []any{}
	if hasTasks {
		array, ok := asAnyArray(tasksInput)
		if !ok {
			return nil, apperrors.Validation("AGENT_VALIDATION_TASK_CONFIG_INVALID", "taskConfig.tasks 必须是数组", nil)
		}
		tasks = array
	} else {
		tasks = []any{input}
	}
	normalized := make([]any, 0, len(tasks))
	for _, item := range tasks {
		task, ok := item.(map[string]any)
		if !ok {
			return nil, apperrors.Validation("AGENT_VALIDATION_TASK_CONFIG_INVALID", "任务配置必须是对象", nil)
		}
		params := defaultMap(task["params"])
		if task["type"] == "StartUp" {
			if _, exists := params["start_game_enabled"]; !exists {
				params["start_game_enabled"] = true
			}
		}
		entry := map[string]any{
			"name":   task["name"],
			"type":   task["type"],
			"params": params,
		}
		for _, key := range []string{"strategy", "condition", "variants"} {
			if value, ok := task[key]; ok {
				entry[key] = value
			}
		}
		if entry["name"] == nil || entry["name"] == "" || entry["type"] == nil || entry["type"] == "" {
			return nil, apperrors.Validation("AGENT_VALIDATION_TASK_CONFIG_INVALID", "任务 name 和 type 不能为空", nil)
		}
		normalized = append(normalized, entry)
	}
	output := map[string]any{"tasks": normalized}
	if clientType, ok := input["client_type"].(string); ok && clientType != "" {
		output["client_type"] = clientType
	} else if clientType, ok := input["clientType"].(string); ok && clientType != "" {
		output["client_type"] = clientType
	}
	return output, nil
}

func taskIdentity(input map[string]any) (string, string) {
	name := "MAA 任务"
	taskType := "Custom"
	if tasks, ok := asAnyArray(input["tasks"]); ok && len(tasks) > 0 {
		if first, ok := tasks[0].(map[string]any); ok {
			if value, ok := first["name"].(string); ok && value != "" {
				name = value
			}
			if value, ok := first["type"].(string); ok && value != "" {
				taskType = value
			}
		}
	} else {
		if value, ok := input["name"].(string); ok && value != "" {
			name = value
		}
		if value, ok := input["type"].(string); ok && value != "" {
			taskType = value
		}
	}
	return name, taskType
}

func defaultMap(value any) map[string]any {
	if record, ok := value.(map[string]any); ok {
		return record
	}
	return map[string]any{}
}

func stringPtr(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

func randomSuffix() string {
	var bytes [4]byte
	if _, err := rand.Read(bytes[:]); err != nil {
		return "0000"
	}
	return hex.EncodeToString(bytes[:])
}

func asAnyArray(value any) ([]any, bool) {
	if value == nil {
		return nil, false
	}
	rv := reflect.ValueOf(value)
	if rv.Kind() != reflect.Slice && rv.Kind() != reflect.Array {
		return nil, false
	}
	if typed, ok := value.([]any); ok {
		return typed, true
	}
	data, err := json.Marshal(value)
	if err != nil {
		return nil, false
	}
	var result []any
	if err := json.Unmarshal(data, &result); err != nil {
		return nil, false
	}
	return result, true
}
