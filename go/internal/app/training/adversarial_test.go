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

func TestSynthesisTreeCraftableAnnotationAndMasteryFarmingMerge(t *testing.T) {
	service := NewWithOptions(Options{
		Paths:  config.Paths{DataDir: t.TempDir(), MaaDataDir: t.TempDir(), MaaCacheDir: t.TempDir()},
		Logger: testLogger(),
		Now:    func() time.Time { return time.Date(2026, 11, 10, 12, 0, 0, 0, time.UTC) }, // Tuesday: PR-D open
	})
	setupDualChipFixtures(t, service,
		[]any{
			map[string]any{"id": "30165", "count": 8},
			map[string]any{"id": "31114", "count": 8},
			map[string]any{"id": "3282", "count": 9},   // enough for makoto's 4 dual chips
			map[string]any{"id": "32001", "count": 14}, // enough catalysts
			map[string]any{"id": "31034", "count": 0},  // missing for dminon
			map[string]any{"id": "4001", "count": 1000000},
		},
		[]any{
			map[string]any{"operatorId": "char_makoto", "currentElite": 1, "targetElite": 2, "priority": 1},
			map[string]any{"operatorId": "char_dminon", "currentElite": 1, "targetElite": 2, "priority": 2},
		},
		[]any{
			map[string]any{"stage": "Annihilation", "times": "", "pinned": true},
			map[string]any{"stage": "1-7", "times": "5", "smart": true, "trainingOperators": []any{"已有养成"}},
			map[string]any{"stage": "HD-7", "times": ""},
		},
		"all",
	)

	// 1. GetTrainingQueue annotates Craftable=true on makoto's 3283 and reports ActivePlanMode="all" & SmartStagesSynced=true.
	q, err := service.GetTrainingQueue()
	if err != nil {
		t.Fatal(err)
	}
	if q.ActivePlanMode != "all" || !q.SmartStagesSynced || q.SmartStageCount != 1 {
		t.Fatalf("expected activePlanMode=all smartStagesSynced=true smartStageCount=1, got %+v", q)
	}
	foundCraftable := false
	for _, m := range q.Queue[0].Materials {
		if m.ID == "3283" && m.Craftable && m.StillNeeded == 4 {
			foundCraftable = true
		}
	}
	if !foundCraftable || !q.Queue[0].IsComplete {
		t.Fatalf("expected makoto 3283 annotated Craftable=true and IsComplete=true, got %+v", q.Queue[0])
	}

	// 2. GenerateTrainingPlan("all") populates real recursive SynthesisTree (3283 -> [32001, 3282]).
	plan, err := service.GenerateTrainingPlan("all", "Official")
	if err != nil {
		t.Fatal(err)
	}
	foundTree := false
	for _, node := range plan.SynthesisTree {
		if node.ID == "3283" && len(node.Children) == 2 {
			foundTree = true
		}
	}
	if !foundTree {
		t.Fatalf("expected recursive synthesisTree for 3283 with 2 children, got %+v", plan.SynthesisTree)
	}

	// 3. P2 Mastery material farming bridge + merge=true preserves existing elite smart stage 1-7 and appends 10-11.
	mPlan, err := service.GenerateMaterialFarmingPlan([]MaterialRequirement{
		{ID: "31034", Name: "晶体电路", Count: 3},
	}, "玛恩纳 专精", "Official")
	if err != nil {
		t.Fatal(err)
	}
	if len(mPlan.Stages) != 1 || mPlan.Stages[0].Stage != "10-11" {
		t.Fatalf("expected 10-11 mastery farming stage, got %+v", mPlan.Stages)
	}
	if _, err := service.ApplyPlanToTasksWithOptions(mPlan, map[string]any{}, true); err != nil {
		t.Fatal(err)
	}
	cfg := decodeJSON(t, filepath.Join(service.paths.DataDir, "user-configs", "automation-tasks.json"))
	fight := cfg["taskFlow"].([]any)[0].(map[string]any)
	params := fight["params"].(map[string]any)
	if params["smartPlanMode"] != "all" {
		t.Fatalf("merge apply must preserve existing smartPlanMode=all, got %v", params["smartPlanMode"])
	}
	stages := params["stages"].([]any)
	has17, has1011, hasPinned, hasNormal := false, false, false, false
	for _, raw := range stages {
		st := raw.(map[string]any)
		switch st["stage"] {
		case "1-7":
			has17 = st["smart"] == true
		case "10-11":
			has1011 = st["smart"] == true
		case "Annihilation":
			hasPinned = st["pinned"] == true
		case "HD-7":
			hasNormal = st["smart"] == nil
		}
	}
	if !has17 || !has1011 || !hasPinned || !hasNormal {
		t.Fatalf("merge must preserve pinned/existing-smart/normal while adding 10-11, got %+v", stages)
	}
}

