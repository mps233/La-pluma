package training

import (
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
)

func setupDualChipFixtures(t *testing.T, service *Service, depotItems []any, queueItems []any, stages []any, planMode string) {
	t.Helper()
	dataDir := service.paths.DataDir
	resourceDir := fixtureResourceDir(t, service)

	writeJSON(t, filepath.Join(resourceDir, "item_index.json"), map[string]any{
		"3281":  map[string]any{"name": "特种芯片"},
		"3282":  map[string]any{"name": "特种芯片组"},
		"3283":  map[string]any{"name": "特种双芯片", "formula": map[string]any{"3282": 2, "32001": 1}},
		"32001": map[string]any{"name": "芯片助剂"},
		"31034": map[string]any{"name": "晶体电路", "bestStages": []any{map[string]any{"stage": "10-11", "efficiency": 1}}},
		"30165": map[string]any{"name": "重相位对映体", "bestStages": []any{map[string]any{"stage": "14-6", "efficiency": 1}}},
		"31114": map[string]any{"name": "聚能动力单元", "bestStages": []any{map[string]any{"stage": "14-8", "efficiency": 1}}},
	})
	writeJSON(t, filepath.Join(dataDir, "operator-materials.json"), map[string]any{
		"operators": map[string]any{
			"char_makoto": map[string]any{
				"id": "char_makoto", "name": "结城理", "rarity": 6, "profession": "特种",
				"elite2": map[string]any{
					"materials": []any{
						map[string]any{"id": "30165", "name": "重相位对映体", "count": 4},
						map[string]any{"id": "31114", "name": "聚能动力单元", "count": 2},
					},
					"chips": []any{
						map[string]any{"id": "3283", "name": "特种双芯片", "count": 4},
					},
				},
			},
			"char_dminon": map[string]any{
				"id": "char_dminon", "name": "国度", "rarity": 6, "profession": "特种",
				"elite2": map[string]any{
					"materials": []any{
						map[string]any{"id": "31034", "name": "晶体电路", "count": 2},
					},
					"chips": []any{
						map[string]any{"id": "3283", "name": "特种双芯片", "count": 4},
					},
				},
			},
		},
	})
	writeJSON(t, filepath.Join(dataDir, "operbox.json"), map[string]any{
		"data": []any{
			map[string]any{"id": "char_makoto", "name": "结城理", "rarity": 6, "profession": "特种", "elite": 1, "level": 80, "own": true},
			map[string]any{"id": "char_dminon", "name": "国度", "rarity": 6, "profession": "特种", "elite": 1, "level": 80, "own": true},
		},
	})
	writeJSON(t, filepath.Join(dataDir, "depot.json"), map[string]any{
		"items":     depotItems,
		"timestamp": "2026-12-25T17:08:29.057Z",
	})
	writeJSON(t, filepath.Join(dataDir, "user-configs", "training-queue.json"), map[string]any{
		"queue":       queueItems,
		"settings":    map[string]any{"autoSwitch": true, "notifyOnComplete": true},
		"lastUpdated": "2026-12-25T17:00:00.000Z",
	})
	params := map[string]any{
		"stage":                 "HD-7",
		"stages":                stages,
		"smartPlanMode":         planMode,
		"smartDepotTimestamp":   "2026-12-25T16:00:00.000Z",
		"smartProgressRecorded": false,
	}
	writeJSON(t, filepath.Join(dataDir, "user-configs", "automation-tasks.json"), map[string]any{
		"taskFlow": []any{
			map[string]any{"id": "fight-1", "commandId": "fight", "enabled": true, "params": params},
		},
		"schedule": map[string]any{"enabled": false, "times": []any{}},
	})
}

