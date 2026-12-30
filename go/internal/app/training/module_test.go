package training

import (
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

func setupModuleFixture(t *testing.T) (*Service, config.Paths) {
	t.Helper()
	dir := t.TempDir()
	paths := config.Paths{DataDir: dir}
	now := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC) // Wednesday
	svc := NewWithOptions(Options{Paths: paths, Now: func() time.Time { return now }})

	mustWriteJSON(t, filepath.Join(dir, "operator-modules.json"), map[string]any{
		"operators": map[string]any{
			"char_svrash": map[string]any{
				"id":           "char_svrash",
				"name":         "银灰",
				"rarity":       6,
				"profession":   "近卫",
				"professionId": "WARRIOR",
				"modules": []any{
					map[string]any{
						"id":                "uniequip_002_svrash",
						"name":              "雪境",
						"typeIcon":          "lor-x",
						"typeName2":         "X",
						"typeLabel":         "X",
						"order":             1,
						"unlockEvolvePhase": 2,
						"unlockLevel":       60,
						"unlockFavor":       100,
						"hasUnlockMission":  true,
						"missions": []any{
							map[string]any{"id": "m1", "desc": "3星通关 BI-7", "jumpStageId": "act14side_07", "jumpStageCode": "BI-7"},
						},
						"levels": []any{
							map[string]any{"level": 1, "lmd": 80000, "materials": []any{
								map[string]any{"id": "mod_unlock_token", "name": "模组数据块", "count": 4},
								map[string]any{"id": "30013", "name": "固源岩组", "count": 4},
							}},
							map[string]any{"level": 2, "lmd": 100000, "materials": []any{
								map[string]any{"id": "mod_unlock_token", "name": "模组数据块", "count": 4},
								map[string]any{"id": "mod_update_token_1", "name": "数据增补条", "count": 60},
								map[string]any{"id": "30013", "name": "固源岩组", "count": 2},
							}},
							map[string]any{"level": 3, "lmd": 120000, "materials": []any{
								map[string]any{"id": "mod_unlock_token", "name": "模组数据块", "count": 4},
								map[string]any{"id": "mod_update_token_2", "name": "数据增补仪", "count": 20},
							}},
						},
					},
					map[string]any{
						"id":                "uniequip_003_svrash",
						"name":              "喀兰圣律",
						"typeIcon":          "lor-y",
						"typeName2":         "Y",
						"typeLabel":         "Y",
						"order":             2,
						"unlockEvolvePhase": 2,
						"unlockLevel":       60,
						"unlockFavor":       100,
						"hasUnlockMission":  true,
						"missions": []any{
							map[string]any{"id": "m2", "desc": "完成5次战斗"},
						},
						"levels": []any{
							map[string]any{"level": 1, "lmd": 80000, "materials": []any{
								map[string]any{"id": "mod_unlock_token", "name": "模组数据块", "count": 4},
							}},
						},
					},
				},
			},
			"char_sbell2": map[string]any{
				"id":           "char_sbell2",
				"name":         "圣聆初雪",
				"rarity":       6,
				"profession":   "辅助",
				"professionId": "SUPPORT",
				"modules": []any{
					map[string]any{
						"id":                "uniequip_002_sbell2",
						"name":              "千分之一的心",
						"typeIcon":          "plx-y",
						"typeName2":         "Y",
						"typeLabel":         "Y",
						"order":             1,
						"unlockEvolvePhase": 2,
						"unlockLevel":       60,
						"unlockFavor":       100,
						"levels": []any{
							map[string]any{"level": 1, "lmd": 80000, "materials": []any{}},
							map[string]any{"level": 2, "lmd": 100000, "materials": []any{}},
							map[string]any{"level": 3, "lmd": 120000, "materials": []any{}},
						},
					},
				},
			},
			"char_makoto": map[string]any{
				"id":           "char_makoto",
				"name":         "结城理",
				"rarity":       6,
				"profession":   "近卫",
				"professionId": "WARRIOR",
				"modules": []any{
					map[string]any{
						"id":                "uniequip_002_makoto",
						"name":              "彼此的声音",
						"typeIcon":          "pum-y",
						"typeName2":         "Y",
						"typeLabel":         "Y",
						"order":             1,
						"unlockEvolvePhase": 2,
						"unlockLevel":       60,
						"unlockFavor":       100,
						"levels":            []any{map[string]any{"level": 1, "lmd": 80000, "materials": []any{}}},
					},
				},
			},
			"char_unowned": map[string]any{
				"id":           "char_unowned",
				"name":         "未拥有干员",
				"rarity":       6,
				"profession":   "术师",
				"professionId": "CASTER",
				"modules": []any{
					map[string]any{
						"id": "uniequip_002_unowned", "name": "测试模组", "typeLabel": "X", "order": 1,
						"levels": []any{map[string]any{"level": 1, "lmd": 80000, "materials": []any{}}},
					},
				},
			},
		},
	})

	mustWriteJSON(t, paths.OperBoxPath(), map[string]any{
		"timestamp": "2026-12-30T10:00:00.000Z",
		"data": []any{
			map[string]any{
				"id": "char_svrash", "name": "银灰", "own": true, "rarity": 6, "elite": 2, "level": 90, "favor": 200,
				"defaultEquipId": "uniequip_003_svrash",
				"equips": []any{
					map[string]any{"id": "uniequip_002_svrash", "name": "雪境", "typeIcon": "lor-x", "level": 0, "locked": true},
					map[string]any{"id": "uniequip_003_svrash", "name": "喀兰圣律", "typeIcon": "lor-y", "level": 1, "locked": false},
				},
			},
			map[string]any{
				"id": "char_sbell2", "name": "圣聆初雪", "own": true, "rarity": 6, "elite": 2, "level": 90, "favor": 200,
				"defaultEquipId": "uniequip_002_sbell2",
				"equips": []any{
					map[string]any{"id": "uniequip_002_sbell2", "name": "千分之一的心", "typeIcon": "plx-y", "level": 3, "locked": false},
				},
			},
			map[string]any{
				"id": "char_makoto", "name": "结城理", "own": true, "rarity": 6, "elite": 1, "level": 80, "favor": 34,
				"equips": []any{
					map[string]any{"id": "uniequip_002_makoto", "name": "彼此的声音", "typeIcon": "pum-y", "level": 1, "locked": true},
				},
			},
		},
		"allOpers": []any{
			map[string]any{"id": "char_svrash", "name": "银灰", "rarity": 6, "own": true},
			map[string]any{"id": "char_sbell2", "name": "圣聆初雪", "rarity": 6, "own": true},
			map[string]any{"id": "char_makoto", "name": "结城理", "rarity": 6, "own": true},
			map[string]any{"id": "char_unowned", "name": "未拥有干员", "rarity": 6, "own": false},
		},
	})

	mustWriteJSON(t, paths.DepotPath(), map[string]any{
		"timestamp": "2026-12-30T10:00:00.000Z",
		"items": []any{
			map[string]any{"id": "4001", "count": 500000},
			map[string]any{"id": "mod_unlock_token", "count": 2},
			map[string]any{"id": "30012", "count": 5},
			map[string]any{"id": "30013", "count": 1},
		},
	})

	mustWriteJSON(t, filepath.Join(paths.MaaResourceDir(), "item_index.json"), map[string]any{
		"30012": map[string]any{
			"name":       "固源岩",
			"bestStages": []any{map[string]any{"stage": "1-7", "efficiency": 1}},
		},
		"30013": map[string]any{
			"name":    "固源岩组",
			"formula": map[string]any{"30012": 5},
		},
	})

	mustWriteJSON(t, paths.UserConfigPath(automationTaskFile), map[string]any{
		"taskFlow": []any{
			map[string]any{
				"id":        "fight-1",
				"commandId": "fight",
				"enabled":   true,
				"params": map[string]any{
					"stages": []any{
						map[string]any{"stage": "CE-6", "times": "2", "pinned": true},
						map[string]any{"stage": "PR-A-2", "times": "5", "smart": true, "trainingOperators": []any{"精二目标"}},
						map[string]any{"stage": "CA-5", "times": "3", "smart": true, "smartSource": "mastery", "trainingOperators": []any{"专精目标"}},
						map[string]any{"stage": "1-7", "times": "1"},
					},
				},
			},
		},
	})

	return svc, paths
}

