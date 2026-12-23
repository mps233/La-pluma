//go:build !windows

package maa

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	runapp "github.com/mps233/la-pluma/go/internal/app/agentrun"
	"github.com/mps233/la-pluma/go/internal/app/execution"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	infraMaa "github.com/mps233/la-pluma/go/internal/infra/maa"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

func newTestService(t *testing.T) (*Service, string) {
	t.Helper()
	root := t.TempDir()
	dataDir := filepath.Join(root, "data")
	maaConfigDir := filepath.Join(root, "maa-config")
	if err := os.MkdirAll(maaConfigDir, 0o700); err != nil {
		t.Fatal(err)
	}
	script := filepath.Join(root, "maa")
	body := "#!/bin/sh\necho \"$@\" > \"" + filepath.Join(root, "args.txt") + "\"\n" +
		"if [ \"$1\" = run ]; then cat \"tasks/$3.json\" 2>/dev/null || cat \"$3\" 2>/dev/null; fi\nexit 0\n"
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.Config{Paths: config.Paths{DataDir: dataDir, MaaConfigDir: maaConfigDir}}
	runner := infraMaa.New(script)
	manager := execution.NewManager(filepath.Join(dataDir, "maa-execution.lock"), "test-host", logger)
	runs := runapp.New(filepath.Join(dataDir, "agent-runs.json"), logger)
	if _, err := runs.Initialize(); err != nil {
		t.Fatal(err)
	}
	return NewService(cfg, logger, runner, manager, runs), root
}

