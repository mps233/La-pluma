package mastery

import (
	"context"
	"sync"
	"testing"
	"time"

	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
)

type mutableTrainingProbe struct {
	mu    sync.Mutex
	state TrainingState
	ok    bool
}

func (p *mutableTrainingProbe) TrainingState(context.Context) (TrainingState, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.state, p.ok
}

func (p *mutableTrainingProbe) set(state TrainingState, ok bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.state, p.ok = state, ok
}

type mutableSkillMastery struct {
	mu     sync.Mutex
	levels map[string]map[string]int
}

func (m *mutableSkillMastery) SkillMasteryLevels() map[string]map[string]int {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make(map[string]map[string]int, len(m.levels))
	for op, skills := range m.levels {
		cp := make(map[string]int, len(skills))
		for k, v := range skills {
			cp[k] = v
		}
		out[op] = cp
	}
	return out
}

func (m *mutableSkillMastery) set(levels map[string]map[string]int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.levels = levels
}

func TestAdversarialQueuedItemDefersWhenRoomOccupied(t *testing.T) {
	fixture := newTestFixture(t, func(ctx context.Context, taskConfig map[string]any) (domainrun.DTO, error) {
		return domainrun.DTO{
			RunID: "run-start",
			Result: map[string]any{
				"stdout": `Assistant::append_callback | SubTaskExtraInfo {"what":"OperProgressDetail","details":{"name":"测试干员","result":"Success","result_detail":"Completed","skill_mastery":[1,0,0]}}`,
			},
		}, nil
	})
	probe := &mutableTrainingProbe{
		state: TrainingState{TraineeID: "char_someone_else", TraineeName: "其他干员", RemainSecs: 14400, SlotState: 1},
		ok:    true,
	}
	fixture.service.Scheduler.training = probe

	added := addDefaultItem(t, fixture.service, "char_test", 1, 3, 0)
	id := added.Items[0].ID
	startQueue(t, fixture)

	// Run 10 ticks while another operator is actively training for 4 hours.
	// Must NEVER launch MAA, NEVER increment ConsecutiveFailures, NEVER block!
	for i := range 10 {
		fixture.service.Scheduler.Tick(context.Background())
		if i < 5 {
			fixture.clock.Advance(30 * time.Minute)
		}
	}
	if calls := fixture.executor.callCount(); calls != 0 {
		t.Fatalf("occupied training room must skip MAA launches, got %d calls", calls)
	}
	item, err := fixture.service.Queue.GetItem(id)
	if err != nil {
		t.Fatalf("get item: %v", err)
	}
	if item.Phase != PhaseQueued || item.ConsecutiveFailures != 0 || item.Blocked != nil {
		t.Fatalf("queued item should remain cleanly queued without strikes, got %+v", item)
	}
	if item.NextProbeAt == nil {
		t.Fatal("expected deferred NextProbeAt")
	}

	// Advance past remaining 4h + 2m buffer and free the training room.
	fixture.clock.Advance(3 * time.Hour)
	probe.set(TrainingState{TraineeID: "", RemainSecs: 0, SlotState: 0}, true)
	fixture.service.Scheduler.Tick(context.Background())
	if calls := fixture.executor.callCount(); calls != 1 {
		t.Fatalf("once room is free and probe due, expected 1 MAA launch, got %d", calls)
	}
}

func TestAdversarialQueuedItemRunsWhenSlotFinished(t *testing.T) {
	fixture := newTestFixture(t, func(ctx context.Context, taskConfig map[string]any) (domainrun.DTO, error) {
		return domainrun.DTO{
			RunID: "run-collect",
			Result: map[string]any{
				"stdout": `Assistant::append_callback | SubTaskExtraInfo {"what":"OperProgressDetail","details":{"name":"测试干员","result":"Success","result_detail":"Completed","skill_mastery":[1,0,0]}}`,
			},
		}, nil
	})
	// SlotState=2 means previous trainee finished and is waiting to be collected.
	fixture.service.Scheduler.training = &mutableTrainingProbe{
		state: TrainingState{TraineeID: "char_other", TraineeName: "已完成干员", RemainSecs: 100, SlotState: 2},
		ok:    true,
	}
	addDefaultItem(t, fixture.service, "char_test", 1, 3, 0)
	startQueue(t, fixture)

	fixture.service.Scheduler.Tick(context.Background())
	if calls := fixture.executor.callCount(); calls != 1 {
		t.Fatalf("finished training slot (SlotState=2) must proceed to MAA, got %d calls", calls)
	}
}

