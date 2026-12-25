package scheduler

import (
	"context"
	"errors"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

type fakeAutoUpdater struct {
	configs []map[string]any
}

func (u *fakeAutoUpdater) Run(_ context.Context, config map[string]any) error {
	u.configs = append(u.configs, config)
	return nil
}

func TestRegisterScheduleAndStop(t *testing.T) {
	service := newTestService(nil, Options{})
	defer service.Close()

	flow := []any{map[string]any{"id": "a-1", "commandId": "alpha", "enabled": true, "params": map[string]any{}}}
	result := service.RegisterScheduleForClient("default", []string{"08:00", "bad", "08:00", "07:30", "24:00"}, flow, "Official")
	if !result.Success || len(result.Times) != 2 || result.Times[0] != "08:00" || result.Times[1] != "07:30" {
		t.Fatalf("register = %+v", result)
	}
	states := service.ScheduleStatus()
	if len(states) != 1 || states[0].ScheduleID != "default" || states[0].Count != 2 {
		t.Fatalf("states = %+v", states)
	}

	// Invalid times must not clear the existing valid registration.
	invalid := service.RegisterScheduleForClient("default", []string{"nope"}, flow, "Official")
	if invalid.Success {
		t.Fatalf("invalid register = %+v", invalid)
	}
	if states := service.ScheduleStatus(); len(states) != 1 || states[0].Count != 2 {
		t.Fatalf("existing schedule was cleared: %+v", states)
	}

	if stopped := service.StopSchedule("default"); !stopped.Success {
		t.Fatalf("stop = %+v", stopped)
	}
	if stopped := service.StopSchedule("default"); stopped.Success || stopped.Message != "没有找到该定时任务" {
		t.Fatalf("second stop = %+v", stopped)
	}

	if failed := service.RegisterScheduleForClient("empty", nil, flow, "Official"); failed.Success || failed.Message != "没有设置执行时间" {
		t.Fatalf("empty times = %+v", failed)
	}
	if failed := service.RegisterScheduleForClient("bad-flow", []string{"08:00"}, "not-an-array", "Official"); failed.Success || failed.Message != "任务流程格式无效" {
		t.Fatalf("bad flow = %+v", failed)
	}
}

func TestRestoreFromConfig(t *testing.T) {
	source := &fakeConfigSource{configs: map[string]map[string]any{
		"automation-tasks": {
			"schedule": map[string]any{"enabled": true, "times": []any{"08:00", "20:30"}},
			"taskFlow": []any{map[string]any{"id": "a-1", "commandId": "alpha", "enabled": true, "params": map[string]any{}}},
		},
		"auto-update": {
			"enabled": true,
			"time":    "09:30",
		},
	}}
	service := newTestService(nil, Options{ConfigSource: source})
	defer service.Close()

	summary := service.RestoreFromConfig()
	if !summary.Schedule.Restored || !summary.AutoUpdate.Restored {
		t.Fatalf("restore = %+v", summary)
	}
	states := service.ScheduleStatus()
	byID := map[string]ScheduleState{}
	for _, state := range states {
		byID[state.ScheduleID] = state
	}
	if byID["default"].Count != 2 {
		t.Fatalf("default schedule = %+v", byID["default"])
	}
	if byID[AutoUpdateScheduleID].Count != 1 {
		t.Fatalf("auto update schedule = %+v", byID[AutoUpdateScheduleID])
	}
	autoStatus := service.AutoUpdateStatus()
	if !autoStatus.Enabled || autoStatus.Time == nil || *autoStatus.Time != "09:30" {
		t.Fatalf("auto update status = %+v", autoStatus)
	}
}

func TestRestoreFromMapsAndLoadError(t *testing.T) {
	service := newTestService(nil, Options{})
	defer service.Close()

	summary := service.RestoreFromMaps(map[string]any{
		"schedule": map[string]any{"enabled": true, "times": []any{"06:00"}},
		"taskFlow": []any{map[string]any{"id": "a-1", "commandId": "alpha", "enabled": true, "params": map[string]any{}}},
	}, nil)
	if !summary.Schedule.Restored {
		t.Fatalf("map restore = %+v", summary)
	}

	// A saved schedule without taskFlow restores with an empty flow, matching
	// runtimeInitializationService's Array.isArray fallback.
	emptyFlow := newTestService(nil, Options{})
	defer emptyFlow.Close()
	emptySummary := emptyFlow.RestoreFromMaps(map[string]any{
		"schedule": map[string]any{"enabled": true, "times": []any{"07:00"}},
	}, nil)
	if !emptySummary.Schedule.Restored {
		t.Fatalf("empty flow restore = %+v", emptySummary)
	}

	failing := newTestService(nil, Options{ConfigSource: &fakeConfigSource{
		errors: map[string]error{"automation-tasks": errLoad, "auto-update": errLoad},
	}})
	defer failing.Close()
	failed := failing.RestoreFromConfig()
	if failed.Schedule.Error == "" || failed.AutoUpdate.Error == "" {
		t.Fatalf("load errors = %+v", failed)
	}
}

var errLoad = &loadError{}

type loadError struct{}

func (*loadError) Error() string { return "load failed" }

func TestAutoUpdateSetupAndTrigger(t *testing.T) {
	updater := &fakeAutoUpdater{}
	service := newTestService(nil, Options{AutoUpdater: updater})
	defer service.Close()

	if disabled := service.SetupAutoUpdate(map[string]any{"enabled": false}, "Official"); disabled.Success {
		t.Fatalf("disabled = %+v", disabled)
	}
	if invalid := service.SetupAutoUpdate(map[string]any{"enabled": true, "time": "25:00"}, "Official"); invalid.Success || invalid.Message != "时间格式错误" {
		t.Fatalf("invalid time = %+v", invalid)
	}
	result := service.SetupAutoUpdate(map[string]any{"enabled": true, "time": "09:15"}, "Official")
	if !result.Success {
		t.Fatalf("setup = %+v", result)
	}
	config := map[string]any{"enabled": true, "time": "09:15", "updateCore": true}
	service.triggerAutoUpdate(config)
	if len(updater.configs) != 1 || updater.configs[0]["updateCore"] != true {
		t.Fatalf("auto update runs = %+v", updater.configs)
	}
	if status := service.AutoUpdateStatus(); !status.Enabled || status.Time == nil || *status.Time != "09:15" {
		t.Fatalf("status = %+v", status)
	}
	if stopped := service.StopSchedule(AutoUpdateScheduleID); !stopped.Success {
		t.Fatalf("stop auto update = %+v", stopped)
	}
	if status := service.AutoUpdateStatus(); status.Enabled {
		t.Fatalf("status after stop = %+v", status)
	}
}

func TestFileConfigSource(t *testing.T) {
	paths := config.Paths{DataDir: t.TempDir()}
	source := NewFileConfigSource(paths)
	path := filepath.Join(paths.DataDir, "user-configs", "automation-tasks.json")
	if err := jsonstore.Write(path, map[string]any{"schedule": map[string]any{"enabled": true}}, true); err != nil {
		t.Fatalf("write: %v", err)
	}
	loaded, err := source.Load("automation-tasks")
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if loaded == nil || loaded["schedule"] == nil {
		t.Fatalf("loaded = %+v", loaded)
	}
	missing, err := source.Load("auto-update")
	if err != nil || missing != nil {
		t.Fatalf("missing = %+v, %v", missing, err)
	}
	if _, err := source.Load("../escape"); err == nil {
		t.Fatal("invalid config type should fail")
	}
}

func TestCronFlowUsesRunWrapper(t *testing.T) {
	executor := &fakeExecutor{}
	wrapped := 0
	service := newTestService(executor, Options{
		WrapDailyFlow: func(ctx context.Context, scheduleID string, run func(context.Context) DailyFlowResult) DailyFlowResult {
			wrapped++
			if scheduleID != "cron" {
				t.Fatalf("schedule id = %s", scheduleID)
			}
			return run(ctx)
		},
	})
	defer service.Close()

	service.triggerTaskFlow([]any{map[string]any{
		"id": "recruit", "commandId": "recruit", "name": "自动公招", "enabled": true, "params": map[string]any{},
	}}, "cron")
	if wrapped != 1 {
		t.Fatalf("wrapper calls = %d", wrapped)
	}
	executor.mu.Lock()
	calls := len(executor.calls)
	executor.mu.Unlock()
	if calls == 0 {
		t.Fatal("cron flow did not invoke the executor")
	}
}

type fakeDepotRecognizer struct{ called int }

func (r *fakeDepotRecognizer) RecognizeDepot(context.Context) error {
	r.called++
	return nil
}

type fakeOperBoxRecognizer struct{ called int }

func (r *fakeOperBoxRecognizer) RecognizeOperBox(context.Context) error {
	r.called++
	return nil
}

func TestClosedownRunsDepotRecognitionBeforeClose(t *testing.T) {
	executor := &fakeExecutor{}
	recognizer := &fakeDepotRecognizer{}
	service := newTestService(executor, Options{DepotRecognizer: recognizer})
	defer service.Close()

	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{
		ScheduleID: "depot-before-close",
		TaskFlow: []any{map[string]any{
			"id": "closedown-1", "commandId": "closedown", "name": "关闭游戏", "enabled": true,
			"params": map[string]any{"recognizeDepotBeforeClose": true},
		}},
	})
	if !result.Success {
		t.Fatalf("flow = %+v", result)
	}
	if recognizer.called != 1 {
		t.Fatalf("recognizer calls = %d", recognizer.called)
	}
	executor.mu.Lock()
	defer executor.mu.Unlock()
	depotTasks := 0
	for _, call := range executor.calls {
		if call.TaskConfig != nil && call.TaskConfig["type"] == "Depot" {
			depotTasks++
		}
	}
	if depotTasks != 1 {
		t.Fatalf("depot tasks = %d, calls = %#v", depotTasks, executor.calls)
	}
}

