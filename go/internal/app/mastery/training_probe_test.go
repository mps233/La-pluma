package mastery

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
)

type fakeTrainingProbe struct {
	state TrainingState
	ok    bool
}

func (p fakeTrainingProbe) TrainingState(context.Context) (TrainingState, bool) {
	return p.state, p.ok
}

func TestSchedulerSchedulesFromLiveTraining(t *testing.T) {
	fixture := newTestFixture(t, nil)
	added := addDefaultItem(t, fixture.service, "char_test", 1, 3, 0)
	id := added.Items[0].ID
	startQueue(t, fixture)
	if _, err := fixture.service.Queue.ApplyStepOutcome(id, StepOutcome{
		ResultDetail: "Completed",
		SkillMastery: []*float64{floatPtr(1)},
	}, defaultQueueSettings); err != nil {
		t.Fatalf("start training: %v", err)
	}
	fixture.clock.Advance(61 * time.Minute)
	fixture.service.Scheduler.training = fakeTrainingProbe{
		state: TrainingState{TraineeID: "char_test", TraineeName: "测试干员", RemainSecs: 3600, SlotState: 1},
		ok:    true,
	}
	fixture.service.Scheduler.Tick(context.Background())
	if calls := fixture.executor.callCount(); calls != 0 {
		t.Fatalf("live training must skip MAA, got %d calls", calls)
	}
	item, err := fixture.service.Queue.GetItem(id)
	if err != nil || item.NextProbeAt == nil {
		t.Fatalf("read item: %+v %v", item, err)
	}
	next, ok := parseTimestamp(*item.NextProbeAt)
	if !ok {
		t.Fatalf("invalid next probe: %v", *item.NextProbeAt)
	}
	delta := next.Sub(fixture.clock.Now())
	if delta < 61*time.Minute || delta > 63*time.Minute {
		t.Fatalf("next probe should follow remainSecs, got %v", delta)
	}
	if item.Phase != PhaseTraining {
		t.Fatalf("phase changed: %+v", item)
	}
}

func TestSchedulerMarksInterruptedWhenTraineeMismatches(t *testing.T) {
	fixture := newTestFixture(t, nil)
	added := addDefaultItem(t, fixture.service, "char_test", 1, 3, 0)
	id := added.Items[0].ID
	startQueue(t, fixture)
	if _, err := fixture.service.Queue.ApplyStepOutcome(id, StepOutcome{
		ResultDetail: "Completed",
		SkillMastery: []*float64{floatPtr(1)},
	}, defaultQueueSettings); err != nil {
		t.Fatalf("start training: %v", err)
	}
	fixture.clock.Advance(61 * time.Minute)
	fixture.service.Scheduler.training = fakeTrainingProbe{
		state: TrainingState{TraineeID: "char_other", TraineeName: "另一位干员", RemainSecs: 3600, SlotState: 1},
		ok:    true,
	}
	fixture.service.Scheduler.Tick(context.Background())
	item, err := fixture.service.Queue.GetItem(id)
	if err != nil {
		t.Fatalf("read item: %v", err)
	}
	if item.Phase != PhaseFailed || item.Blocked == nil || item.Blocked.Code != "AGENT_MASTERY_TRAINING_INTERRUPTED" {
		t.Fatalf("mismatched trainee should interrupt: %+v", item)
	}
	if calls := fixture.executor.callCount(); calls != 0 {
		t.Fatalf("mismatched training must skip MAA, got %d calls", calls)
	}
}

