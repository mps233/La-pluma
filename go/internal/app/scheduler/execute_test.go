package scheduler

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

func TestSequentialExecution(t *testing.T) {
	executor := &fakeExecutor{}
	service := newTestService(executor, Options{})
	defer service.Close()

	flow := []any{
		map[string]any{"id": "a-1", "name": "A", "enabled": true, "commandId": "alpha", "params": map[string]any{}},
		map[string]any{"id": "b-1", "name": "B", "enabled": true, "commandId": "beta", "params": map[string]any{}},
		map[string]any{"id": "c-1", "name": "C", "enabled": false, "commandId": "gamma", "params": map[string]any{}},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "seq", TaskFlow: flow})
	if !result.Success || result.Stopped || result.Busy {
		t.Fatalf("result = %+v", result)
	}
	calls := executor.callsSnapshot()
	if len(calls) != 2 || calls[0].Command != "alpha" || calls[1].Command != "beta" {
		t.Fatalf("calls = %+v", calls)
	}
	for _, call := range calls {
		if !call.Wait {
			t.Fatalf("scheduled command should wait: %+v", call)
		}
	}
	if result.Summary.SuccessCount != 2 || result.Summary.FailedCount != 0 || result.Summary.SkippedCount != 0 {
		t.Fatalf("summary = %+v", result.Summary)
	}
	if len(result.Summary.TaskResults) != 2 {
		t.Fatalf("task results = %+v", result.Summary.TaskResults)
	}
	for _, entry := range result.Summary.TaskResults {
		if entry.State != "success" || entry.FinishedAt == "" {
			t.Fatalf("task result = %+v", entry)
		}
	}
	if len(result.Summary.Actions) != 0 {
		t.Fatalf("generic commands should not add actions: %+v", result.Summary.Actions)
	}

	status := service.ExecutionStatus()
	if status.IsRunning || !status.HasLastResult || status.LastResultRevision != 1 {
		t.Fatalf("status = %+v", status)
	}
	if status.CurrentStep != 2 || status.CurrentTask != nil || status.ScheduleID != nil {
		t.Fatalf("status after completion = %+v", status)
	}
	withResult := service.ExecutionStatusWithResult()
	if withResult.LastResult == nil {
		t.Fatal("includeResult should expose the summary")
	}
}

func TestDryRunReturnsPlanWithoutExecuting(t *testing.T) {
	executor := &fakeExecutor{}
	service := newTestService(executor, Options{})
	defer service.Close()

	flow := []any{
		map[string]any{"id": "startup-1", "commandId": "startup", "enabled": true, "params": map[string]any{}},
		map[string]any{"id": "fight-1", "commandId": "fight", "enabled": true, "params": map[string]any{"stage": "CE-6", "times": "2"}},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "dry", TaskFlow: flow, DryRun: true})
	if !result.Success || !result.DryRun || result.TotalSteps != 2 || len(result.Plan) != 2 {
		t.Fatalf("dry run = %+v", result)
	}
	if result.Plan[0].Command != "startup" || result.Plan[1].Command != "fight" {
		t.Fatalf("plan = %+v", result.Plan)
	}
	if calls := executor.callsSnapshot(); len(calls) != 0 {
		t.Fatalf("dry run executed commands: %+v", calls)
	}
	if status := service.ExecutionStatus(); status.IsRunning {
		t.Fatalf("dry run should not mark execution running: %+v", status)
	}
}