func TestAdversarialClosedChipStageNeverPrunesOperator(t *testing.T) {
	// Monday 2026-11-09: PR-D (Guard/Specialist) is CLOSED (open days: Sun=0, Tue=2, Wed=3, Sat=6).
	currentNow := time.Date(2026, 11, 9, 12, 0, 0, 0, time.UTC)
	service := NewWithOptions(Options{
		Paths:  config.Paths{DataDir: t.TempDir(), MaaDataDir: t.TempDir(), MaaCacheDir: t.TempDir()},
		Logger: testLogger(),
		Now:    func() time.Time { return currentNow },
	})
	setupDualChipFixtures(t, service,
		[]any{
			map[string]any{"id": "30165", "count": 8},
			map[string]any{"id": "31114", "count": 8},
			map[string]any{"id": "32001", "count": 10},
			map[string]any{"id": "3282", "count": 0}, // needs 8 Specialist Chip Packs -> PR-D-2 (CLOSED on Monday!)
			map[string]any{"id": "4001", "count": 1000000},
		},
		[]any{
			map[string]any{"operatorId": "char_makoto", "currentElite": 1, "targetElite": 2, "priority": 1},
			map[string]any{"operatorId": "char_dminon", "currentElite": 1, "targetElite": 2, "priority": 2},
		},
		[]any{
			map[string]any{"stage": "PR-D-2", "times": "16", "smart": true},
		},
		"current",
	)

	if err := service.UpdateSmartTrainingStages(); err != nil {
		t.Fatal(err)
	}
	queue, err := service.GetTrainingQueue()
	if err != nil {
		t.Fatal(err)
	}
	if len(queue.Queue) != 2 || queue.Queue[0].OperatorID != "char_makoto" {
		t.Fatalf("closed chip stage must NEVER prune head operator, got queue: %+v", queue.Queue)
	}
	if queue.Queue[0].IsComplete {
		t.Fatalf("operator missing closed-day chips must not be marked complete")
	}

	// Next day (Tuesday 2026-11-10): PR-D-2 OPENS! Because smartPlanMode was
	// preserved, UpdateSmartTrainingStages must automatically restore PR-D-2.
	currentNow = time.Date(2026, 11, 10, 12, 0, 0, 0, time.UTC)
	if err := service.UpdateSmartTrainingStages(); err != nil {
		t.Fatal(err)
	}
	cfg := decodeJSON(t, filepath.Join(service.paths.DataDir, "user-configs", "automation-tasks.json"))
	fight := cfg["taskFlow"].([]any)[0].(map[string]any)
	stages := fight["params"].(map[string]any)["stages"].([]any)
	foundPRD2 := false
	for _, raw := range stages {
		st := raw.(map[string]any)
		if st["smart"] == true && st["stage"] == "PR-D-2" {
			foundPRD2 = true
		}
	}
	if !foundPRD2 {
		t.Fatalf("expected PR-D-2 restored on Tuesday when stage opens, got stages: %+v", stages)
	}
}

func TestAdversarialCraftableDualChipsConsistentAndAutoSwitch(t *testing.T) {
	// Tuesday 2026-11-10: PR-D is OPEN.
	service := NewWithOptions(Options{
		Paths:  config.Paths{DataDir: t.TempDir(), MaaDataDir: t.TempDir(), MaaCacheDir: t.TempDir()},
		Logger: testLogger(),
		Now:    func() time.Time { return time.Date(2026, 11, 10, 12, 0, 0, 0, time.UTC) },
	})
	// Mirrors exact real-world state:
	// - #1 makoto needs 4x Specialist Dual Chips (have 0), depot has 9x Specialist Chip Packs + 14x Catalysts -> 100% craftable!
	// - #2 dminon ALSO needs 4x Specialist Dual Chips + 2x Crystalline Circuits (have 0) -> NOT complete!
	// - automation-tasks.json currently has ZERO smart stages left, only smartPlanMode="current".
	setupDualChipFixtures(t, service,
		[]any{
			map[string]any{"id": "30165", "count": 8},
			map[string]any{"id": "31114", "count": 8},
			map[string]any{"id": "3283", "count": 0},
			map[string]any{"id": "3282", "count": 9},
			map[string]any{"id": "32001", "count": 14},
			map[string]any{"id": "4001", "count": 1000000},
		},
		[]any{
			map[string]any{"operatorId": "char_makoto", "currentElite": 1, "targetElite": 2, "priority": 1},
			map[string]any{"operatorId": "char_dminon", "currentElite": 1, "targetElite": 2, "priority": 2},
		},
		[]any{
			map[string]any{"stage": "Annihilation", "times": "", "pinned": true},
			map[string]any{"stage": "HD-7", "times": "", "pinned": false},
		},
		"current",
	)

	// 1. GetTrainingQueue must mark #1 complete (craftable) while keeping direct Have=0.
	qBefore, err := service.GetTrainingQueue()
	if err != nil {
		t.Fatal(err)
	}
	if !qBefore.Queue[0].IsComplete || qBefore.Queue[0].Progress != 100 {
		t.Fatalf("craftable head operator must report IsComplete=true Progress=100, got %+v", qBefore.Queue[0])
	}
	if qBefore.Queue[1].IsComplete {
		t.Fatalf("second operator missing circuits must not be complete")
	}

	// 2. GenerateTrainingPlan("current") must report all materials ready (no ghost operator with 0 stages).
	planBefore, err := service.GenerateTrainingPlan("current", "Official")
	if err != nil {
		t.Fatal(err)
	}
	if len(planBefore.Operators) != 0 || len(planBefore.Stages) != 0 || len(planBefore.Warnings) != 1 || planBefore.Warnings[0] != "所有干员的材料已集齐！" {
		t.Fatalf("craftable plan should report complete, got %+v", planBefore)
	}

	// 3. UpdateSmartTrainingStages must wake up even with 0 smart stages, pop #1 makoto,
	//    keep #2 dminon, and inject #2's farming stages (10-11)!
	if err := service.UpdateSmartTrainingStages(); err != nil {
		t.Fatal(err)
	}
	qAfter, err := service.GetTrainingQueue()
	if err != nil {
		t.Fatal(err)
	}
	if len(qAfter.Queue) != 1 || qAfter.Queue[0].OperatorID != "char_dminon" || numberOr(qAfter.Queue[0].Priority, 0) != 1 {
		t.Fatalf("expected makoto popped and dminon promoted to priority 1, got %+v", qAfter.Queue)
	}
	cfg := decodeJSON(t, filepath.Join(service.paths.DataDir, "user-configs", "automation-tasks.json"))
	fight := cfg["taskFlow"].([]any)[0].(map[string]any)
	stages := fight["params"].(map[string]any)["stages"].([]any)
	found1011 := false
	for _, raw := range stages {
		st := raw.(map[string]any)
		if st["smart"] == true && st["stage"] == "10-11" {
			found1011 = true
		}
	}
	if !found1011 {
		t.Fatalf("expected dminon's 10-11 smart stage applied, got %+v", stages)
	}
}

