package gamedata

import (
	"sort"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

type ModuleMission struct {
	ID            string `json:"id"`
	Desc          string `json:"desc"`
	JumpStageID   string `json:"jumpStageId,omitempty"`
	JumpStageCode string `json:"jumpStageCode,omitempty"`
}

type ModuleLevelCost struct {
	Level     int               `json:"level"`
	LMD       float64           `json:"lmd"`
	Materials []MasteryMaterial `json:"materials"`
}

type OperatorModuleEntry struct {
	ID                string            `json:"id"`
	Name              string            `json:"name"`
	Icon              string            `json:"icon,omitempty"`
	TypeIcon          string            `json:"typeIcon,omitempty"`
	TypeName1         string            `json:"typeName1,omitempty"`
	TypeName2         string            `json:"typeName2,omitempty"`
	TypeLabel         string            `json:"typeLabel"`
	Order             int               `json:"order"`
	UnlockEvolvePhase int               `json:"unlockEvolvePhase"`
	UnlockLevel       int               `json:"unlockLevel"`
	UnlockFavor       int               `json:"unlockFavor"`
	HasUnlockMission  bool              `json:"hasUnlockMission"`
	Missions          []ModuleMission   `json:"missions"`
	Levels            []ModuleLevelCost `json:"levels"`
}

type OperatorModules struct {
	ID           string                `json:"id"`
	Name         string                `json:"name"`
	Rarity       int                   `json:"rarity"`
	Profession   string                `json:"profession"`
	ProfessionID string                `json:"professionId"`
	Modules      []OperatorModuleEntry `json:"modules"`
}

type ModuleMetadata struct {
	Version        string   `json:"version"`
	LastUpdated    string   `json:"lastUpdated"`
	TotalOperators int      `json:"totalOperators"`
	TotalModules   int      `json:"totalModules"`
	Source         string   `json:"source"`
	SourceTables   []string `json:"sourceTables"`
	Notes          string   `json:"notes"`
}

type ModuleFile struct {
	Operators map[string]OperatorModules `json:"operators"`
	Metadata  ModuleMetadata             `json:"metadata"`
}

func formatModuleTypeLabel(typeName2, typeIcon string) string {
	switch strings.ToUpper(strings.TrimSpace(typeName2)) {
	case "X":
		return "X"
	case "Y":
		return "Y"
	case "D", "Δ":
		return "Δ"
	case "A", "Α":
		return "α"
	case "B", "Β":
		return "β"
	}
	if idx := strings.LastIndex(strings.TrimSpace(typeIcon), "-"); idx >= 0 && idx+1 < len(typeIcon) {
		suffix := strings.ToUpper(strings.TrimSpace(typeIcon[idx+1:]))
		switch suffix {
		case "X":
			return "X"
		case "Y":
			return "Y"
		case "D", "DELTA":
			return "Δ"
		case "A", "ALPHA":
			return "α"
		case "B", "BETA":
			return "β"
		}
	}
	if trimmed := strings.TrimSpace(typeName2); trimmed != "" {
		return trimmed
	}
	return "模组"
}

func parseEvolvePhaseInt(v any) int {
	if s, ok := jsval.TextOK(v); ok {
		switch strings.ToUpper(strings.TrimSpace(s)) {
		case "PHASE_2":
			return 2
		case "PHASE_1":
			return 1
		case "PHASE_0":
			return 0
		}
	}
	if n, ok := jsval.FiniteNumber(v); ok {
		return int(n)
	}
	return 2
}

func favorPointsToPercent(points float64) int {
	switch {
	case points >= 10070:
		return 100
	case points >= 2732:
		return 50
	default:
		return 0
	}
}

func ParseOperatorModules(characterData, uniEquipTable, itemTable, stageTable any) map[string]OperatorModules {
	characters := jsval.Record(characterData)
	equipRoot := jsval.Record(uniEquipTable)
	equipDict := jsval.Record(equipRoot["equipDict"])
	missionDict := jsval.Record(equipRoot["missionList"])
	itemMap := jsval.Record(jsval.Record(itemTable)["items"])
	stageDict := jsval.Record(jsval.Record(stageTable)["stages"])

	stageCodeByID := make(map[string]string, len(stageDict))
	for stageID, raw := range stageDict {
		if st := jsval.Record(raw); st != nil {
			if code := strings.TrimSpace(jsval.Text(st["code"])); code != "" {
				stageCodeByID[stageID] = code
			}
		}
	}

	byChar := map[string][]OperatorModuleEntry{}
	for eqID, raw := range equipDict {
		eq := jsval.Record(raw)
		if eq == nil {
			continue
		}
		if strings.EqualFold(strings.TrimSpace(jsval.Text(eq["type"])), "INITIAL") {
			continue
		}
		charID := strings.TrimSpace(jsval.Text(eq["charId"]))
		if charID == "" || !strings.HasPrefix(charID, "char_") {
			continue
		}
		ch := jsval.Record(characters[charID])
		isAmiyaAlter := strings.HasPrefix(charID, "char_1001_amiya") || strings.HasPrefix(charID, "char_1037_amiya")
		if ch == nil || (jsval.Truthy(ch["isNotObtainable"]) && !isAmiyaAlter) {
			continue
		}
		rarity := parseRarity(ch["rarity"])
		if rarity < 4 {
			continue
		}

		itemCost := jsval.Record(eq["itemCost"])
		if len(itemCost) == 0 {
			continue
		}
		levels := make([]ModuleLevelCost, 0, 3)
		for lvl := 1; lvl <= 3; lvl++ {
			rawCosts := jsval.Array(itemCost[string(rune('0'+lvl))])
			if len(rawCosts) == 0 {
				continue
			}
			var lmd float64
			mats := make([]MasteryMaterial, 0, len(rawCosts))
			for _, rawCost := range rawCosts {
				c := jsval.Record(rawCost)
				id := strings.TrimSpace(jsval.StringJSON(c["id"]))
				count, ok := jsval.FiniteNumber(c["count"])
				if id == "" || !ok || count <= 0 {
					continue
				}
				if id == "4001" {
					lmd += count
					continue
				}
				name := id
				if item := jsval.Record(itemMap[id]); item != nil {
					if n := strings.TrimSpace(jsval.Text(item["name"])); n != "" {
						name = n
					}
				}
				mats = append(mats, MasteryMaterial{ID: id, Name: name, Count: count})
			}
			levels = append(levels, ModuleLevelCost{Level: lvl, LMD: lmd, Materials: mats})
		}
		if len(levels) == 0 {
			continue
		}

		missions := []ModuleMission{}
		for _, rawMID := range jsval.Array(eq["missionList"]) {
			mid := strings.TrimSpace(jsval.Text(rawMID))
			if mid == "" {
				continue
			}
			mRec := jsval.Record(missionDict[mid])
			desc := strings.TrimSpace(jsval.Text(mRec["desc"]))
			jumpStageID := strings.TrimSpace(jsval.Text(mRec["jumpStageId"]))
			jumpCode := stageCodeByID[jumpStageID]
			if desc == "" && jumpStageID == "" {
				continue
			}
			missions = append(missions, ModuleMission{
				ID:            mid,
				Desc:          desc,
				JumpStageID:   jumpStageID,
				JumpStageCode: jumpCode,
			})
		}

		order := 0
		if o, ok := jsval.FiniteNumber(eq["charEquipOrder"]); ok {
			order = int(o)
		}
		unlockLevel := 0
		if ul, ok := jsval.FiniteNumber(eq["unlockLevel"]); ok {
			unlockLevel = int(ul)
		}
		unlockFavor := 100
		if favors := jsval.Record(eq["unlockFavors"]); favors != nil {
			if p, ok := jsval.FiniteNumber(favors["1"]); ok && p > 0 {
				unlockFavor = favorPointsToPercent(p)
			}
		}

		typeName1 := strings.TrimSpace(jsval.Text(eq["typeName1"]))
		typeName2 := strings.TrimSpace(jsval.Text(eq["typeName2"]))
		typeIcon := strings.TrimSpace(jsval.Text(eq["typeIcon"]))
		name := strings.TrimSpace(jsval.Text(eq["uniEquipName"]))
		if name == "" {
			name = eqID
		}
		id := strings.TrimSpace(jsval.Text(eq["uniEquipId"]))
		if id == "" {
			id = eqID
		}
		byChar[charID] = append(byChar[charID], OperatorModuleEntry{
			ID:                id,
			Name:              name,
			Icon:              strings.TrimSpace(jsval.Text(eq["uniEquipIcon"])),
			TypeIcon:          typeIcon,
			TypeName1:         typeName1,
			TypeName2:         typeName2,
			TypeLabel:         formatModuleTypeLabel(typeName2, typeIcon),
			Order:             order,
			UnlockEvolvePhase: parseEvolvePhaseInt(eq["unlockEvolvePhase"]),
			UnlockLevel:       unlockLevel,
			UnlockFavor:       unlockFavor,
			HasUnlockMission:  jsval.Truthy(eq["hasUnlockMission"]) || len(missions) > 0,
			Missions:          missions,
			Levels:            levels,
		})
	}

	ops := make(map[string]OperatorModules, len(byChar))
	for charID, entries := range byChar {
		sort.Slice(entries, func(i, j int) bool {
			if entries[i].Order != entries[j].Order {
				return entries[i].Order < entries[j].Order
			}
			return entries[i].ID < entries[j].ID
		})
		ch := jsval.Record(characters[charID])
		pid := strings.TrimSpace(jsval.Text(ch["profession"]))
		prof := pid
		if m, ok := professionMap[pid]; ok {
			prof = m
		}
		name := charID
		if n, ok := jsval.TextOK(ch["name"]); ok && n != "" {
			name = n
		}
		ops[charID] = OperatorModules{
			ID:           charID,
			Name:         name,
			Rarity:       parseRarity(ch["rarity"]),
			Profession:   prof,
			ProfessionID: pid,
			Modules:      entries,
		}
	}
	return ops
}

func BuildModuleFile(characterData, uniEquipTable, itemTable, stageTable any, now time.Time) ModuleFile {
	ops := ParseOperatorModules(characterData, uniEquipTable, itemTable, stageTable)
	totalModules := 0
	for _, op := range ops {
		totalModules += len(op.Modules)
	}
	return ModuleFile{
		Operators: ops,
		Metadata: ModuleMetadata{
			Version:        "1.0.0",
			LastUpdated:    dateOnly(now),
			TotalOperators: len(ops),
			TotalModules:   totalModules,
			Source:         SourceAttribution,
			SourceTables:   []string{"character_table.json", "uniequip_table.json", "item_table.json", "stage_table.json"},
			Notes:          "包含 4 星及以上干员的模组解锁任务与 1-3 级消耗材料；已解锁状态与等级以森空岛同步数据为准",
		},
	}
}