func TestStartupRetrySkipsRemainingTasksExceptClosedown(t *testing.T) {
	executor := &fakeExecutor{commandErrors: map[string]error{"startup": errors.New("no device")}}
	service := newTestService(executor, Options{})
	defer service.Close()

	flow := []any{
		map[string]any{"id": "startup-1", "commandId": "startup", "name": "启动游戏", "enabled": true, "params": map[string]any{}},
		map[string]any{"id": "fight-1", "commandId": "fight", "name": "理智作战", "enabled": true, "params": map[string]any{"stage": "CE-6", "times": "2"}},
		map[string]any{"id": "closedown-1", "commandId": "closedown", "name": "关闭游戏", "enabled": true, "params": map[string]any{}},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "startup-fail", TaskFlow: flow})
	if !result.Success || result.Stopped {
		t.Fatalf("result = %+v", result)
	}

	attempts := 0
	for _, call := range executor.callsSnapshot() {
		if call.Command == "startup" {
			attempts++
		}
		if call.Command == "fight" {
			t.Fatalf("fight should be skipped after startup failure: %+v", call)
		}
	}
	if attempts != 3 {
		t.Fatalf("startup attempts = %d, want 3", attempts)
	}
	summary := result.Summary
	if summary.FailedCount != 1 || summary.SuccessCount != 1 || summary.SkippedCount != 1 {
		t.Fatalf("summary = %+v", summary)
	}
	states := map[string]string{}
	for _, entry := range summary.TaskResults {
		states[entry.ID] = entry.State
	}
	if states["startup-1"] != "failed" || states["fight-1"] != "skipped" || states["closedown-1"] != "success" {
		t.Fatalf("task states = %+v", states)
	}
	if len(summary.Errors) != 1 || len(summary.Actions) != 3 {
		t.Fatalf("errors/actions = %+v / %+v", summary.Errors, summary.Actions)
	}
	if result.Message != "任务流程执行完成，1 项任务失败，1 项任务跳过" {
		t.Fatalf("message = %q", result.Message)
	}
}

func TestStopCancelsActiveFlowAndPropagates(t *testing.T) {
	executor := &fakeExecutor{
		blockCommands: map[string]bool{"alpha": true},
		started:       make(chan string, 1),
	}
	service := newTestService(executor, Options{})
	defer service.Close()

	flow := []any{
		map[string]any{"id": "a-1", "name": "A", "enabled": true, "commandId": "alpha", "params": map[string]any{}},
		map[string]any{"id": "b-1", "name": "B", "enabled": true, "commandId": "beta", "params": map[string]any{}},
	}
	done := make(chan DailyFlowResult, 1)
	go func() {
		done <- service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "stop", TaskFlow: flow})
	}()

	select {
	case <-executor.started:
	case <-time.After(2 * time.Second):
		t.Fatal("first command did not start")
	}

	busy := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "second", TaskFlow: flow})
	if !busy.Busy || busy.Success {
		t.Fatalf("concurrent flow should be busy: %+v", busy)
	}
	if !service.Stop(context.Background()) {
		t.Fatal("Stop should report a running flow")
	}

	var result DailyFlowResult
	select {
	case result = <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("flow did not stop")
	}
	if !result.Success || !result.Stopped || result.Message != "任务流程已被用户终止" {
		t.Fatalf("result = %+v", result)
	}
	calls := executor.callsSnapshot()
	if len(calls) != 1 || calls[0].Command != "alpha" {
		t.Fatalf("calls after stop = %+v", calls)
	}
	if executor.stopCountSnapshot() != 1 {
		t.Fatalf("executor stop calls = %d", executor.stopCountSnapshot())
	}
	status := service.ExecutionStatus()
	if status.IsRunning || status.ShouldStop || status.Message != "任务流程已被用户终止" {
		t.Fatalf("status = %+v", status)
	}
	if service.Stop(context.Background()) {
		t.Fatal("Stop should return false when idle")
	}
}

