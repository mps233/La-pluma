package recognition

import (
	"sort"

	"github.com/mps233/la-pluma/go/internal/domain/snapshot"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

type SklandSkillInput struct {
	ID    string `json:"id"`
	Level int    `json:"level"`
}

type SklandEquipInput struct {
	ID       string `json:"id"`
	Name     string `json:"name,omitempty"`
	TypeIcon string `json:"typeIcon,omitempty"`
	Level    int    `json:"level"`
	Locked   bool   `json:"locked,omitempty"`
}

type SklandOperatorInput struct {
	ID             string
	Name           string
	Rarity         int
	Profession     string
	EvolvePhase    int
	Level          int
	PotentialRank  int
	FavorPercent   int
	MainSkillLevel int
	SkinID         string
	DefaultEquipID string
	Skills         []SklandSkillInput
	Equips         []SklandEquipInput
}

type SklandItemInput struct {
	ID    string
	Count int
}

// SyncOperBoxFromSkland merges owned operators from Skland with the local
// operator catalog and writes operbox.json in the standard snapshot format so
// DataStatistics, OperatorTraining, Mastery, and Activity Copilot matching all
// receive accurate, up-to-date box data without running MAA OCR.
func (s *Service) SyncOperBoxFromSkland(operators []SklandOperatorInput, fetchedAt string) error {
	if len(operators) == 0 {
		return nil
	}
	ts := fetchedAt
	if ts == "" {
		ts = timefmt.FormatMillis(s.now())
	}

	catalog, _ := s.GetAllOperators()
	catalogByID := make(map[string]OperatorSummary, len(catalog))
	for _, c := range catalog {
		catalogByID[c.ID] = c
	}

	ownedByID := make(map[string]SklandOperatorInput, len(operators))
	data := make([]any, 0, len(operators))
	for _, op := range operators {
		if op.ID == "" {
			continue
		}
		ownedByID[op.ID] = op
		cat, hasCat := catalogByID[op.ID]
		name := op.Name
		if name == "" && hasCat {
			name = cat.Name
		}
		if name == "" {
			name = op.ID
		}
		rarity := float64(op.Rarity)
		if hasCat && cat.Rarity > 0 {
			rarity = cat.Rarity
		}
		potential := op.PotentialRank + 1
		if potential < 1 {
			potential = 1
		}
		if potential > 6 {
			potential = 6
		}
		level := op.Level
		if level < 1 {
			level = 1
		}
		entry := map[string]any{
			"id":        op.ID,
			"name":      name,
			"own":       true,
			"rarity":    rarity,
			"elite":     op.EvolvePhase,
			"level":     level,
			"potential": potential,
		}
		if hasCat && cat.Profession != nil {
			entry["profession"] = cat.Profession
		} else if op.Profession != "" {
			entry["profession"] = op.Profession
		}
		if hasCat && cat.Position != nil {
			entry["position"] = cat.Position
		}
		if op.FavorPercent > 0 {
			entry["favor"] = op.FavorPercent
		}
		if op.MainSkillLevel > 0 {
			entry["mainSkillLevel"] = op.MainSkillLevel
		}
		if op.SkinID != "" {
			entry["skinId"] = op.SkinID
		}
		if op.DefaultEquipID != "" {
			entry["defaultEquipId"] = op.DefaultEquipID
		}
		if len(op.Skills) > 0 {
			entry["skills"] = op.Skills
		}
		if len(op.Equips) > 0 {
			entry["equips"] = op.Equips
		}
		data = append(data, entry)
	}

	allOpers := make([]OperBoxRecord, 0, max(len(catalog), len(ownedByID)))
	seen := make(map[string]bool, len(catalog)+len(ownedByID))
	for _, cat := range catalog {
		_, own := ownedByID[cat.ID]
		allOpers = append(allOpers, OperBoxRecord{ID: cat.ID, Name: cat.Name, Rarity: cat.Rarity, Own: own})
		seen[cat.ID] = true
	}
	for _, op := range operators {
		if op.ID == "" || seen[op.ID] {
			continue
		}
		name := op.Name
		if name == "" {
			name = op.ID
		}
		allOpers = append(allOpers, OperBoxRecord{ID: op.ID, Name: name, Rarity: float64(op.Rarity), Own: true})
		seen[op.ID] = true
	}

	out := OperBoxOutput{
		Timestamp:      ts,
		Source:         "skland",
		OperCount:      len(data),
		TotalOperCount: len(allOpers),
		Data:           data,
		AllOpers:       allOpers,
	}
	return jsonstore.Write(s.paths.OperBoxPath(), out, true)
}

// SyncDepotFromSkland updates depot.json with item counts fetched from Skland
// cultivate/player while preserving non-overlapping items previously captured
// by MAA depot recognition.
func (s *Service) SyncDepotFromSkland(items []SklandItemInput, fetchedAt string) error {
	if len(items) == 0 {
		return nil
	}
	ts := fetchedAt
	if ts == "" {
		ts = timefmt.FormatMillis(s.now())
	}

	db := s.loadItemDatabase()
	merged := make(map[string]DepotItem, len(items))

	// Preserve existing non-cultivate items (e.g., furniture, mementos, tickets)
	// captured by prior MAA depot OCR.
	if existingRaw, err := jsonstore.Read(s.paths.DepotPath(), nil); err == nil && existingRaw != nil {
		if existingDoc, decErr := snapshot.DecodeDepot(existingRaw); decErr == nil {
			for _, it := range existingDoc.Items {
				if it.ID != "" {
					merged[it.ID] = it
				}
			}
		}
	}

	for _, it := range items {
		if it.ID == "" {
			continue
		}
		built := db.buildItem(it.ID, it.Count)
		if prev, ok := merged[it.ID]; ok && built.ClassifyType == "UNKNOWN" && prev.ClassifyType != "" && prev.ClassifyType != "UNKNOWN" {
			prev.Count = it.Count
			merged[it.ID] = prev
			continue
		}
		merged[it.ID] = built
	}

	list := make([]DepotItem, 0, len(merged))
	for _, it := range merged {
		list = append(list, it)
	}
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].SortID != list[j].SortID {
			return list[i].SortID < list[j].SortID
		}
		return list[i].ID < list[j].ID
	})

	out := DepotOutput{
		Timestamp: ts,
		Source:    "skland",
		ItemCount: len(list),
		Items:     list,
		Complete:  true,
	}
	return jsonstore.Write(s.paths.DepotPath(), out, true)
}