func TestSchedulerParksBaseStationedOperatorAndRecoversOnShiftChange(t *testing.T) {
	executedOps := []string{}
	fixture := newTestFixture(t, func(ctx context.Context, taskConfig map[string]any) (domainrun.DTO, error) {
		tasks, _ := taskConfig["tasks"].([]any)
		operProgress, _ := tasks[1].(map[string]any)
		params, _ := operProgress["params"].(map[string]any)
		plans, _ := params["plans"].([]any)
		plan, _ := plans[0].(map[string]any)
		name, _ := plan["name"].(string)
		executedOps = append(executedOps, name)
		return domainrun.DTO{
			RunID: "run-" + name,
			Result: map[string]any{
				"stdout": `Assistant::append_callback | SubTaskExtraInfo {"what":"OperProgressDetail","details":{"name":"` + name + `","result":"Success","result_detail":"Completed","skill_mastery":[1,0,0]}}`,
			},
		}, nil
	})
	if err := os.WriteFile(filepath.Join(fixture.paths.DataDir, "operbox.json"), []byte(`{
		"timestamp": "2026-11-01T00:00:00.000Z",
		"data": [
			{"id": "char_test", "name": "测试干员", "rarity": 6, "profession": "术师", "elite": 2, "level": 60},
			{"id": "char_other", "name": "另一位干员", "rarity": 5, "profession": "近卫", "elite": 2, "level": 50}
		]
	}`), 0o600); err != nil {
		t.Fatalf("seed operbox: %v", err)
	}
	idStationed := addDefaultItem(t, fixture.service, "char_test", 1, 1, 0).Items[0].ID
	idIdle := addDefaultItem(t, fixture.service, "char_other", 1, 1, 0).Items[0].ID
	startQueue(t, fixture)

	probe := &mutableTrainingProbe{
		state: TrainingState{
			StationedOperators: map[string]string{"char_test": "制造站"},
			StationedKnown:     true,
		},
		ok: true,
	}
	fixture.service.Scheduler.training = probe

	// Tick 1: char_test is stationed in 制造站 -> parked without calling MAA,
	// and campaign immediately advances to execute char_other.
	fixture.service.Scheduler.Tick(context.Background())

	itemStationed, err := fixture.service.Queue.GetItem(idStationed)
	if err != nil {
		t.Fatalf("get stationed item: %v", err)
	}
	if itemStationed.Phase != PhaseBlocked || itemStationed.Blocked == nil || itemStationed.Blocked.Code != "AGENT_MASTERY_BASE_STATIONED" {
		t.Fatalf("expected AGENT_MASTERY_BASE_STATIONED block, got %+v", itemStationed)
	}
	if !strings.Contains(itemStationed.Blocked.Message, "制造站") {
		t.Fatalf("expected facility name in message, got %q", itemStationed.Blocked.Message)
	}
	if len(executedOps) != 1 || executedOps[0] != "另一位干员" {
		t.Fatalf("expected only idle operator to execute, got %+v", executedOps)
	}
	itemIdle, _ := fixture.service.Queue.GetItem(idIdle)
	if itemIdle.Phase != PhaseTraining {
		t.Fatalf("expected idle operator to enter training, got %+v", itemIdle)
	}

	// Mark idle operator completed via Skland and simulate shift change:
	// char_test leaves 制造站 -> must automatically recover and execute!
	if _, _, err := fixture.service.Queue.SyncFromSkillMastery(map[string]map[string]int{
		"char_other": {"skchr_other_1": 1},
	}); err != nil {
		t.Fatalf("complete idle item: %v", err)
	}
	probe.set(TrainingState{
		StationedOperators: nil,
		StationedKnown:     true,
	}, true)

	fixture.service.Scheduler.Tick(context.Background())

	if len(executedOps) != 2 || executedOps[1] != "测试干员" {
		t.Fatalf("expected stationed operator to auto-recover after leaving base, got %+v", executedOps)
	}
	itemRecovered, _ := fixture.service.Queue.GetItem(idStationed)
	if itemRecovered.Phase != PhaseTraining {
		t.Fatalf("expected recovered operator in training, got %+v", itemRecovered)
	}
}

func TestBaseStationedNotFoundAutoRecoversOnceAndPreventsLoops(t *testing.T) {
	fixture := newTestFixture(t, func(ctx context.Context, taskConfig map[string]any) (domainrun.DTO, error) {
		return domainrun.DTO{
			RunID: "run-notfound",
			Result: map[string]any{
				"stdout": `Assistant::append_callback | SubTaskExtraInfo {"what":"OperProgressDetail","details":{"name":"测试干员","result":"Failed","result_detail":"OperatorNotFound"}}`,
			},
		}, nil
	})
	id := addDefaultItem(t, fixture.service, "char_test", 1, 1, 0).Items[0].ID
	startQueue(t, fixture)

	probe := &mutableTrainingProbe{
		state: TrainingState{
			StationedOperators: map[string]string{"char_test": "控制中枢"},
			StationedKnown:     true,
		},
		ok: true,
	}
	fixture.service.Scheduler.training = probe

	// Manual retry bypasses preflight even while stationed; MAA returns OperatorNotFound.
	if _, err := fixture.service.Queue.RetryItem(id); err != nil {
		t.Fatalf("retry item: %v", err)
	}
	fixture.service.Scheduler.Tick(context.Background())

	if fixture.executor.callCount() != 1 {
		t.Fatalf("manual retry should execute once, got %d", fixture.executor.callCount())
	}
	it, _ := fixture.service.Queue.GetItem(id)
	if it.Phase != PhaseBlocked || it.Blocked == nil || it.Blocked.Code != "AGENT_MASTERY_OPERATOR_NOT_FOUND" {
		t.Fatalf("expected OperatorNotFound block, got %+v", it)
	}
	if !strings.Contains(it.Blocked.Message, "控制中枢") {
		t.Fatalf("expected facility annotation in message, got %q", it.Blocked.Message)
	}

	// While still in 控制中枢: Tick must NOT retry.
	fixture.service.Scheduler.Tick(context.Background())
	if fixture.executor.callCount() != 1 {
		t.Fatalf("must not recover while still stationed, got %d", fixture.executor.callCount())
	}

	// Operator leaves 控制中枢 -> auto-recovers ONCE and retries.
	probe.set(TrainingState{StationedOperators: nil, StationedKnown: true}, true)
	fixture.service.Scheduler.Tick(context.Background())
	if fixture.executor.callCount() != 2 {
		t.Fatalf("expected one auto-recovery execution after leaving base, got %d", fixture.executor.callCount())
	}

	// Because the second OperatorNotFound happened while NOT stationed, subsequent
	// ticks must NOT auto-recover again (anti-loop guard).
	fixture.service.Scheduler.Tick(context.Background())
	fixture.service.Scheduler.Tick(context.Background())
	if fixture.executor.callCount() != 2 {
		t.Fatalf("anti-loop guard failed: expected 2 calls total, got %d", fixture.executor.callCount())
	}
}