func TestFightSummaryAndDropRecording(t *testing.T) {
	recorder := &fakeDropRecorder{}
	executor := &fakeExecutor{
		stdout: "Fight CE-6 3 times, drops:\ntotal drops: \"源岩\" × 5, 龙门币 × 300\n",
	}
	service := newTestService(executor, Options{DropRecorder: recorder})
	defer service.Close()

	flow := []any{
		map[string]any{
			"id":        "fight-1",
			"commandId": "fight",
			"name":      "理智作战",
			"enabled":   true,
			"params":    map[string]any{"stage": "CE-6", "times": "3"},
		},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "drops", TaskFlow: flow})
	if !result.Success {
		t.Fatalf("result = %+v", result)
	}
	payloads := recorder.payloadSnapshot()
	if len(payloads) != 1 {
		t.Fatalf("drop payloads = %+v", payloads)
	}
	payload := payloads[0].(map[string]any)
	if payload["stage"] != "CE-6" || payload["times"] != float64(3) {
		t.Fatalf("payload = %+v", payload)
	}
	items := payload["items"].([]any)
	if len(items) != 2 {
		t.Fatalf("items = %+v", items)
	}
	if result.Summary.SuccessCount != 1 || len(result.Summary.Summaries) != 1 {
		t.Fatalf("summary = %+v", result.Summary)
	}
	if len(result.Summary.Actions) != 1 {
		t.Fatalf("actions = %+v", result.Summary.Actions)
	}
	action := result.Summary.Actions[0]
	if action.Status != "success" || action.Stage != "CE-6" || action.DropCount != 2 || action.Times != 3 {
		t.Fatalf("action = %+v", action)
	}
}

func TestMultiStageFightStopsAtSanityDepletion(t *testing.T) {
	recorder := &fakeDropRecorder{}
	executor := &fakeExecutor{
		stdout: "Fight CE-6 1 times, drops:\ntotal drops: 源岩 × 1\nsanity is not enough\n",
	}
	service := newTestService(executor, Options{DropRecorder: recorder})
	defer service.Close()

	flow := []any{
		map[string]any{
			"id":        "fight-1",
			"commandId": "fight",
			"name":      "理智作战",
			"enabled":   true,
			"params": map[string]any{
				"stages": []any{map[string]any{"stage": "CE-6", "times": "1"}, map[string]any{"stage": "LS-6", "times": "1"}},
			},
		},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "sanity", TaskFlow: flow})
	if !result.Success {
		t.Fatalf("result = %+v", result)
	}
	calls := executor.callsSnapshot()
	if len(calls) != 1 {
		t.Fatalf("second stage should not run after sanity depletion: %+v", calls)
	}
	if len(result.Summary.Actions) != 2 {
		t.Fatalf("actions = %+v", result.Summary.Actions)
	}
	if result.Summary.Actions[0].Status != "success" || result.Summary.Actions[1].Status != "skipped" {
		t.Fatalf("action statuses = %+v", result.Summary.Actions)
	}
	if result.Summary.SuccessCount != 1 || result.Summary.SkippedCount != 0 {
		t.Fatalf("summary = %+v", result.Summary)
	}
}

func TestRecruitRetriesTransientMAAUpdateFailure(t *testing.T) {
	previousDelay := transientRetryDelay
	transientRetryDelay = 10 * time.Millisecond
	defer func() { transientRetryDelay = previousDelay }()

	networkErr := apperrors.WithStatus("MAA_COMMAND_FAILED", "MAA 退出码 1", 500, true, map[string]any{
		"stderr": "Error: Network error\nCaused by:\n    io: unexpected end of file\n",
	})
	executor := &fakeExecutor{taskErrorSequence: []error{networkErr, nil}}
	service := newTestService(executor, Options{})
	defer service.Close()

	flow := []any{
		map[string]any{
			"id": "recruit-1", "name": "自动公招", "enabled": true,
			"commandId": "recruit", "taskType": "Recruit", "params": map[string]any{},
		},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "recruit-retry", TaskFlow: flow})
	if !result.Success || result.Summary.FailedCount != 0 || result.Summary.SuccessCount != 1 {
		t.Fatalf("result = %+v", result)
	}
	attempts := 0
	for _, call := range executor.callsSnapshot() {
		if call.Kind == "task" {
			attempts++
		}
	}
	if attempts != 2 {
		t.Fatalf("recruit attempts = %d, want 2", attempts)
	}
}

