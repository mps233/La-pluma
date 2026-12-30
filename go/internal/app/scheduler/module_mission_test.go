package scheduler

import (
	"context"
	"testing"

	"github.com/mps233/la-pluma/go/internal/config"
)

type stubModuleMissionRunner struct {
	called   int
	outcomes []ModuleMissionRunOutcome
}

func (s *stubModuleMissionRunner) RunPendingModuleMissions(_ context.Context, _ ConnectionDefaults) ([]ModuleMissionRunOutcome, bool) {
	s.called++
	return s.outcomes, false
}

func TestDailyFlowRunsPendingModuleMissionsBeforeFight(t *testing.T) {
	exec := &fakeExecutor{}
	runner := &stubModuleMissionRunner{
		outcomes: []ModuleMissionRunOutcome{
			{TaskName: "模组解锁任务 (德克萨斯·Y模组)", Stage: "CB-3", Times: 5, Status: "success", Message: "已自动导航至 CB-3 完成 5 次"},
		},
	}
	svc := New(exec, config.Paths{DataDir: t.TempDir()}, Options{
		DisableCronSchedule: true,
		ModuleMissionRunner: runner,
		Delay:               noDelay,
	})
	res := svc.StartDailyFlow(context.Background(), DailyFlowRequest{
		ScheduleID: "test-module-mission",
		TaskFlow: []any{
			map[string]any{"id": "startup-1", "commandId": "startup", "name": "启动游戏", "enabled": true, "params": map[string]any{}},
			map[string]any{"id": "fight-1", "commandId": "fight", "name": "理智作战", "enabled": true, "params": map[string]any{"stage": "1-7", "times": "1"}},
		},
	})
	if !res.Success || runner.called != 1 {
		t.Fatalf("expected module mission runner called once in daily flow, got res=%+v called=%d", res, runner.called)
	}
	found := false
	for _, act := range res.Summary.Actions {
		if act.Action == "module_mission" && act.Status == "success" && act.Stage == "CB-3" {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("expected module_mission action in summary, got %+v", res.Summary.Actions)
	}
}