func TestAdversarialMissingChipCatalystNotTreatedAsComplete(t *testing.T) {
	service := newTestService(t)
	setupDualChipFixtures(t, service,
		[]any{
			map[string]any{"id": "30165", "count": 8},
			map[string]any{"id": "31114", "count": 8},
			map[string]any{"id": "3282", "count": 10}, // enough chip packs
			map[string]any{"id": "32001", "count": 2}, // SHORT 2 chip catalysts!
			map[string]any{"id": "4001", "count": 1000000},
		},
		[]any{
			map[string]any{"operatorId": "char_makoto", "currentElite": 1, "targetElite": 2, "priority": 1},
		},
		[]any{
			map[string]any{"stage": "1-7", "times": "1", "smart": true},
		},
		"current",
	)

	q, err := service.GetTrainingQueue()
	if err != nil {
		t.Fatal(err)
	}
	if q.Queue[0].IsComplete {
		t.Fatalf("missing chip catalysts must NOT report IsComplete=true")
	}

	plan, err := service.GenerateTrainingPlan("current", "Official")
	if err != nil {
		t.Fatal(err)
	}
	if len(plan.MaterialHierarchy) != 1 || plan.MaterialHierarchy[0].ID != "32001" || plan.MaterialHierarchy[0].StillNeeded != 2 {
		t.Fatalf("expected 2 missing chip catalysts in hierarchy, got %+v", plan.MaterialHierarchy)
	}
	if len(plan.Warnings) == 0 || !strings.Contains(plan.Warnings[0], "芯片助剂") {
		t.Fatalf("expected actionable chip catalyst warning, got %+v", plan.Warnings)
	}

	if err := service.UpdateSmartTrainingStages(); err != nil {
		t.Fatal(err)
	}
	qAfter, err := service.GetTrainingQueue()
	if err != nil {
		t.Fatal(err)
	}
	if len(qAfter.Queue) != 1 || qAfter.Queue[0].OperatorID != "char_makoto" {
		t.Fatalf("operator missing chip catalysts must NOT be deleted from queue, got %+v", qAfter.Queue)
	}
}

func TestAdversarialLastOperatorRemovedOnCompletion(t *testing.T) {
	service := newTestService(t)
	setupDualChipFixtures(t, service,
		[]any{
			map[string]any{"id": "30165", "count": 8},
			map[string]any{"id": "31114", "count": 8},
			map[string]any{"id": "3282", "count": 8},
			map[string]any{"id": "32001", "count": 4},
			map[string]any{"id": "4001", "count": 1000000},
		},
		[]any{
			map[string]any{"operatorId": "char_makoto", "currentElite": 1, "targetElite": 2, "priority": 1},
		},
		[]any{
			map[string]any{"stage": "PR-D-2", "times": "4", "smart": true},
			map[string]any{"stage": "HD-7", "times": ""},
		},
		"current",
	)

	if err := service.UpdateSmartTrainingStages(); err != nil {
		t.Fatal(err)
	}
	qAfter, err := service.GetTrainingQueue()
	if err != nil {
		t.Fatal(err)
	}
	if len(qAfter.Queue) != 0 {
		t.Fatalf("last completed operator must be removed from queue, got %+v", qAfter.Queue)
	}
	cfg := decodeJSON(t, filepath.Join(service.paths.DataDir, "user-configs", "automation-tasks.json"))
	fight := cfg["taskFlow"].([]any)[0].(map[string]any)
	params := fight["params"].(map[string]any)
	if _, exists := params["smartPlanMode"]; exists {
		t.Fatalf("smartPlanMode should be cleared when queue empties, got %+v", params)
	}
	stages := params["stages"].([]any)
	if len(stages) != 1 || stages[0].(map[string]any)["stage"] != "HD-7" {
		t.Fatalf("only non-smart stage HD-7 should remain, got %+v", stages)
	}
}