func TestStartupWithoutGameLaunchRetriesTransientMAAUpdateFailure(t *testing.T) {
	previousDelay := transientRetryDelay
	transientRetryDelay = 10 * time.Millisecond
	defer func() { transientRetryDelay = previousDelay }()

	networkErr := apperrors.WithStatus("MAA_COMMAND_FAILED", "MAA 检查资源更新时网络失败，请稍后重试", 500, true, map[string]any{
		"stderr": "Error: Failed to install MaaCore\nCaused by:\n    0: Network error: Failed to fetch version manifest\n    1: io: unexpected end of file\n",
	})
	executor := &fakeExecutor{taskErrorSequence: []error{networkErr, networkErr, nil}}
	service := newTestService(executor, Options{})
	defer service.Close()

	flow := []any{
		map[string]any{
			"id": "startup-1", "name": "启动游戏", "enabled": true,
			"commandId": "startup", "params": map[string]any{"startGameEnabled": false},
		},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "startup-retry", TaskFlow: flow})
	if !result.Success || result.Summary.FailedCount != 0 || result.Summary.SuccessCount != 1 {
		t.Fatalf("result = %+v", result)
	}
	attempts := 0
	for _, call := range executor.callsSnapshot() {
		if call.Kind == "task" {
			attempts++
		}
	}
	if attempts != 3 {
		t.Fatalf("startup attempts = %d, want 3", attempts)
	}
}

func TestClosedEventStageIsMarkedSkippedInsteadOfFailed(t *testing.T) {
	action := buildFightAction(
		"理智作战 (HD-7)",
		"HD-7",
		nil,
		"",
		apperrors.WithStatus("MAA_COMMAND_FAILED", "关卡未开放或不在当前 MAA 资源中", 500, false, map[string]any{"failureKind": "stage_not_open"}),
		"",
	)
	if action.Status != "skipped" {
		t.Fatalf("action = %+v, want skipped", action)
	}
}

func TestResumeFromSkipsCompletedTasks(t *testing.T) {
	executor := &fakeExecutor{}
	service := newTestService(executor, Options{})
	defer service.Close()

	flow := []any{
		map[string]any{"id": "a-1", "name": "启动游戏", "enabled": true, "commandId": "alpha", "params": map[string]any{}},
		map[string]any{"id": "b-1", "name": "理智作战", "enabled": true, "commandId": "beta", "params": map[string]any{}},
		map[string]any{"id": "c-1", "name": "基建换班", "enabled": true, "commandId": "gamma", "params": map[string]any{}},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "resume", TaskFlow: flow, ResumeFrom: 2})
	if !result.Success || result.Stopped {
		t.Fatalf("result = %+v", result)
	}
	calls := executor.callsSnapshot()
	if len(calls) != 1 || calls[0].Command != "gamma" {
		t.Fatalf("resumed flow should run only the remaining task: %+v", calls)
	}
	if result.Summary == nil || result.Summary.SuccessCount != 1 {
		t.Fatalf("summary = %+v", result.Summary)
	}
}

func TestResumeFromBeyondTheFlowRunsNothing(t *testing.T) {
	executor := &fakeExecutor{}
	service := newTestService(executor, Options{})
	defer service.Close()

	flow := []any{
		map[string]any{"id": "a-1", "name": "A", "enabled": true, "commandId": "alpha", "params": map[string]any{}},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "resume-done", TaskFlow: flow, ResumeFrom: 5})
	if !result.Success {
		t.Fatalf("result = %+v", result)
	}
	if calls := executor.callsSnapshot(); len(calls) != 0 {
		t.Fatalf("nothing should run: %+v", calls)
	}
}