func mustWriteJSON(t *testing.T, path string, value any) {
	t.Helper()
	if err := jsonstore.Write(path, value, true); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func TestModuleCatalogMergesSklandAndMissions(t *testing.T) {
	svc, _ := setupModuleFixture(t)

	res, err := svc.GetModuleOperators(ModuleOperatorFilters{Status: "all"})
	if err != nil {
		t.Fatal(err)
	}
	if !res.HasModuleData || !res.HasSklandEquips || res.MissionProgressSupported {
		t.Fatalf("unexpected catalog metadata: %+v", res)
	}
	if res.Counts.All != 4 || res.Counts.Owned != 3 || res.Counts.Upgradable != 2 {
		t.Fatalf("counts = %+v", res.Counts)
	}
	sv := res.Operators[0]
	if sv.ID != "char_svrash" || sv.UnlockedCount != 1 || sv.TotalModules != 2 {
		t.Fatalf("sv = %+v", sv)
	}
	if !sv.Modules[0].Locked || sv.Modules[0].Missions[0].Status != "pending" {
		t.Fatalf("X module should be locked with pending mission: %+v", sv.Modules[0])
	}
	if sv.Modules[1].Locked || !sv.Modules[1].Equipped || sv.Modules[1].Missions[0].Status != "completed" {
		t.Fatalf("Y module should be unlocked/equipped with completed mission: %+v", sv.Modules[1])
	}

	// Default "upgradable" (已精二) includes both upgradable E2 (银灰) and Lv.3 maxed E2 (圣聆初雪),
	// while excluding non-E2 owned operator (结城理, elite=1).
	upRes, err := svc.GetModuleOperators(ModuleOperatorFilters{Status: "upgradable"})
	if err != nil {
		t.Fatal(err)
	}
	if len(upRes.Operators) != 2 || upRes.Operators[0].ID != "char_svrash" || upRes.Operators[1].ID != "char_sbell2" {
		t.Fatalf("expected E2 operators (upgradable first, maxed second), got %+v", upRes.Operators)
	}
	if upRes.Operators[1].DisabledReason == nil || *upRes.Operators[1].DisabledReason != "already_maxed" {
		t.Fatalf("expected char_sbell2 marked already_maxed, got %+v", upRes.Operators[1])
	}
	maxedRes, err := svc.GetModuleOperators(ModuleOperatorFilters{Status: "upgradable", ModuleState: "maxed"})
	if err != nil {
		t.Fatal(err)
	}
	if len(maxedRes.Operators) != 1 || maxedRes.Operators[0].ID != "char_sbell2" {
		t.Fatalf("expected maxed filter to return char_sbell2, got %+v", maxedRes.Operators)
	}
	var makoto *ModuleOperator
	for i := range res.Operators {
		if res.Operators[i].ID == "char_makoto" {
			makoto = &res.Operators[i]
			break
		}
	}
	if makoto == nil || makoto.CanTrain || makoto.DisabledReason == nil || *makoto.DisabledReason != "not_elite2" {
		t.Fatalf("expected char_makoto disabled with not_elite2, got %+v", makoto)
	}
	if _, err := svc.AddToModuleQueue(AddModuleQueueRequest{
		OperatorID:  "char_makoto",
		ModuleID:    "uniequip_002_makoto",
		TargetLevel: 3,
	}); err == nil || !strings.Contains(err.Error(), "尚未精二") {
		t.Fatalf("expected AddToModuleQueue to reject non-E2 operator, got %v", err)
	}
}

func TestModuleQueueAutoSyncsAndIsolatesSmartStages(t *testing.T) {
	svc, paths := setupModuleFixture(t)

	added, err := svc.AddToModuleQueue(AddModuleQueueRequest{
		OperatorID:  "char_svrash",
		ModuleID:    "uniequip_002_svrash",
		TargetLevel: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(added.Queue) != 1 || !added.SmartStagesSynced || added.SmartStageCount != 1 {
		t.Fatalf("added = %+v", added)
	}
	if added.Plan == nil || len(added.Plan.Stages) == 0 {
		t.Fatalf("expected auto-computed plan with stages, got %+v", added.Plan)
	}
	joinedWarnings := strings.Join(added.Plan.Warnings, ";")
	if !strings.Contains(joinedWarnings, "模组数据块") || !strings.Contains(joinedWarnings, "数据增补条") {
		t.Fatalf("expected module token warnings, got %v", added.Plan.Warnings)
	}

	// Verify automation-tasks.json has pinned + elite + mastery + module + normal stages intact.
	rawCfg, err := jsonstore.Read(paths.UserConfigPath(automationTaskFile), map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	task := jsval.Record(jsval.Array(jsval.Record(rawCfg)["taskFlow"])[0])
	stages := jsval.Array(jsval.Record(task["params"])["stages"])
	var hasPinned, hasElite, hasMastery, hasModule, hasNormal bool
	for _, stRaw := range stages {
		st := jsval.Record(stRaw)
		switch {
		case jsval.Truthy(st["pinned"]):
			hasPinned = true
		case isModuleSmartStage(st):
			hasModule = true
		case isMasterySmartStage(st):
			hasMastery = true
		case isEliteSmartStage(st):
			hasElite = true
		default:
			hasNormal = true
		}
	}
	if !hasPinned || !hasElite || !hasMastery || !hasModule || !hasNormal {
		t.Fatalf("smart stage isolation broken: pinned=%v elite=%v mastery=%v module=%v normal=%v stages=%+v", hasPinned, hasElite, hasMastery, hasModule, hasNormal, stages)
	}

	// Removing target clears module smart stages while preserving elite/mastery/pinned/normal.
	afterRemove, err := svc.RemoveFromModuleQueue(added.Queue[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(afterRemove.Queue) != 0 || afterRemove.SmartStagesSynced || afterRemove.SmartStageCount != 0 {
		t.Fatalf("expected module smart stages cleared, got %+v", afterRemove)
	}
	rawCfg2, _ := jsonstore.Read(paths.UserConfigPath(automationTaskFile), map[string]any{})
	stages2 := jsval.Array(jsval.Record(jsval.Record(jsval.Array(jsval.Record(rawCfg2)["taskFlow"])[0])["params"])["stages"])
	if len(stages2) != 4 {
		t.Fatalf("expected 4 remaining non-module stages, got %d: %+v", len(stages2), stages2)
	}
}

func TestRefreshModuleSmartStagesAutoPrunesCompletedTarget(t *testing.T) {
	svc, paths := setupModuleFixture(t)
	if _, err := svc.AddToModuleQueue(AddModuleQueueRequest{
		OperatorID:  "char_svrash",
		ModuleID:    "uniequip_002_svrash",
		TargetLevel: 2,
	}); err != nil {
		t.Fatal(err)
	}

	// Simulate Skland refresh showing uniequip_002_svrash reached Lv.2.
	mustWriteJSON(t, paths.OperBoxPath(), map[string]any{
		"timestamp": "2026-12-30T11:00:00.000Z",
		"data": []any{
			map[string]any{
				"id": "char_svrash", "name": "银灰", "own": true, "rarity": 6, "elite": 2, "level": 90,
				"equips": []any{
					map[string]any{"id": "uniequip_002_svrash", "name": "雪境", "typeIcon": "lor-x", "level": 2, "locked": false},
				},
			},
		},
	})

	if err := svc.RefreshModuleSmartStages(); err != nil {
		t.Fatal(err)
	}
	q, err := svc.GetModuleQueue()
	if err != nil {
		t.Fatal(err)
	}
	if len(q.Queue) != 0 || q.SmartStageCount != 0 {
		t.Fatalf("expected completed module auto-pruned, got %+v", q)
	}
}

func TestModuleQueueProgressCountsCraftableMaterialsAsComplete(t *testing.T) {
	svc, paths := setupModuleFixture(t)
	// Give enough mod_unlock_token (4) and enough sub-material 30012 (20 -> crafts 4x 30013) while direct 30013 stock is 0.
	mustWriteJSON(t, paths.DepotPath(), map[string]any{
		"timestamp": "2026-12-30T10:00:00.000Z",
		"items": []any{
			map[string]any{"id": "4001", "count": 500000},
			map[string]any{"id": "mod_unlock_token", "count": 4},
			map[string]any{"id": "30012", "count": 20},
			map[string]any{"id": "30013", "count": 0},
		},
	})
	added, err := svc.AddToModuleQueue(AddModuleQueueRequest{
		OperatorID:  "char_svrash",
		ModuleID:    "uniequip_002_svrash",
		TargetLevel: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(added.Queue) != 1 {
		t.Fatalf("expected 1 queue item, got %+v", added.Queue)
	}
	item := added.Queue[0]
	if !item.IsComplete || item.Progress != 100 {
		t.Fatalf("expected craftable-complete item to show 100%% progress, got isComplete=%v progress=%d mats=%+v", item.IsComplete, item.Progress, item.Materials)
	}
}