func TestAdversarialExtremeRemainSecsClamped(t *testing.T) {
	fixture := newTestFixture(t, nil)
	probe := &mutableTrainingProbe{
		state: TrainingState{TraineeID: "char_other", RemainSecs: 999999999, SlotState: 1},
		ok:    true,
	}
	fixture.service.Scheduler.training = probe
	added := addDefaultItem(t, fixture.service, "char_test", 1, 3, 0)
	id := added.Items[0].ID
	startQueue(t, fixture)

	fixture.service.Scheduler.Tick(context.Background())
	item, _ := fixture.service.Queue.GetItem(id)
	if item.NextProbeAt == nil {
		t.Fatal("expected NextProbeAt")
	}
	next, ok := parseTimestamp(*item.NextProbeAt)
	if !ok {
		t.Fatalf("invalid timestamp: %q", *item.NextProbeAt)
	}
	if delta := next.Sub(fixture.clock.Now()); delta != maxTrainingProbeDefer {
		t.Fatalf("extreme remainSecs must clamp to %v, got %v", maxTrainingProbeDefer, delta)
	}

	// Negative remainSecs must not defer.
	if got := trainingProbeDeferDuration(-500); got != 0 {
		t.Fatalf("negative remainSecs must yield 0, got %v", got)
	}
}