func TestEnabledTaskCountIgnoresDisabledTasks(t *testing.T) {
	flow := []any{
		map[string]any{"id": "a-1", "enabled": true},
		map[string]any{"id": "b-1", "enabled": false},
		map[string]any{"id": "c-1", "enabled": true},
	}
	if got := EnabledTaskCount(flow); got != 2 {
		t.Fatalf("EnabledTaskCount = %d, want 2", got)
	}
	if got := EnabledTaskCount(nil); got != 0 {
		t.Fatalf("EnabledTaskCount(nil) = %d, want 0", got)
	}
}

type fakeFightCallbacks struct {
	checkpoints int
	result      *FightCallbackResult
}

func (f *fakeFightCallbacks) Checkpoint(context.Context) string {
	f.checkpoints++
	return "checkpoint"
}

func (f *fakeFightCallbacks) Summary(context.Context, string) *FightCallbackResult {
	return f.result
}

// TestFightRecordsDropsFromCallbacksWhenSummaryIsMissing covers maa-cli builds
// that print no summary block: MaaCore callbacks must still produce a record.
func TestFightRecordsDropsFromCallbacksWhenSummaryIsMissing(t *testing.T) {
	recorder := &fakeDropRecorder{}
	callbacks := &fakeFightCallbacks{result: &FightCallbackResult{
		Stage:      "OS-9",
		SanityUsed: 21,
		Items: []FightDropItem{
			{ItemID: "31053", Name: "化合切削液", Count: 2},
			{ItemID: "4001", Name: "龙门币", Count: 252},
		},
	}}
	executor := &fakeExecutor{stdout: ""}
	service := newTestService(executor, Options{DropRecorder: recorder, FightCallbacks: callbacks})
	defer service.Close()

	flow := []any{
		map[string]any{
			"id":        "fight-1",
			"commandId": "fight",
			"name":      "理智作战",
			"enabled":   true,
			"params":    map[string]any{"stage": "OS-9", "times": "1"},
		},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "callbacks", TaskFlow: flow})
	if !result.Success {
		t.Fatalf("result = %+v", result)
	}
	if callbacks.checkpoints != 1 {
		t.Fatalf("checkpoint calls = %d", callbacks.checkpoints)
	}
	payloads := recorder.payloadSnapshot()
	if len(payloads) != 1 {
		t.Fatalf("drop payloads = %+v", payloads)
	}
	payload := payloads[0].(map[string]any)
	if payload["stage"] != "OS-9" || payload["sanity"] != float64(21) {
		t.Fatalf("payload = %+v", payload)
	}
	items := payload["items"].([]any)
	if len(items) != 2 {
		t.Fatalf("items = %+v", items)
	}
	if len(result.Summary.Actions) != 1 || result.Summary.Actions[0].DropCount != 2 {
		t.Fatalf("actions = %+v", result.Summary.Actions)
	}
}

func TestFightPreservesSeriesWithTimesAndClampsOversizedSeries(t *testing.T) {
	executor := &fakeExecutor{}
	service := newTestService(executor, Options{})
	defer service.Close()

	flow := []any{
		map[string]any{
			"id":        "fight-auto",
			"commandId": "fight",
			"name":      "理智作战",
			"enabled":   true,
			"params": map[string]any{
				"stages": []any{map[string]any{"stage": "1-7", "times": "6"}},
				"series": "0",
			},
		},
		map[string]any{
			"id":        "fight-clamped",
			"commandId": "fight",
			"name":      "理智作战",
			"enabled":   true,
			"params": map[string]any{
				"stages": []any{map[string]any{"stage": "CE-6", "times": "3"}},
				"series": "6",
			},
		},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "series", TaskFlow: flow})
	if !result.Success {
		t.Fatalf("result = %+v", result)
	}
	calls := executor.callsSnapshot()
	if len(calls) != 2 {
		t.Fatalf("calls = %+v", calls)
	}
	wantFirst := []string{"1-7", "--times", "6", "--series=0"}
	if len(calls[0].Args) != len(wantFirst) {
		t.Fatalf("first call args = %v, want %v", calls[0].Args, wantFirst)
	}
	for i := range wantFirst {
		if calls[0].Args[i] != wantFirst[i] {
			t.Fatalf("first call args = %v, want %v", calls[0].Args, wantFirst)
		}
	}
	wantSecond := []string{"CE-6", "--times", "3", "--series=3"}
	if len(calls[1].Args) != len(wantSecond) {
		t.Fatalf("second call args = %v, want %v", calls[1].Args, wantSecond)
	}
	for i := range wantSecond {
		if calls[1].Args[i] != wantSecond[i] {
			t.Fatalf("second call args = %v, want %v", calls[1].Args, wantSecond)
		}
	}
}