func TestClosedownRunsDepotAndOperBoxRecognitionInOrderBeforeClose(t *testing.T) {
	executor := &fakeExecutor{}
	depotRecog := &fakeDepotRecognizer{}
	operBoxRecog := &fakeOperBoxRecognizer{}
	service := newTestService(executor, Options{
		DepotRecognizer:   depotRecog,
		OperBoxRecognizer: operBoxRecog,
	})
	defer service.Close()

	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{
		ScheduleID: "depot-and-operbox-before-close",
		TaskFlow: []any{map[string]any{
			"id": "closedown-1", "commandId": "closedown", "name": "关闭游戏", "enabled": true,
			"params": map[string]any{
				"recognizeDepotBeforeClose":   true,
				"recognizeOperBoxBeforeClose": true,
			},
		}},
	})
	if !result.Success {
		t.Fatalf("flow = %+v", result)
	}
	if depotRecog.called != 1 || operBoxRecog.called != 1 {
		t.Fatalf("recognizers called depot=%d operbox=%d", depotRecog.called, operBoxRecog.called)
	}
	executor.mu.Lock()
	defer executor.mu.Unlock()
	var sequence []string
	for _, call := range executor.calls {
		if call.TaskConfig != nil {
			if typ, ok := call.TaskConfig["type"].(string); ok {
				sequence = append(sequence, typ)
			}
		} else if call.Command != "" {
			sequence = append(sequence, call.Command)
		}
	}
	want := []string{"Depot", "OperBox", "closedown"}
	if len(sequence) != len(want) || sequence[0] != want[0] || sequence[1] != want[1] || sequence[2] != want[2] {
		t.Fatalf("execution sequence = %v, want %v", sequence, want)
	}
}

