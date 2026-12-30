package gamedata

import (
	"encoding/json"
	"testing"
	"time"
)

func TestBuildModuleFileParsesAdvancedModulesAndMissions(t *testing.T) {
	chars := map[string]any{
		"char_248_mgllan": map[string]any{
			"name":       "麦哲伦",
			"rarity":     "TIER_6",
			"profession": "SUPPORT",
		},
		"char_low": map[string]any{
			"name":       "三星干员",
			"rarity":     "TIER_3",
			"profession": "SNIPER",
		},
	}
	uniEquip := map[string]any{
		"equipDict": map[string]any{
			"uniequip_001_mgllan": map[string]any{
				"uniEquipId": "uniequip_001_mgllan",
				"type":       "INITIAL",
				"charId":     "char_248_mgllan",
			},
			"uniequip_003_mgllan": map[string]any{
				"uniEquipId":        "uniequip_003_mgllan",
				"uniEquipName":      "第二模组",
				"type":              "ADVANCED",
				"typeIcon":          "sum-d",
				"typeName1":         "SUM",
				"typeName2":         "D",
				"charId":            "char_248_mgllan",
				"charEquipOrder":    json.Number("2"),
				"unlockEvolvePhase": "PHASE_2",
				"unlockLevel":       json.Number("60"),
				"itemCost": map[string]any{
					"1": []any{map[string]any{"id": "mod_unlock_token", "count": json.Number("4")}},
				},
			},
			"uniequip_002_mgllan": map[string]any{
				"uniEquipId":        "uniequip_002_mgllan",
				"uniEquipName":      "专业无人机操作模块",
				"type":              "ADVANCED",
				"typeIcon":          "sum-x",
				"typeName1":         "SUM",
				"typeName2":         "X",
				"charId":            "char_248_mgllan",
				"charEquipOrder":    json.Number("1"),
				"unlockEvolvePhase": "PHASE_2",
				"unlockLevel":       json.Number("60"),
				"hasUnlockMission":  true,
				"missionList":       []any{"m1", "m2"},
				"itemCost": map[string]any{
					"1": []any{
						map[string]any{"id": "mod_unlock_token", "count": json.Number("4")},
						map[string]any{"id": "30115", "count": json.Number("2")},
						map[string]any{"id": "4001", "count": json.Number("80000")},
					},
					"2": []any{
						map[string]any{"id": "mod_unlock_token", "count": json.Number("4")},
						map[string]any{"id": "mod_update_token_1", "count": json.Number("60")},
						map[string]any{"id": "4001", "count": json.Number("100000")},
					},
					"3": []any{
						map[string]any{"id": "mod_unlock_token", "count": json.Number("4")},
						map[string]any{"id": "mod_update_token_2", "count": json.Number("20")},
						map[string]any{"id": "4001", "count": json.Number("120000")},
					},
				},
			},
			"uniequip_002_low": map[string]any{
				"uniEquipId": "uniequip_002_low",
				"type":       "ADVANCED",
				"charId":     "char_low",
				"itemCost":   map[string]any{"1": []any{map[string]any{"id": "4001", "count": json.Number("1000")}}},
			},
		},
		"missionList": map[string]any{
			"m1": map[string]any{"desc": "完成5次战斗"},
			"m2": map[string]any{"desc": "3星通关2-5", "jumpStageId": "main_02-05"},
		},
	}
	items := map[string]any{
		"items": map[string]any{
			"mod_unlock_token":   map[string]any{"name": "模组数据块"},
			"mod_update_token_1": map[string]any{"name": "数据增补条"},
			"mod_update_token_2": map[string]any{"name": "数据增补仪"},
			"30115":              map[string]any{"name": "聚合剂"},
		},
	}
	stages := map[string]any{
		"stages": map[string]any{
			"main_02-05": map[string]any{"code": "2-5"},
		},
	}

	now := time.Date(2026, 12, 30, 8, 0, 0, 0, time.UTC)
	file := BuildModuleFile(chars, uniEquip, items, stages, now)
	if file.Metadata.TotalOperators != 1 || file.Metadata.TotalModules != 2 {
		t.Fatalf("metadata = %+v", file.Metadata)
	}
	op, ok := file.Operators["char_248_mgllan"]
	if !ok {
		t.Fatalf("missing char_248_mgllan")
	}
	if op.Name != "麦哲伦" || op.Rarity != 6 || op.Profession != "辅助" || len(op.Modules) != 2 {
		t.Fatalf("op = %+v", op)
	}
	first := op.Modules[0]
	if first.ID != "uniequip_002_mgllan" || first.TypeLabel != "X" || first.UnlockLevel != 60 || len(first.Levels) != 3 {
		t.Fatalf("first module = %+v", first)
	}
	if first.Levels[0].LMD != 80000 || len(first.Levels[0].Materials) != 2 || first.Levels[0].Materials[0].Name != "模组数据块" {
		t.Fatalf("level 1 cost = %+v", first.Levels[0])
	}
	if len(first.Missions) != 2 || first.Missions[1].JumpStageCode != "2-5" {
		t.Fatalf("missions = %+v", first.Missions)
	}
	if op.Modules[1].TypeLabel != "Δ" {
		t.Fatalf("second module TypeLabel = %q, want Δ", op.Modules[1].TypeLabel)
	}
}