func TestStartDailyFlowPublishesLiveResultDuringRun(t *testing.T) {
	executor := &fakeExecutor{}
	var seenLive ExecutionStatus
	var service *Service
	service = newTestService(executor, Options{
		OnProgress: func(progress map[string]any, _ []ScheduleTaskResult) {
			if step, _ := progress["currentStep"].(int); step == 2 && progress["currentTask"] != nil {
				seenLive = service.ExecutionStatusWithResult()
			}
		},
	})
	defer service.Close()

	flow := []any{
		map[string]any{"id": "award-1", "commandId": "award", "name": "领取奖励", "enabled": true, "params": map[string]any{"award": true}},
		map[string]any{"id": "mall-1", "commandId": "mall", "name": "信用收支", "enabled": true, "params": map[string]any{}},
	}
	res := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "live", TaskFlow: flow})
	if !res.Success {
		t.Fatalf("result = %+v", res)
	}
	if !seenLive.IsRunning || !seenLive.HasLiveResult || seenLive.LiveResultRevision != 1 {
		t.Fatalf("live status on step 2 = %+v", seenLive)
	}
	liveSummary, ok := seenLive.LiveResult.(*ExecutionSummary)
	if !ok || liveSummary == nil || liveSummary.SuccessCount != 1 || len(liveSummary.TaskResults) != 1 || liveSummary.TaskResults[0].State != "success" {
		t.Fatalf("live summary on step 2 = %#v", seenLive.LiveResult)
	}
	after := service.ExecutionStatusWithResult()
	if after.IsRunning || after.HasLiveResult || after.LiveResult != nil || !after.HasLastResult || after.LastResultRevision != 1 {
		t.Fatalf("status after completion = %+v", after)
	}
}

func TestLastExecutionSummaryPersistsAcrossRestarts(t *testing.T) {
	dataDir := t.TempDir()
	executor := &fakeExecutor{}
	first := New(executor, config.Paths{DataDir: dataDir}, Options{Delay: noDelay, DisableCronSchedule: true})
	defer first.Close()

	flow := []any{
		map[string]any{"id": "award-1", "commandId": "award", "name": "领取奖励", "enabled": true, "params": map[string]any{"award": true}},
	}
	if res := first.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "persist", TaskFlow: flow}); !res.Success {
		t.Fatalf("result = %+v", res)
	}

	restarted := New(executor, config.Paths{DataDir: dataDir}, Options{Delay: noDelay, DisableCronSchedule: true})
	defer restarted.Close()

	status := restarted.ExecutionStatusWithResult()
	if !status.HasLastResult || status.LastResultRevision != 1 {
		t.Fatalf("restarted status = %+v", status)
	}
	summary, ok := status.LastResult.(*ExecutionSummary)
	if !ok || summary == nil || summary.SuccessCount != 1 || len(summary.TaskResults) != 1 {
		t.Fatalf("restarted summary = %#v", status.LastResult)
	}
}

type sequenceFightCallbacks struct {
	results []*FightCallbackResult
	idx     int
}

func (f *sequenceFightCallbacks) Checkpoint(context.Context) string { return "cp" }
func (f *sequenceFightCallbacks) Summary(context.Context, string) *FightCallbackResult {
	if f.idx >= len(f.results) {
		return nil
	}
	r := f.results[f.idx]
	f.idx++
	return r
}