func TestStartGameRecordsRun(t *testing.T) {
	service, root := newTestService(t)
	run, replayed, err := service.StartGame(context.Background(), true, nil)
	if err != nil {
		t.Fatal(err)
	}
	if replayed || run.State != domainrun.StatusSucceeded {
		t.Fatalf("unexpected run: %+v replayed=%v", run, replayed)
	}
	args, err := os.ReadFile(filepath.Join(root, "args.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(strings.TrimSpace(string(args)), "startup Official --addr ") {
		t.Fatalf("args = %q", string(args))
	}
	if _, err := os.Stat(filepath.Join(root, "data", "maa-execution.lock")); !os.IsNotExist(err) {
		t.Fatalf("lease should be released: %v", err)
	}
}

func TestStartGameDisabledUsesDynamicStartup(t *testing.T) {
	service, root := newTestService(t)
	run, replayed, err := service.StartGameWithOptions(context.Background(), StartGameOptions{
		ClientType:       "Bilibili",
		Address:          "10.0.0.2:5555",
		AccountName:      "alt",
		StartGameEnabled: false,
		Wait:             true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if replayed || run.State != domainrun.StatusSucceeded {
		t.Fatalf("unexpected run: %+v replayed=%v", run, replayed)
	}
	args, err := os.ReadFile(filepath.Join(root, "args.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(strings.TrimSpace(string(args)), "run --batch ") || !strings.Contains(string(args), "--addr 10.0.0.2:5555") {
		t.Fatalf("args = %q", string(args))
	}
	result, _ := run.Result.(map[string]any)
	stdout, _ := result["stdout"].(string)
	for _, want := range []string{`"start_game_enabled": false`, `"account_name": "alt"`, `"client_type": "Bilibili"`} {
		if !strings.Contains(stdout, want) {
			t.Fatalf("task config missing %s: %s", want, stdout)
		}
	}
}

func TestRunTaskWithOptionsUsesAddress(t *testing.T) {
	service, root := newTestService(t)
	_, _, err := service.RunTaskWithOptions(context.Background(), map[string]any{
		"name": "测试任务", "type": "Fight", "params": map[string]any{"stage": "1-7"},
	}, true, nil, RunTaskOptions{Address: "192.168.1.9:5555"})
	if err != nil {
		t.Fatal(err)
	}
	args, err := os.ReadFile(filepath.Join(root, "args.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(args), "--addr 192.168.1.9:5555") {
		t.Fatalf("args = %q", string(args))
	}
}

func TestTaskIdentitySkipsStartUpPreludeForCompositeTasks(t *testing.T) {
	name, typ := taskIdentity(map[string]any{
		"name": "未许之地 EX全关卡",
		"tasks": []any{
			map[string]any{"name": "startup", "type": "StartUp"},
			map[string]any{"name": "copilot_set_39266_0", "type": "Copilot"},
		},
	})
	if name != "未许之地 EX全关卡" || typ != "Copilot" {
		t.Fatalf("taskIdentity = (%q, %q), want (%q, %q)", name, typ, "未许之地 EX全关卡", "Copilot")
	}
	name, typ = taskIdentity(map[string]any{
		"tasks": []any{
			map[string]any{"name": "启动游戏", "type": "StartUp"},
		},
	})
	if name != "启动游戏" || typ != "StartUp" {
		t.Fatalf("single startup taskIdentity = (%q, %q)", name, typ)
	}
}

func TestRunUnderParentAttachesToOuterRun(t *testing.T) {
	service, _ := newTestService(t)
	scope, _, err := service.runs.Open(runapp.Request{
		OperationID: "run_daily_flow",
		Input:       map[string]any{"scheduleId": "default"},
	})
	if err != nil {
		t.Fatal(err)
	}
	outer, _ := scope.Run()
	if _, err := scope.Start(); err != nil {
		t.Fatal(err)
	}
	ctx := runapp.WithParentRun(context.Background(), outer.RunID)
	run, replayed, err := service.Run(ctx, RunRequest{
		OperationID: "run_task",
		Command:     "fight",
		Args:        []string{"CE-6"},
		TaskName:    "作战",
		TaskType:    "fight",
		Wait:        true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if replayed || run.RunID != outer.RunID {
		t.Fatalf("parent run = %+v replayed=%v", run, replayed)
	}
	if runs := service.runs.List(); len(runs) != 1 {
		t.Fatalf("nested runs = %d", len(runs))
	}
	current, ok := service.runs.Get(outer.RunID)
	if !ok || current.State != domainrun.StatusRunning {
		t.Fatalf("outer run state = %+v", current)
	}
	if len(current.TaskResults) != 1 {
		t.Fatalf("task results = %#v", current.TaskResults)
	}
	result, _ := current.TaskResults[0].(map[string]any)
	if result["command"] != "fight" || result["state"] != "succeeded" {
		t.Fatalf("task result = %#v", result)
	}
	// The scheduler parses the returned DTO for the fight summary and drop
	// records instead of reading the persisted parent run.
	returned, _ := run.Result.(map[string]any)
	if _, ok := returned["stdout"]; !ok {
		t.Fatalf("nested run result lost the command stdout: %#v", run.Result)
	}
	if _, ok := returned["exitCode"]; !ok {
		t.Fatalf("nested run result lost the command exit code: %#v", run.Result)
	}
	// The persisted parent keeps its own result for the outer flow summary.
	if current.Result != nil {
		t.Fatalf("parent run result was polluted: %#v", current.Result)
	}
}

// TestScheduledFightRecordsDrops covers the whole path the dashboard depends
// on: a fight inside an outer run must still hand its stdout to the scheduler,
// which parses it into a drop record.
func TestScheduledFightRecordsDrops(t *testing.T) {
	service, root := newTestService(t)
	script := filepath.Join(root, "maa")
	body := "#!/bin/sh\n" +
		"if [ \"$1\" = run ] && [ \"$2\" = --batch ]; then cat \"tasks/$3.json\" 2>/dev/null; exit 0; fi\n" +
		"cat <<'EOF'\n" +
		"Fight CE-6 3 times, drops:\n" +
		"total drops: 源岩 × 5, 龙门币 × 300\n" +
		"EOF\n" +
		"exit 0\n"
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}

	scope, _, err := service.runs.Open(runapp.Request{
		OperationID: "run_daily_flow",
		Input:       map[string]any{"scheduleId": "default"},
	})
	if err != nil {
		t.Fatal(err)
	}
	outer, _ := scope.Run()
	if _, err := scope.Start(); err != nil {
		t.Fatal(err)
	}

	ctx := runapp.WithParentRun(context.Background(), outer.RunID)
	run, _, err := service.Run(ctx, RunRequest{
		OperationID: "run_task",
		Command:     "fight",
		Args:        []string{"CE-6"},
		TaskName:    "作战",
		TaskType:    "fight",
		Wait:        true,
	})
	if err != nil {
		t.Fatal(err)
	}
	result, _ := run.Result.(map[string]any)
	stdout, _ := result["stdout"].(string)
	summary := scheduler.ParseTaskSummary("作战", stdout)
	if summary == nil || summary.Stage != "CE-6" {
		t.Fatalf("summary from nested run = %#v (stdout %q)", summary, stdout)
	}
	if len(summary.DropItems) != 2 {
		t.Fatalf("drop items = %#v", summary.DropItems)
	}
}

func TestStopCurrentReportsRunningTask(t *testing.T) {
	service, _ := newTestService(t)
	outcome := service.StopCurrent(context.Background())
	if outcome.Success {
		t.Fatalf("expected no running task: %+v", outcome)
	}
	if outcome.Message != "当前没有正在运行的任务" || outcome.Err != nil {
		t.Fatalf("outcome = %+v", outcome)
	}
}

func TestRunTaskWritesAndRemovesDynamicFile(t *testing.T) {
	service, root := newTestService(t)
	taskConfig := map[string]any{
		"name":   "测试任务",
		"type":   "Fight",
		"params": map[string]any{"stage": "1-7"},
	}
	run, _, err := service.RunTask(context.Background(), taskConfig, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	if run.State != domainrun.StatusSucceeded {
		t.Fatalf("state = %s", run.State)
	}
	args, err := os.ReadFile(filepath.Join(root, "args.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(args), "run --batch _lapluma/") {
		t.Fatalf("unexpected args: %q", string(args))
	}
	entries, err := os.ReadDir(filepath.Join(root, "maa-config", "tasks", "_lapluma"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("dynamic task file should be removed, found %d", len(entries))
	}
}

func TestRunTaskValidation(t *testing.T) {
	service, _ := newTestService(t)
	if _, _, err := service.RunTask(context.Background(), "not-a-map", true, nil); err == nil {
		t.Fatal("expected validation error")
	}
}

func TestStopTransitionsCurrentRun(t *testing.T) {
	service, root := newTestService(t)
	// Replace the fake with a long-running script.
	script := filepath.Join(root, "maa")
	if err := os.WriteFile(script, []byte("#!/bin/sh\ntrap '' TERM\nsleep 30\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	run, _, err := service.StartGame(context.Background(), false, nil)
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		current, ok := service.runs.Get(run.RunID)
		if ok && current.State == domainrun.StatusRunning {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("run did not start: %+v", current)
		}
		time.Sleep(20 * time.Millisecond)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := service.Stop(ctx); err != nil {
		t.Fatal(err)
	}
	stopped, ok := service.runs.Get(run.RunID)
	if !ok || !stopped.State.Terminal() {
		t.Fatalf("run not terminal after stop: %+v", stopped)
	}
}

func TestRunTimeoutMarksRunFailedAndWaitsForChildExit(t *testing.T) {
	service, root := newTestService(t)
	service.cfg.Tuning.TaskTimeout = 500 * time.Millisecond
	service.cfg.Tuning.TaskTimeoutSet = true

	marker := filepath.Join(root, "child-exited")
	script := filepath.Join(root, "maa")
	body := "#!/bin/sh\n" +
		"trap 'sleep 0.15; echo \"Error: Interrupted by user!\" >&2; touch \"" + marker + "\"; exit 0' TERM\n" +
		"echo READY\n" +
		"sleep 30 &\nwait\n"
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}

	run, _, err := service.RunTask(context.Background(), map[string]any{
		"name": "作战", "type": "Fight", "params": map[string]any{"stage": "1-7"},
	}, true, nil)
	if err == nil {
		t.Fatal("expected timeout error")
	}
	appErr, ok := apperrors.As(err)
	if !ok || appErr.Code != "MAA_TASK_TIMEOUT" {
		t.Fatalf("expected MAA_TASK_TIMEOUT, got %v", err)
	}
	if _, statErr := os.Stat(marker); statErr != nil {
		t.Fatalf("RunTask returned before child finished exiting: %v", statErr)
	}
	if run.State != domainrun.StatusFailed {
		t.Fatalf("run state = %s, want failed", run.State)
	}
	if run.Error == nil || run.Error.Code != "MAA_TASK_TIMEOUT" {
		t.Fatalf("run error = %+v, want MAA_TASK_TIMEOUT", run.Error)
	}
	if _, err := os.Stat(filepath.Join(root, "data", "maa-execution.lock")); !os.IsNotExist(err) {
		t.Fatalf("lease should be released after child exit: %v", err)
	}
}

func TestRunLongTaskNotTruncatedByDefaultTaskTimeout(t *testing.T) {
	service, root := newTestService(t)
	service.cfg.Tuning.TaskTimeout = 200 * time.Millisecond
	service.cfg.Tuning.TaskTimeoutSet = true
	service.cfg.Tuning.LongTaskTimeout = 0
	service.cfg.Tuning.LongTaskTimeoutSet = true

	script := filepath.Join(root, "maa")
	if err := os.WriteFile(script, []byte("#!/bin/sh\nsleep 0.4\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	for _, taskType := range []string{"Roguelike", "Reclamation"} {
		run, _, err := service.RunTask(context.Background(), map[string]any{
			"name": taskType, "type": taskType, "params": map[string]any{"theme": "Phantom"},
		}, true, nil)
		if err != nil {
			t.Fatalf("%s unexpectedly failed: %v", taskType, err)
		}
		if run.State != domainrun.StatusSucceeded {
			t.Fatalf("%s state = %s, want succeeded", taskType, run.State)
		}
	}

	// Verify async background execution path also bypasses the normal task timeout for long tasks.
	bgRun, _, err := service.RunTask(context.Background(), map[string]any{
		"name": "集成战略", "type": "Roguelike", "params": map[string]any{"theme": "Phantom"},
	}, false, nil)
	if err != nil {
		t.Fatalf("async Roguelike failed to start: %v", err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		cur, ok := service.runs.Get(bgRun.RunID)
		if ok && cur.State.Terminal() {
			if cur.State != domainrun.StatusSucceeded {
				t.Fatalf("async Roguelike state = %s (err=%+v), want succeeded", cur.State, cur.Error)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("async Roguelike did not finish: %+v", cur)
		}
		time.Sleep(25 * time.Millisecond)
	}
}

func TestRunTaskTimeoutZeroDisablesOrdinaryTimeout(t *testing.T) {
	service, root := newTestService(t)
	service.cfg.Tuning.TaskTimeout = 0
	service.cfg.Tuning.TaskTimeoutSet = true

	script := filepath.Join(root, "maa")
	if err := os.WriteFile(script, []byte("#!/bin/sh\nsleep 0.2\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	run, _, err := service.RunTask(context.Background(), map[string]any{
		"name": "作战", "type": "Fight", "params": map[string]any{"stage": "1-7"},
	}, true, nil)
	if err != nil {
		t.Fatalf("expected unlimited task to succeed, got %v", err)
	}
	if run.State != domainrun.StatusSucceeded {
		t.Fatalf("state = %s, want succeeded", run.State)
	}
}