func TestAdversarialStagesJSONDerivationNonFarmableAndSkillBooks(t *testing.T) {
	// Monday 2026-11-09: CA-5 (Skill Books) is CLOSED (open Sun/Tue/Thu/Sat).
	currentNow := time.Date(2026, 11, 9, 12, 0, 0, 0, time.UTC)
	service := NewWithOptions(Options{
		Paths:  config.Paths{DataDir: t.TempDir(), MaaDataDir: t.TempDir(), MaaCacheDir: t.TempDir()},
		Logger: testLogger(),
		Now:    func() time.Time { return currentNow },
	})
	resourceDir := fixtureResourceDir(t, service)

	// Mirrors real MaaResource item_index.json: ZERO explicit bestStage / bestStages entries!
	writeJSON(t, filepath.Join(resourceDir, "item_index.json"), map[string]any{
		"3301":           map[string]any{"name": "技巧概要·卷1"},
		"3302":           map[string]any{"name": "技巧概要·卷2", "formula": map[string]any{"3301": 3}},
		"3303":           map[string]any{"name": "技巧概要·卷3", "formula": map[string]any{"3302": 3}},
		"30011":          map[string]any{"name": "源岩"},
		"30012":          map[string]any{"name": "固源岩", "formula": map[string]any{"30011": 3}},
		"30013":          map[string]any{"name": "固源岩组", "formula": map[string]any{"30012": 5}},
		"30073":          map[string]any{"name": "扭转醇"},
		"30074":          map[string]any{"name": "白马醇", "formula": map[string]any{"30073": 1, "30013": 1}},
		"mat_event_only": map[string]any{"name": "限时活动专属材料"},
		"mat_shop_only":  map[string]any{"name": "商店兑换材料"},
	})
	writeJSON(t, filepath.Join(resourceDir, "stages.json"), []any{
		map[string]any{
			"stageId": "main_01-07", "code": "1-7", "apCost": 6,
			"dropInfos": []any{map[string]any{"itemId": "30012", "dropType": "NORMAL_DROP"}},
		},
		map[string]any{
			"stageId": "main_14-05", "code": "14-6", "apCost": 21,
			"dropInfos": []any{map[string]any{"itemId": "30073", "dropType": "NORMAL_DROP"}},
		},
		map[string]any{
			"stageId": "main_14-18", "code": "14-20", "apCost": 24,
			"dropInfos": []any{map[string]any{"itemId": "30073", "dropType": "NORMAL_DROP"}},
		},
		map[string]any{
			"stageId": "tough_14-05", "code": "14-6磨难", "apCost": 21,
			"dropInfos": []any{map[string]any{"itemId": "30073", "dropType": "NORMAL_DROP"}},
		},
		map[string]any{
			"stageId": "randomMaterial_12", "code": "罗德岛物资补给IX", "apCost": 99,
			"dropInfos": []any{map[string]any{"itemId": "mat_shop_only", "dropType": "NORMAL_DROP"}},
		},
		map[string]any{
			"stageId": "randomMaterial_3", "code": "32h战略配给", "apCost": 99,
			"dropInfos": []any{map[string]any{"itemId": "mat_shop_only", "dropType": "NORMAL_DROP"}},
		},
		map[string]any{
			"stageId": "act99side_08", "code": "EX-99", "apCost": 21,
			"dropInfos": []any{map[string]any{"itemId": "mat_event_only", "dropType": "NORMAL_DROP"}},
		},
		map[string]any{
			"stageId": "wk_fly_5", "code": "CA-5", "apCost": 30,
			"dropInfos": []any{map[string]any{"itemId": "3303", "dropType": "NORMAL_DROP"}},
		},
	})
	writeJSON(t, filepath.Join(service.paths.DataDir, "depot.json"), map[string]any{
		"items":     []any{},
		"timestamp": "2026-11-09T12:00:00Z",
	})

	plan, err := service.GenerateMaterialFarmingPlan([]MaterialRequirement{
		{ID: "3303", Name: "技巧概要·卷3", Count: 6},
		{ID: "30074", Name: "白马醇", Count: 2},
		{ID: "mat_event_only", Name: "限时活动专属材料", Count: 3},
		{ID: "mat_shop_only", Name: "商店兑换材料", Count: 1},
	}, "测试专精", "Official")
	if err != nil {
		t.Fatal(err)
	}

	stageByCode := map[string]TrainingStage{}
	for _, st := range plan.Stages {
		stageByCode[st.Stage] = st
	}
	// 1. 3303 must stop at CA-5 (not expand to 3301) and be flagged closed on Monday.
	if _, ok := stageByCode["CA-5"]; !ok {
		t.Fatalf("expected CA-5 for 3303 skill books, got stages: %+v", plan.Stages)
	}
	if plan.ClosedStages == nil || len(*plan.ClosedStages) != 1 || (*plan.ClosedStages)[0].Stage != "CA-5" {
		t.Fatalf("expected CA-5 in ClosedStages on Monday, got %+v", plan.ClosedStages)
	}
	// 2. 30074 -> 30073 (prefers 21 AP permanent 14-6 over 24 AP 14-20 and tough_) + 30013 -> 30012 (1-7).
	if _, ok := stageByCode["14-6"]; !ok {
		t.Fatalf("expected permanent 21-AP stage 14-6 for 30073, got stages: %+v", plan.Stages)
	}
	if _, ok := stageByCode["1-7"]; !ok {
		t.Fatalf("expected 1-7 for 30013->30012, got stages: %+v", plan.Stages)
	}
	// 3. Closed event stage EX-99 and supply boxes must NEVER appear in stages.
	for _, forbidden := range []string{"EX-99", "罗德岛物资补给IX", "32h战略配给", "14-6磨难"} {
		if _, ok := stageByCode[forbidden]; ok {
			t.Fatalf("forbidden stage %q leaked into farming stages: %+v", forbidden, plan.Stages)
		}
	}
	// 4. Activity-only and shop-only materials must emit explicit warnings.
	joinedWarnings := strings.Join(plan.Warnings, "\n")
	if !strings.Contains(joinedWarnings, "限时活动专属材料") || !strings.Contains(joinedWarnings, "仅在限时活动关掉落") {
		t.Fatalf("expected activity-only warning, got warnings: %+v", plan.Warnings)
	}
	if !strings.Contains(joinedWarnings, "商店兑换材料") || !strings.Contains(joinedWarnings, "不可通过常规关卡刷取") {
		t.Fatalf("expected non-farmable warning, got warnings: %+v", plan.Warnings)
	}
}