func TestStartDailyFlowMonotonicallyIncrementsLastResultRevision(t *testing.T) {
	executor := &fakeExecutor{}
	service := newTestService(executor, Options{})
	defer service.Close()

	flow := []any{map[string]any{
		"id": "award-1", "commandId": "award", "name": "领取奖励", "enabled": true, "params": map[string]any{},
	}}
	if res := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "run-1", TaskFlow: flow}); !res.Success {
		t.Fatalf("first flow = %+v", res)
	}
	st1 := service.ExecutionStatusWithResult()
	if st1.LastResultRevision != 1 || !st1.HasLastResult || st1.LastResult == nil {
		t.Fatalf("status after run 1 = %+v", st1)
	}

	if res := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "run-2", TaskFlow: flow}); !res.Success {
		t.Fatalf("second flow = %+v", res)
	}
	st2 := service.ExecutionStatusWithResult()
	if st2.LastResultRevision != 2 || !st2.HasLastResult || st2.LastResult == nil {
		t.Fatalf("status after run 2 = %+v, want revision 2", st2)
	}
}

type fakeSmartStagesUpdater struct{ called chan struct{} }

func (u *fakeSmartStagesUpdater) UpdateSmartTrainingStages() error {
	select {
	case u.called <- struct{}{}:
	default:
	}
	return nil
}

func TestFlowRefreshesSmartStagesAfterCompletion(t *testing.T) {
	executor := &fakeExecutor{}
	updater := &fakeSmartStagesUpdater{called: make(chan struct{}, 1)}
	service := newTestService(executor, Options{SmartStagesUpdater: updater})
	defer service.Close()

	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{
		ScheduleID: "smart",
		TaskFlow: []any{map[string]any{
			"id": "recruit", "commandId": "recruit", "name": "自动公招", "enabled": true, "params": map[string]any{},
		}},
	})
	if !result.Success {
		t.Fatalf("flow = %+v", result)
	}
	select {
	case <-updater.called:
	case <-time.After(2 * time.Second):
		t.Fatal("smart stage updater was not called")
	}
}

