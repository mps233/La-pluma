package mastery

import (
	"context"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

func writeJSON(t *testing.T, path string, value any) {
	t.Helper()
	if err := jsonstore.Write(path, value, true); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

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
	// In Skland's real API, SlotState=2 denotes a built training room slot,
	// so RemainSecs > 0 with SlotState=2 is still actively training and must defer.
	probe := &mutableTrainingProbe{
		state: TrainingState{TraineeID: "char_other", TraineeName: "训练中干员", RemainSecs: 38077, SlotState: 2},
		ok:    true,
	}
	fixture.service.Scheduler.training = probe
	added := addDefaultItem(t, fixture.service, "char_test", 1, 3, 0)
	startQueue(t, fixture)

	fixture.service.Scheduler.Tick(context.Background())
	if calls := fixture.executor.callCount(); calls != 0 {
		t.Fatalf("active training slot (SlotState=2, RemainSecs=38077) must defer MAA, got %d calls", calls)
	}

	// Once RemainSecs <= 0 (finished and waiting to collect), advance past deferred probe and run MAA.
	fixture.clock.Advance(12 * time.Hour)
	probe.set(TrainingState{TraineeID: "char_other", TraineeName: "已完成干员", RemainSecs: 0, SlotState: 2}, true)
	fixture.service.Scheduler.Tick(context.Background())
	if calls := fixture.executor.callCount(); calls != 1 {
		t.Fatalf("finished training slot (RemainSecs=0) must proceed to MAA, got %d calls", calls)
	}
	if _, err := fixture.service.Queue.GetItem(added.Items[0].ID); err != nil {
		t.Fatalf("get item: %v", err)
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

func TestAdversarialMasteryMaterialNodesCraftableAndNoDoubleCount(t *testing.T) {
	db := &MaterialDatabase{
		Items: map[string]MaterialItem{
			"t4_a": {Name: "高阶材料甲", IconID: "t4_a"},
			"t4_b": {Name: "高阶材料乙", IconID: "t4_b"},
			"t3_s": {Name: "共享基础材料", IconID: "t3_s"},
		},
		Recipes: map[string]map[string]float64{
			"t4_a": {"t3_s": 2},
			"t4_b": {"t3_s": 2},
		},
	}
	level := MasteryLevel{
		Level: 3,
		Materials: []MasteryMaterial{
			{ID: "t4_a", Name: "高阶材料甲", Count: 2}, // needs 4 t3_s
			{ID: "t4_b", Name: "高阶材料乙", Count: 2}, // needs 4 t3_s (total 8)
		},
	}
	// Depot only has 5 t3_s: enough to craft t4_a (uses 4, leaving 1), NOT enough for t4_b!
	nodes := MaterialNodesForLevel(level, map[string]float64{"t3_s": 5}, db)
	if len(nodes) != 2 {
		t.Fatalf("expected 2 nodes, got %d", len(nodes))
	}
	if !nodes[0].Craftable || nodes[0].StillNeeded != 2 {
		t.Fatalf("t4_a should be Craftable=true with StillNeeded=2, got %+v", nodes[0])
	}
	if nodes[1].Craftable {
		t.Fatalf("t4_b must NOT double-count shared t3_s, got %+v", nodes[1])
	}

	// Cyclic recipe must never hang and must return Craftable=false.
	cyclicDB := &MaterialDatabase{
		Items:   map[string]MaterialItem{"a": {Name: "A"}, "b": {Name: "B"}},
		Recipes: map[string]map[string]float64{"a": {"b": 1}, "b": {"a": 1}},
	}
	cyclicNodes := MaterialNodesForLevel(MasteryLevel{
		Level:     1,
		Materials: []MasteryMaterial{{ID: "a", Name: "A", Count: 1}},
	}, map[string]float64{}, cyclicDB)
	if cyclicNodes[0].Craftable {
		t.Fatalf("cyclic recipe must never report craftable: %+v", cyclicNodes[0])
	}
}

type fakeMaterialFarmer struct {
	mu           sync.Mutex
	calls        int
	lastMats     []MasteryMaterial
	lastLabels   []string
	nextResponse MaterialFarmSyncResult
}

func (f *fakeMaterialFarmer) SyncMasterySmartStages(materials []MasteryMaterial, labels []string, _ string) (MaterialFarmSyncResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	f.lastMats = append([]MasteryMaterial{}, materials...)
	f.lastLabels = append([]string{}, labels...)
	if len(materials) == 0 {
		return MaterialFarmSyncResult{OpenStages: []MaterialFarmStage{}, ClosedStages: []MaterialFarmStage{}, Warnings: []string{}, Ready: true}, nil
	}
	return f.nextResponse, nil
}

func TestAdversarialAutoFarmFullClosedLoop(t *testing.T) {
	var executed []string
	var execMu sync.Mutex
	nextDetail := "Completed"
	fixture := newTestFixture(t, func(_ context.Context, taskConfig map[string]any) (domainrun.DTO, error) {
		execMu.Lock()
		tasks := taskConfig["tasks"].([]any)
		for _, raw := range tasks {
			task := raw.(map[string]any)
			if task["type"] == "OperProgress" {
				executed = append(executed, task["name"].(string))
			}
		}
		detail := nextDetail
		execMu.Unlock()
		return domainrun.DTO{
			RunID: "run-autofarm",
			Result: map[string]any{
				"stdout": `Assistant::append_callback | SubTaskExtraInfo {"what":"OperProgressDetail","details":{"name":"测试干员","result":"Success","result_detail":"` + detail + `","skill_mastery":[1,0,0]}}`,
			},
		}, nil
	})
	// Write mastery data with 2 skills: skill 1 needs 4x 31034 (craftable from 2x 31033 each = 8x 31033),
	// skill 2 needs 2x 30012 (already in depot).
	writeJSON(t, filepath.Join(fixture.paths.DataDir, "operator-mastery.json"), map[string]any{
		"operators": map[string]any{
			"char_test": map[string]any{
				"id": "char_test", "name": "测试干员", "rarity": 6, "profession": "近卫", "professionId": "WARRIOR",
				"skills": []any{
					map[string]any{
						"index": 1, "skillId": "skchr_test_1", "name": "缺料技能",
						"mastery": []any{
							map[string]any{"level": 1, "materials": []any{map[string]any{"id": "31034", "name": "晶体电路", "count": 4}}},
						},
					},
					map[string]any{
						"index": 2, "skillId": "skchr_test_2", "name": "齐料技能",
						"mastery": []any{
							map[string]any{"level": 1, "materials": []any{map[string]any{"id": "30012", "name": "固源岩", "count": 2}}},
						},
					},
				},
			},
		},
		"metadata": map[string]any{"lastUpdated": "2026-11-08T00:00:00Z"},
	})
	fixture.service.Data.materialOverride = &MaterialDatabase{
		Items: map[string]MaterialItem{
			"31034": {Name: "晶体电路", IconID: "31034"},
			"31033": {Name: "晶体元件", IconID: "31033"},
			"30012": {Name: "固源岩", IconID: "30012"},
		},
		Recipes: map[string]map[string]float64{
			"31034": {"31033": 2},
		},
	}
	writeJSON(t, fixture.paths.DepotPath(), map[string]any{
		"items":     []any{map[string]any{"id": "30012", "count": 10}, map[string]any{"id": "31033", "count": 0}},
		"timestamp": "2026-11-08T01:00:00Z",
	})
	farmer := &fakeMaterialFarmer{
		nextResponse: MaterialFarmSyncResult{
			OpenStages:   []MaterialFarmStage{{Stage: "UR-8", Times: 16, IsActivity: true, ActivityName: "未许之地"}},
			ClosedStages: []MaterialFarmStage{},
			Warnings:     []string{},
			Ready:        false,
		},
	}
	fixture.service.Scheduler.farmer = farmer
	fixture.service.Scheduler.data = fixture.service.Data

	// 1. Add skill 1 (short) and skill 2 (ready): AddItems immediately syncs auto-farm stages.
	if _, err := fixture.service.AddItems([]AddItemInput{
		{OperatorID: "char_test", SkillIndex: 1, TargetLevel: 1, DeclaredLevel: 0},
		{OperatorID: "char_test", SkillIndex: 2, TargetLevel: 1, DeclaredLevel: 0},
	}, CampaignContext{}); err != nil {
		t.Fatal(err)
	}
	if farmer.calls == 0 || len(farmer.lastMats) == 0 {
		t.Fatalf("AddItems must immediately sync mastery auto-farming stages, got calls=%d mats=%+v", farmer.calls, farmer.lastMats)
	}

	// 2. Single Tick parks skill 1 (without launching MAA!) AND immediately executes skill 2 in the same tick!
	fixture.service.Scheduler.Tick(context.Background())
	it1, _ := fixture.service.Queue.GetItem("char_test:1")
	it2, _ := fixture.service.Queue.GetItem("char_test:2")
	if it1.Phase != PhaseBlocked || it1.Blocked == nil || it1.Blocked.Code != "AGENT_MASTERY_RESOURCE_INSUFFICIENT" || !strings.Contains(it1.Blocked.Message, "UR-8(活动)") {
		t.Fatalf("skill 1 must be parked with UR-8(活动) auto-farm message, got %+v", it1)
	}
	if it2.Phase != PhaseTraining {
		t.Fatalf("skill 2 (materials ready) must immediately start training in same tick, got %+v", it2)
	}
	if len(executed) != 1 || !strings.Contains(executed[0], "齐料技能") {
		t.Fatalf("MAA must only launch for ready skill 2, got executed=%+v", executed)
	}

	// 3. Complete skill 2, then simulate daily combat finishing & Skland updating depot with 8x 31033 (enough to craft 4x 31034!).
	_, _, _ = fixture.service.Queue.SyncFromSkillMastery(map[string]map[string]int{"char_test": {"skchr_test_2": 1}})
	_, _ = fixture.service.Queue.AdvanceCampaign()
	stBlocked, _ := fixture.service.Status()
	if stBlocked.Campaign.Status != CampaignBlocked {
		t.Fatalf("campaign should pause in CampaignBlocked while only parked skill 1 remains, got %s", stBlocked.Campaign.Status)
	}
	writeJSON(t, fixture.paths.DepotPath(), map[string]any{
		"items":     []any{map[string]any{"id": "30012", "count": 10}, map[string]any{"id": "31033", "count": 8}},
		"timestamp": "2026-11-08T02:00:00Z",
	})
	fixture.service.SyncFromSkland(context.Background())

	// Skill 1 must auto-unblock to PhaseQueued and campaign must auto-resume to CampaignRunning!
	stResumed, _ := fixture.service.Status()
	it1After, _ := fixture.service.Queue.GetItem("char_test:1")
	if it1After.Phase != PhaseQueued || stResumed.Campaign.Status != CampaignRunning {
		t.Fatalf("depot refill must auto-unblock skill 1 & resume campaign, got item=%+v campaign=%s", it1After, stResumed.Campaign.Status)
	}

	// 4. Anti-loop guard: if MAA itself reports ResourceInsufficient on skill 1, SyncFromSkland with UNCHANGED depot timestamp
	//    must NOT unblock it (zero infinite loop!); newer depot timestamp DOES unblock it.
	execMu.Lock()
	nextDetail = "ResourceInsufficient"
	execMu.Unlock()
	fixture.service.Scheduler.Tick(context.Background())
	it1MaaBlocked, _ := fixture.service.Queue.GetItem("char_test:1")
	if it1MaaBlocked.Phase != PhaseBlocked {
		t.Fatalf("expected MAA ResourceInsufficient block, got %+v", it1MaaBlocked)
	}
	fixture.service.SyncFromSkland(context.Background())
	it1StillBlocked, _ := fixture.service.Queue.GetItem("char_test:1")
	if it1StillBlocked.Phase != PhaseBlocked {
		t.Fatalf("unchanged depot timestamp must NOT auto-unblock MAA ResourceInsufficient (anti-loop), got %+v", it1StillBlocked)
	}
	writeJSON(t, fixture.paths.DepotPath(), map[string]any{
		"items":     []any{map[string]any{"id": "30012", "count": 10}, map[string]any{"id": "31034", "count": 4}},
		"timestamp": "2026-11-08T03:00:00Z",
	})
	fixture.service.SyncFromSkland(context.Background())
	it1Unblocked, _ := fixture.service.Queue.GetItem("char_test:1")
	if it1Unblocked.Phase != PhaseQueued {
		t.Fatalf("newer depot timestamp with sufficient materials must auto-unblock MAA block, got %+v", it1Unblocked)
	}

	// 5. Turning autoFarmMaterials OFF clears mastery farming stages immediately.
	if _, err := fixture.service.UpdateSettings(map[string]any{"autoFarmMaterials": false}); err != nil {
		t.Fatal(err)
	}
	if len(farmer.lastMats) != 0 {
		t.Fatalf("disabling autoFarmMaterials must clear mastery farming stages, got %+v", farmer.lastMats)
	}
}