func TestAdversarialActiveSideStoryPriorityAndExpiry(t *testing.T) {
	// Inside SSReopen window (2026/12/16 04:00 ~ 2026/12/26 03:59:59 UTC+8), after expired DS window.
	currentNow := time.Date(2026, 12, 25, 16, 0, 0, 0, time.UTC) // 2026-12-26 00:00+08:00
	service := NewWithOptions(Options{
		Paths:  config.Paths{DataDir: t.TempDir(), MaaDataDir: t.TempDir(), MaaCacheDir: t.TempDir()},
		Logger: testLogger(),
		Now:    func() time.Time { return currentNow },
	})
	resourceDir := fixtureResourceDir(t, service)

	writeJSON(t, filepath.Join(resourceDir, "item_index.json"), map[string]any{
		"31023": map[string]any{"name": "炽合金"},
		"31093": map[string]any{"name": "类凝结核"},
	})
	writeJSON(t, filepath.Join(resourceDir, "stages.json"), []any{
		map[string]any{
			"stageId": "main_16-13", "code": "16-14", "apCost": 21,
			"dropInfos": []any{map[string]any{"itemId": "31023", "dropType": "NORMAL_DROP"}},
		},
		map[string]any{
			"stageId": "main_17-03", "code": "17-4", "apCost": 21,
			"dropInfos": []any{map[string]any{"itemId": "31093", "dropType": "NORMAL_DROP"}},
		},
	})
	writeJSON(t, filepath.Join(service.paths.MaaCacheDir, "StageActivityV2.json"), map[string]any{
		"Official": map[string]any{
			"sideStoryStage": map[string]any{
				"SSReopen": map[string]any{
					"Activity": map[string]any{
						"Tip":           "SideStory「未许之地」复刻",
						"StageName":     "未许之地",
						"UtcStartTime":  "2026/12/16 04:00:00",
						"UtcExpireTime": "2026/12/26 03:59:59",
						"TimeZone":      8,
					},
					"Stages": []any{
						map[string]any{"Display": "SSReopen-UR", "Value": "SSReopen-UR", "Drop": "代理1~8关"},
						map[string]any{"Display": "UR-7", "Value": "UR-7", "Drop": "31023"},
					},
				},
				"DS": map[string]any{
					"Activity": map[string]any{
						"Tip":           "SideStory ｢星星不愿入睡｣",
						"StageName":     "星星不愿入睡",
						"UtcStartTime":  "2026/12/02 12:00:00",
						"UtcExpireTime": "2026/12/16 03:59:59",
						"TimeZone":      8,
					},
					"Stages": []any{
						map[string]any{"Display": "DS-8", "Value": "DS-8", "Drop": "31093"},
					},
				},
			},
		},
	})
	writeJSON(t, filepath.Join(service.paths.DataDir, "depot.json"), map[string]any{
		"items":     []any{},
		"timestamp": "2026-12-25T16:00:00Z",
	})

	// 1. Active event UR-7 wins for 31023 (with IsActivity=true, ActivityName="未许之地"),
	//    while expired DS-8 is ignored and 31093 falls back to permanent 17-4.
	planActive, err := service.GenerateMaterialFarmingPlan([]MaterialRequirement{
		{ID: "31023", Name: "炽合金", Count: 4},
		{ID: "31093", Name: "类凝结核", Count: 4},
	}, "活动测试", "Official")
	if err != nil {
		t.Fatal(err)
	}
	byCode := map[string]TrainingStage{}
	for _, st := range planActive.Stages {
		byCode[st.Stage] = st
	}
	if ur7, ok := byCode["UR-7"]; !ok || !ur7.IsActivity || ur7.ActivityName != "未许之地" {
		t.Fatalf("expected active SideStory UR-7 with IsActivity=true ActivityName=未许之地, got %+v", planActive.Stages)
	}
	if s174, ok := byCode["17-4"]; !ok || s174.IsActivity {
		t.Fatalf("expected expired DS-8 ignored and 31093 falling back to permanent 17-4, got %+v", planActive.Stages)
	}
	if _, leaked := byCode["DS-8"]; leaked {
		t.Fatalf("expired event stage DS-8 must never be recommended: %+v", planActive.Stages)
	}

	// 2. Once current time passes SSReopen expiry (2026-12-26 04:05+08:00),
	//    31023 automatically falls back to permanent 16-14!
	currentNow = time.Date(2026, 12, 25, 20, 5, 0, 0, time.UTC)
	planAfter, err := service.GenerateMaterialFarmingPlan([]MaterialRequirement{
		{ID: "31023", Name: "炽合金", Count: 4},
	}, "活动结束后测试", "Official")
	if err != nil {
		t.Fatal(err)
	}
	if len(planAfter.Stages) != 1 || planAfter.Stages[0].Stage != "16-14" || planAfter.Stages[0].IsActivity {
		t.Fatalf("after event expiry, expected permanent 16-14 with IsActivity=false, got %+v", planAfter.Stages)
	}
}