func TestAdversarialAutoRecoverBusyWithoutUnblockingPermanentErrors(t *testing.T) {
	fixture := newTestFixture(t, func(ctx context.Context, taskConfig map[string]any) (domainrun.DTO, error) {
		return domainrun.DTO{
			RunID: "run-recovered",
			Result: map[string]any{
				"stdout": `Assistant::append_callback | SubTaskExtraInfo {"what":"OperProgressDetail","details":{"name":"测试干员","result":"Success","result_detail":"Completed","skill_mastery":[0,1,0]}}`,
			},
		}, nil
	})
	probe := &mutableTrainingProbe{
		state: TrainingState{TraineeID: "char_other", RemainSecs: 3600, SlotState: 1},
		ok:    true,
	}
	fixture.service.Scheduler.training = probe

	// Add 2 items on char_test:
	// - skill 1 (target M3): permanently blocked by OperatorNotFound
	// - skill 2 (target M1): transiently blocked by TrainingRoomBusy (3 strikes)
	res1 := addDefaultItem(t, fixture.service, "char_test", 1, 3, 0)
	res2 := addDefaultItem(t, fixture.service, "char_test", 2, 1, 0)
	idPerm := res1.Items[0].ID
	idBusy := res2.Items[0].ID

	if _, err := fixture.service.Queue.ApplyStepOutcome(idPerm, StepOutcome{ResultDetail: "OperatorNotFound"}, defaultQueueSettings); err != nil {
		t.Fatal(err)
	}
	for range 3 {
		if _, err := fixture.service.Queue.ApplyStepOutcome(idBusy, StepOutcome{ResultDetail: "TrainingRoomBusy"}, defaultQueueSettings); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := fixture.service.Queue.AdvanceCampaign(); err != nil {
		t.Fatal(err)
	}
	st, _ := fixture.service.Status()
	if st.Campaign.Status != CampaignBlocked {
		t.Fatalf("expected campaign blocked before recovery, got %+v", st.Campaign)
	}

	// While room is still occupied: SyncFromSkland + Tick must NOT recover.
	fixture.service.SyncFromSkland(context.Background())
	fixture.service.Scheduler.Tick(context.Background())
	if fixture.executor.callCount() != 0 {
		t.Fatalf("must not recover while room still busy, got %d calls", fixture.executor.callCount())
	}

	// Now room becomes free! SyncFromSkland / Tick must recover ONLY idBusy,
	// leave idPerm blocked, resume campaign, and execute idBusy!
	probe.set(TrainingState{TraineeID: "", RemainSecs: 0, SlotState: 0}, true)
	fixture.service.Scheduler.Tick(context.Background())

	if fixture.executor.callCount() != 1 {
		t.Fatalf("recovered busy item should execute once, got %d calls", fixture.executor.callCount())
	}
	permItem, _ := fixture.service.Queue.GetItem(idPerm)
	if permItem.Phase != PhaseBlocked || permItem.Blocked == nil || permItem.Blocked.Code != "AGENT_MASTERY_OPERATOR_NOT_FOUND" {
		t.Fatalf("permanent blocker must remain blocked untouched, got %+v", permItem)
	}
	busyItem, _ := fixture.service.Queue.GetItem(idBusy)
	if busyItem.Phase != PhaseTraining {
		t.Fatalf("recovered busy item should now be training, got %+v", busyItem)
	}
}

func TestAdversarialSklandSkillSyncAutoCompletesAndAdvances(t *testing.T) {
	fixture := newTestFixture(t, nil)
	skills := &mutableSkillMastery{}
	fixture.service.Scheduler.skillMastery = skills

	// Skill 1 (skchr_test_1): training M1 (target M3) -> Skland reports M1 done (must flip straight to PhaseQueued at ConfirmedLevel=1)
	// Skill 2 (skchr_test_2): queued target M1 -> Skland reports already M1 (must auto-complete with 0 MAA calls)
	r1 := addDefaultItem(t, fixture.service, "char_test", 1, 3, 0)
	r2 := addDefaultItem(t, fixture.service, "char_test", 2, 1, 0)
	id1, id2 := r1.Items[0].ID, r2.Items[0].ID
	startQueue(t, fixture)

	if _, err := fixture.service.Queue.ApplyStepOutcome(id1, StepOutcome{
		ResultDetail: "Completed",
		SkillMastery: []*float64{floatPtr(1), floatPtr(0)},
	}, defaultQueueSettings); err != nil {
		t.Fatal(err)
	}

	skills.set(map[string]map[string]int{
		"char_test": {
			"skchr_test_1": 1,
			"skchr_test_2": 1,
		},
	})
	fixture.service.SyncFromSkland(context.Background())

	if calls := fixture.executor.callCount(); calls != 0 {
		t.Fatalf("Skland sync alone must not launch MAA when scheduler loop is stopped, got %d", calls)
	}
	item1, _ := fixture.service.Queue.GetItem(id1)
	if item1.Phase != PhaseQueued || item1.ConfirmedLevel != 1 || item1.StartedLevel != nil || item1.NextProbeAt != nil {
		t.Fatalf("skill 1 should advance from PhaseTraining(M1) to PhaseQueued(M1->M2), got %+v", item1)
	}
	item2, _ := fixture.service.Queue.GetItem(id2)
	if item2.Phase != PhaseCompleted || item2.ConfirmedLevel != 1 || !item2.LevelVerified || item2.CompletedAt == nil {
		t.Fatalf("skill 2 should auto-complete via Skland, got %+v", item2)
	}
}

func TestAdversarialStaleSklandNeverDowngradesOrMutatesExecuting(t *testing.T) {
	fixture := newTestFixture(t, nil)
	r1 := addDefaultItem(t, fixture.service, "char_test", 1, 3, 2)
	r2 := addDefaultItem(t, fixture.service, "char_test", 2, 1, 0)
	id1, id2 := r1.Items[0].ID, r2.Items[0].ID

	// Put id2 into in-flight PhaseRunning; Skland must NEVER mutate an executing step.
	if _, err := fixture.service.Queue.MarkItemStarting(id2, MarkStartingInput{RunID: "run-inflight", Attempt: 1}); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.service.Queue.MarkItemStepRunning(id2, "run-inflight"); err != nil {
		t.Fatal(err)
	}

	// Stale level 0 for id1 (already confirmed 2), out-of-range level 99 for running id2.
	completed, updated, err := fixture.service.Queue.SyncFromSkillMastery(map[string]map[string]int{
		"char_test": {"skchr_test_1": 0, "skchr_test_2": 99},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(completed) != 0 || updated != 0 {
		t.Fatalf("stale/in-flight sync must produce 0 updates, got completed=%d updated=%d", len(completed), updated)
	}
	item1, _ := fixture.service.Queue.GetItem(id1)
	if item1.ConfirmedLevel != 2 {
		t.Fatalf("stale snapshot downgraded ConfirmedLevel to %d", item1.ConfirmedLevel)
	}
	item2, _ := fixture.service.Queue.GetItem(id2)
	if item2.Phase != PhaseRunning || item2.ConfirmedLevel != 0 {
		t.Fatalf("executing item must never be mutated by Skland sync, got %+v", item2)
	}

	// Out-of-range positive level 99 on non-executing item must clamp safely to 3.
	completed, updated, err = fixture.service.Queue.SyncFromSkillMastery(map[string]map[string]int{
		"char_test": {"skchr_test_1": 99},
	})
	if err != nil || len(completed) != 1 || updated != 1 {
		t.Fatalf("clamped sync failed: completed=%d updated=%d err=%v", len(completed), updated, err)
	}
	item1, _ = fixture.service.Queue.GetItem(id1)
	if item1.ConfirmedLevel != 3 || item1.Phase != PhaseCompleted {
		t.Fatalf("level 99 must clamp to 3 and complete, got %+v", item1)
	}
}

func TestAdversarialConcurrentMasterySyncAndTick(t *testing.T) {
	fixture := newTestFixture(t, func(ctx context.Context, taskConfig map[string]any) (domainrun.DTO, error) {
		return domainrun.DTO{
			RunID: "run-conc",
			Result: map[string]any{
				"stdout": `Assistant::append_callback | SubTaskExtraInfo {"what":"OperProgressDetail","details":{"name":"测试干员","result":"Success","result_detail":"Completed","skill_mastery":[1,0,0]}}`,
			},
		}, nil
	})
	probe := &mutableTrainingProbe{
		state: TrainingState{TraineeID: "char_other", RemainSecs: 600, SlotState: 1},
		ok:    true,
	}
	skills := &mutableSkillMastery{levels: map[string]map[string]int{"char_test": {"skchr_test_1": 0}}}
	fixture.service.Scheduler.training = probe
	fixture.service.Scheduler.skillMastery = skills
	addDefaultItem(t, fixture.service, "char_test", 1, 3, 0)
	startQueue(t, fixture)

	var wg sync.WaitGroup
	for i := range 8 {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			for j := range 10 {
				switch (worker + j) % 4 {
				case 0:
					fixture.service.SyncFromSkland(context.Background())
				case 1:
					fixture.service.Scheduler.Tick(context.Background())
				case 2:
					_, _ = fixture.service.Status()
				case 3:
					if j == 5 {
						probe.set(TrainingState{}, true)
						skills.set(map[string]map[string]int{"char_test": {"skchr_test_1": 3}})
					}
				}
			}
		}(i)
	}
	wg.Wait()
	// Final deterministic sync after all workers finish updating state.
	fixture.service.SyncFromSkland(context.Background())

	st, err := fixture.service.Status()
	if err != nil {
		t.Fatalf("final status: %v", err)
	}
	if len(st.Items) != 1 || st.Items[0].Phase != PhaseCompleted || st.Items[0].ConfirmedLevel != 3 {
		t.Fatalf("expected item cleanly completed after concurrent sync/tick, got %+v", st.Items)
	}
}