func TestAdversarialAlreadyElite2AutoPruned(t *testing.T) {
	service := newTestService(t)
	setupDualChipFixtures(t, service,
		[]any{
			map[string]any{"id": "3282", "count": 0},
			map[string]any{"id": "32001", "count": 0},
		},
		[]any{
			map[string]any{"operatorId": "char_makoto", "currentElite": 1, "targetElite": 2, "priority": 1},
			map[string]any{"operatorId": "char_dminon", "currentElite": 1, "targetElite": 2, "priority": 2},
		},
		[]any{
			map[string]any{"stage": "10-11", "times": "4", "smart": true},
		},
		"all",
	)
	// Simulate Skland syncing operbox where makoto was manually promoted to E2 in-game.
	writeJSON(t, filepath.Join(service.paths.DataDir, "operbox.json"), map[string]any{
		"data": []any{
			map[string]any{"id": "char_makoto", "name": "结城理", "rarity": 6, "profession": "特种", "elite": 2, "level": 90, "own": true},
			map[string]any{"id": "char_dminon", "name": "国度", "rarity": 6, "profession": "特种", "elite": 1, "level": 80, "own": true},
		},
	})

	if err := service.UpdateSmartTrainingStages(); err != nil {
		t.Fatal(err)
	}
	qAfter, err := service.GetTrainingQueue()
	if err != nil {
		t.Fatal(err)
	}
	if len(qAfter.Queue) != 1 || qAfter.Queue[0].OperatorID != "char_dminon" {
		t.Fatalf("already-E2 makoto must be pruned in all mode while keeping dminon, got %+v", qAfter.Queue)
	}
}

func TestAdversarialAllModeSharedDepotNoFalsePrune(t *testing.T) {
	service := NewWithOptions(Options{
		Paths:  config.Paths{DataDir: t.TempDir(), MaaDataDir: t.TempDir(), MaaCacheDir: t.TempDir()},
		Logger: testLogger(),
		Now:    func() time.Time { return time.Date(2026, 11, 10, 12, 0, 0, 0, time.UTC) },
	})
	// Both makoto and dminon need 4x Specialist Dual Chips (= 16 chip packs total).
	// Depot has 9 chip packs (enough for makoto alone, NOT both!).
	setupDualChipFixtures(t, service,
		[]any{
			map[string]any{"id": "30165", "count": 8},
			map[string]any{"id": "31114", "count": 8},
			map[string]any{"id": "31034", "count": 4},
			map[string]any{"id": "3282", "count": 9},
			map[string]any{"id": "32001", "count": 14},
			map[string]any{"id": "4001", "count": 1000000},
		},
		[]any{
			map[string]any{"operatorId": "char_makoto", "currentElite": 1, "targetElite": 2, "priority": 1},
			map[string]any{"operatorId": "char_dminon", "currentElite": 1, "targetElite": 2, "priority": 2},
		},
		[]any{
			map[string]any{"stage": "PR-D-2", "times": "10", "smart": true},
		},
		"all",
	)

	if err := service.UpdateSmartTrainingStages(); err != nil {
		t.Fatal(err)
	}
	qAfter, err := service.GetTrainingQueue()
	if err != nil {
		t.Fatal(err)
	}
	if len(qAfter.Queue) != 2 {
		t.Fatalf("all mode must NOT prune makoto while unspent shared chips are still needed by dminon, got %+v", qAfter.Queue)
	}
	cfg := decodeJSON(t, filepath.Join(service.paths.DataDir, "user-configs", "automation-tasks.json"))
	fight := cfg["taskFlow"].([]any)[0].(map[string]any)
	stages := fight["params"].(map[string]any)["stages"].([]any)
	// Deficit is 16 - 9 = 7 chip packs -> ceil(7 / 0.5) = 14 runs of PR-D-2.
	found := false
	for _, raw := range stages {
		st := raw.(map[string]any)
		if st["smart"] == true && st["stage"] == "PR-D-2" && fmt.Sprint(st["times"]) == "14" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected PR-D-2 with 14 runs for shared 7-chip deficit, got %+v", stages)
	}
}