func TestAdversarialMasterySmartStagesIsolatedFromEliteStages(t *testing.T) {
	service := NewWithOptions(Options{
		Paths:  config.Paths{DataDir: t.TempDir(), MaaDataDir: t.TempDir(), MaaCacheDir: t.TempDir()},
		Logger: testLogger(),
		Now:    func() time.Time { return time.Date(2026, 11, 10, 12, 0, 0, 0, time.UTC) }, // Tuesday
	})
	setupDualChipFixtures(t, service,
		[]any{
			map[string]any{"id": "30165", "count": 8},
			map[string]any{"id": "31114", "count": 8},
			map[string]any{"id": "3282", "count": 8},
			map[string]any{"id": "32001", "count": 4},
			map[string]any{"id": "31034", "count": 0},
			map[string]any{"id": "4001", "count": 1000000},
		},
		[]any{
			map[string]any{"operatorId": "char_makoto", "currentElite": 1, "targetElite": 2, "priority": 1},
		},
		[]any{
			map[string]any{"stage": "Annihilation", "times": "", "pinned": true},
			map[string]any{"stage": "1-7", "times": "4", "smart": true, "trainingOperators": []any{"精二干员"}},
			map[string]any{"stage": "HD-7", "times": ""},
		},
		"current",
	)

	// 1. SyncMasterySmartStages adds smartSource="mastery" without touching pinned/elite/normal/smartPlanMode.
	res, err := service.SyncMasterySmartStages(
		[]MaterialRequirement{{ID: "31034", Name: "晶体电路", Count: 3}},
		[]string{"玛恩纳·未照耀的荣光"},
		"Official",
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.OpenStages) != 1 || res.OpenStages[0].Stage != "10-11" || res.Ready {
		t.Fatalf("expected 10-11 mastery stage synced, got %+v", res)
	}

	// 2. Elite UpdateSmartTrainingStages completes & clears Elite queue (makoto is 100% craftable),
	//    but MUST PRESERVE mastery's smartSource="mastery" stage 10-11!
	if err := service.UpdateSmartTrainingStages(); err != nil {
		t.Fatal(err)
	}
	cfg := decodeJSON(t, filepath.Join(service.paths.DataDir, "user-configs", "automation-tasks.json"))
	stages := cfg["taskFlow"].([]any)[0].(map[string]any)["params"].(map[string]any)["stages"].([]any)
	hasPinned, hasElite17, hasMastery1011, hasNormal := false, false, false, false
	for _, raw := range stages {
		st := raw.(map[string]any)
		switch st["stage"] {
		case "Annihilation":
			hasPinned = st["pinned"] == true
		case "1-7":
			hasElite17 = st["smart"] == true
		case "10-11":
			hasMastery1011 = st["smart"] == true && st["smartSource"] == "mastery"
		case "HD-7":
			hasNormal = st["smart"] == nil
		}
	}
	if !hasPinned || hasElite17 || !hasMastery1011 || !hasNormal {
		t.Fatalf("elite clear must remove elite 1-7 while preserving pinned/mastery 10-11/normal, got %+v", stages)
	}

	// 3. Clearing mastery materials removes ONLY smartSource="mastery", preserving pinned and normal.
	cleared, err := service.SyncMasterySmartStages(nil, nil, "Official")
	if err != nil {
		t.Fatal(err)
	}
	if len(cleared.OpenStages) != 0 || !cleared.Ready {
		t.Fatalf("expected empty ready result when mastery needs cleared, got %+v", cleared)
	}
	cfgAfter := decodeJSON(t, filepath.Join(service.paths.DataDir, "user-configs", "automation-tasks.json"))
	stagesAfter := cfgAfter["taskFlow"].([]any)[0].(map[string]any)["params"].(map[string]any)["stages"].([]any)
	if len(stagesAfter) != 2 {
		t.Fatalf("expected only Annihilation and HD-7 left after mastery clear, got %+v", stagesAfter)
	}
}