func TestFlowSendsCompletionNotification(t *testing.T) {
	executor := &fakeExecutor{}
	notified := make(chan *ExecutionSummary, 1)
	service := newTestService(executor, Options{
		CompletionNotifier: func(_ context.Context, scheduleID string, summary *ExecutionSummary) error {
			if scheduleID != "notify" {
				t.Errorf("schedule id = %s", scheduleID)
			}
			notified <- summary
			return nil
		},
	})
	defer service.Close()

	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{
		ScheduleID: "notify",
		TaskFlow: []any{map[string]any{
			"id": "recruit", "commandId": "recruit", "name": "自动公招", "enabled": true, "params": map[string]any{},
		}},
	})
	if !result.Success {
		t.Fatalf("flow = %+v", result)
	}
	select {
	case summary := <-notified:
		if summary == nil || summary.SuccessCount != 1 {
			t.Fatalf("summary = %+v", summary)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("completion notification was not sent")
	}
}

type fakeDeviceProbe struct {
	connectionErr  error
	foreground     bool
	foregroundName string
	captureErr     error
}

func (p *fakeDeviceProbe) TestConnection(context.Context, string, string) error {
	return p.connectionErr
}

func (p *fakeDeviceProbe) GameForeground(context.Context, string, string, string) (bool, string, error) {
	return p.foreground, p.foregroundName, nil
}

func (p *fakeDeviceProbe) CaptureScreen(context.Context, string, string) error {
	return p.captureErr
}

func TestStartupPreflightFailsBeforeMAA(t *testing.T) {
	executor := &fakeExecutor{}
	service := newTestService(executor, Options{DeviceProbe: &fakeDeviceProbe{connectionErr: errors.New("offline")}})
	defer service.Close()

	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{
		ScheduleID: "preflight",
		TaskFlow: []any{map[string]any{
			"id": "startup-1", "commandId": "startup", "name": "启动游戏", "enabled": true,
			"params": map[string]any{"startGameEnabled": true},
		}},
	})
	if !result.Success || result.Summary == nil || result.Summary.FailedCount != 1 {
		t.Fatalf("flow = %+v", result)
	}
	executor.mu.Lock()
	calls := len(executor.calls)
	executor.mu.Unlock()
	if calls != 0 {
		t.Fatalf("MAA calls after failed preflight = %d", calls)
	}
}

func TestDailyJobDoesNotDoubleFireOnEarlyWake(t *testing.T) {
	loc := gameLocation("Official")
	target := time.Date(2026, 12, 25, 20, 0, 0, 0, loc)
	// Simulate the exact NTP slew / monotonic drift scenario:
	// 1-2: initial target + wait (~15ms before 20:00:00)
	// 3:   timer wakes up 10ms early (19:59:59.990 < 20:00:00) -> must NOT fire yet
	// 4:   retry wait (~10ms)
	// 5:   timer wakes up at 20:00:00.002 -> must fire ONCE and advance target to next day
	// 6+:  subsequent loop sees tomorrow's target (~24h away) -> must NOT double-fire
	ticks := []time.Time{
		target.Add(-15 * time.Millisecond),
		target.Add(-15 * time.Millisecond),
		target.Add(-10 * time.Millisecond),
		target.Add(-10 * time.Millisecond),
		target.Add(2 * time.Millisecond),
		target.Add(3 * time.Millisecond),
	}
	var tickIdx atomic.Int32
	service := New(nil, config.Paths{DataDir: t.TempDir()}, Options{
		Now: func() time.Time {
			idx := int(tickIdx.Add(1) - 1)
			if idx >= len(ticks) {
				return ticks[len(ticks)-1]
			}
			return ticks[idx]
		},
	})
	defer service.Close()

	fired := make(chan int32, 4)
	var runs atomic.Int32
	job := service.newDailyJob("20:00", loc, 20, 0, func() {
		runs.Add(1)
		fired <- tickIdx.Load()
	})
	defer job.stop()

	select {
	case seenAtTick := <-fired:
		if seenAtTick < 5 {
			t.Fatalf("job fired early at tick %d before reaching target time", seenAtTick)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("daily job did not fire after reaching target time")
	}

	select {
	case <-fired:
		t.Fatalf("daily job double-fired (runs=%d)", runs.Load())
	case <-time.After(80 * time.Millisecond):
	}
	if got := runs.Load(); got != 1 {
		t.Fatalf("daily job run count = %d, want 1", got)
	}
}