func TestExecuteFightSkipsUnaffordableStageAndRunsCheaperStage(t *testing.T) {
	executor := &fakeExecutor{}
	cb := &sequenceFightCallbacks{
		results: []*FightCallbackResult{
			{Stage: "PR-B-2", Battles: 2, SanityUsed: 72, RemainingSanity: 33, HasRemainingSanity: true},
			{Stage: "PR-D-1", Battles: 1, SanityUsed: 18, RemainingSanity: 15, HasRemainingSanity: true},
		},
	}
	stageCosts := map[string]float64{"PR-B-2": 36, "PR-D-2": 36, "PR-D-1": 18, "PR-B-1": 18}
	service := newTestService(executor, Options{
		FightCallbacks:  cb,
		StageCostLookup: func(stage string) float64 { return stageCosts[stage] },
	})
	defer service.Close()

	flow := []any{
		map[string]any{
			"id": "fight-1", "name": "理智作战", "enabled": true, "commandId": "fight",
			"params": map[string]any{
				"stages":   []any{map[string]any{"stage": "PR-B-2", "times": "10"}, map[string]any{"stage": "PR-D-2", "times": "58"}, map[string]any{"stage": "PR-D-1", "times": "4"}, map[string]any{"stage": "PR-B-1", "times": "10"}},
				"medicine": 0, "stone": 0,
			},
		},
	}
	res := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "smart-sanity", TaskFlow: flow})
	if !res.Success || res.Summary == nil {
		t.Fatalf("result = %+v", res)
	}
	calls := executor.callsSnapshot()
	if len(calls) != 2 || calls[0].Args[0] != "PR-B-2" || calls[1].Args[0] != "PR-D-1" {
		t.Fatalf("expected only PR-B-2 and PR-D-1 to run (skipping unaffordable PR-D-2 and PR-B-1), got %+v", calls)
	}
	if len(res.Summary.Actions) != 4 {
		t.Fatalf("actions = %+v", res.Summary.Actions)
	}
	if res.Summary.Actions[0].Status != "success" || res.Summary.Actions[1].Status != "skipped" ||
		res.Summary.Actions[2].Status != "success" || res.Summary.Actions[3].Status != "skipped" {
		t.Fatalf("action statuses = %+v", res.Summary.Actions)
	}
}

func TestExecuteFightSkipsUnresolvedHDStageAndRejectedFightStage(t *testing.T) {
	executor := &fakeExecutor{}
	service := newTestService(executor, Options{})
	defer service.Close()

	flow := []any{
		map[string]any{
			"id": "fight-1", "name": "理智作战", "enabled": true, "commandId": "fight",
			"params": map[string]any{
				"stages": []any{
					map[string]any{"stage": "HD-7", "times": "5"},
					map[string]any{"stage": "1-7", "times": "2"},
				},
			},
		},
	}
	res := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "hd-skip", TaskFlow: flow})
	if !res.Success || res.Summary == nil {
		t.Fatalf("result = %+v", res)
	}
	calls := executor.callsSnapshot()
	if len(calls) != 1 || calls[0].Args[0] != "1-7" {
		t.Fatalf("expected unresolved HD-7 to be skipped before executor, got calls=%+v", calls)
	}
	if len(res.Summary.Actions) != 2 || res.Summary.Actions[0].Status != "skipped" || res.Summary.Actions[1].Status != "success" {
		t.Fatalf("unexpected actions = %+v", res.Summary.Actions)
	}

	rejected := buildFightAction("理智作战 (UR-8)", "UR-8", nil, "", errors.New("maacore: AsstAppendTask(Fight) returned 0: maacore: native call rejected"), "")
	if rejected.Status != "skipped" {
		t.Fatalf("expected MaaCore rejected Fight stage to be skipped, got %+v", rejected)
	}
}