func TestAdversarialCorruptAndCyclicRecipes(t *testing.T) {
	service := newTestService(t)
	dataDir := service.paths.DataDir
	resourceDir := fixtureResourceDir(t, service)

	writeJSON(t, filepath.Join(resourceDir, "item_index.json"), map[string]any{
		"mat_a": map[string]any{"name": "循环甲", "formula": map[string]any{"mat_b": 2}},
		"mat_b": map[string]any{"name": "循环乙", "formula": map[string]any{"mat_a": 2}},
		"mat_c": map[string]any{"name": "自循环", "formula": map[string]any{"mat_c": 1}},
		"mat_d": map[string]any{"name": "缺子材料", "formula": map[string]any{"missing_999": 3}},
		"mat_e": map[string]any{"name": "坏倍率", "formula": map[string]any{"mat_a": 0, "mat_b": -3}},
	})
	writeJSON(t, filepath.Join(dataDir, "operator-materials.json"), map[string]any{
		"operators": map[string]any{
			"char_corrupt": map[string]any{
				"id": "char_corrupt", "name": "异常干员", "rarity": 6, "profession": "近卫",
				"elite2": map[string]any{
					"materials": []any{
						map[string]any{"id": "mat_a", "name": "循环甲", "count": 1},
						map[string]any{"id": "mat_c", "name": "自循环", "count": 1},
						map[string]any{"id": "mat_d", "name": "缺子材料", "count": 1},
						map[string]any{"id": "mat_e", "name": "坏倍率", "count": 1},
					},
				},
			},
		},
	})
	writeJSON(t, filepath.Join(dataDir, "depot.json"), map[string]any{
		"items":     []any{map[string]any{"id": "4001", "count": 999999}},
		"timestamp": "2026-12-25T17:00:00.000Z",
	})
	writeJSON(t, filepath.Join(dataDir, "user-configs", "training-queue.json"), map[string]any{
		"queue": []any{
			map[string]any{"operatorId": "char_corrupt", "currentElite": 1, "targetElite": 2, "priority": 1},
		},
		"settings": map[string]any{"autoSwitch": true},
	})
	writeJSON(t, filepath.Join(dataDir, "user-configs", "automation-tasks.json"), map[string]any{
		"taskFlow": []any{
			map[string]any{"id": "fight-1", "commandId": "fight", "enabled": true, "params": map[string]any{"smartPlanMode": "current", "stages": []any{}}},
		},
	})

	q, err := service.GetTrainingQueue()
	if err != nil {
		t.Fatal(err)
	}
	if len(q.Queue) != 1 || q.Queue[0].IsComplete {
		t.Fatalf("corrupt/cyclic recipes must never mark operator complete, got %+v", q.Queue)
	}
	if _, err := service.GenerateTrainingPlan("current", "Official"); err != nil {
		t.Fatal(err)
	}
	if err := service.UpdateSmartTrainingStages(); err != nil {
		t.Fatal(err)
	}
	qAfter, err := service.GetTrainingQueue()
	if err != nil {
		t.Fatal(err)
	}
	if len(qAfter.Queue) != 1 {
		t.Fatalf("corrupt/cyclic recipe operator must never be falsely pruned, got %+v", qAfter.Queue)
	}
}

func TestAdversarialConcurrentQueueAndStageUpdates(t *testing.T) {
	service := newTestService(t)
	writeTrainingFixtures(t, service)
	plan, err := service.GenerateTrainingPlan("current", "Official")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.ApplyPlanToTasks(plan, map[string]any{}); err != nil {
		t.Fatal(err)
	}

	var wg sync.WaitGroup
	errs := make(chan error, 40)
	for i := range 8 {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			for j := range 5 {
				switch (worker + j) % 4 {
				case 0:
					if _, err := service.GetTrainingQueue(); err != nil {
						errs <- err
					}
				case 1:
					if _, err := service.GenerateTrainingPlan("current", "Official"); err != nil {
						errs <- err
					}
				case 2:
					if err := service.RecordSmartStageProgress("1-7", 1); err != nil {
						errs <- err
					}
				case 3:
					if err := service.UpdateSmartTrainingStages(); err != nil {
						errs <- err
					}
				}
			}
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("concurrent training operation failed: %v", err)
	}
}
