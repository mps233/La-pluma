package training

import (
	"fmt"
	"maps"
	"math"
	"net/http"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

type operBoxEquip struct {
	ID       string
	Name     string
	TypeIcon string
	Level    int
	Locked   bool
}

type operatorModuleCatalogEntry struct {
	ID                string
	Name              string
	Icon              string
	TypeIcon          string
	TypeName1         string
	TypeName2         string
	TypeLabel         string
	Order             int
	UnlockEvolvePhase int
	UnlockLevel       int
	UnlockFavor       int
	HasUnlockMission  bool
	Missions          []ModuleMissionState
	Levels            []ModuleLevelCost
}

type operatorModuleCatalogData struct {
	ID           string
	Name         string
	Rarity       float64
	Profession   string
	ProfessionID string
	Modules      []operatorModuleCatalogEntry
}

type moduleQueueFile struct {
	Queue       []ModuleQueueItem
	Settings    TrainingSettings
	LastUpdated string
}

func (s *Service) moduleQueuePath() string { return s.paths.UserConfigPath(moduleQueueConfigFile) }

func moduleQueueItemID(operatorID, moduleID string) string {
	return strings.TrimSpace(operatorID) + ":" + strings.TrimSpace(moduleID)
}

func moduleTypeLabelFromIcon(typeName2, typeIcon string) string {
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
		switch strings.ToUpper(strings.TrimSpace(typeIcon[idx+1:])) {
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
	if s := strings.TrimSpace(typeName2); s != "" {
		return s
	}
	return "模组"
}

func isInitialEquipID(id, typeIcon string) bool {
	if strings.EqualFold(strings.TrimSpace(typeIcon), "original") {
		return true
	}
	return strings.HasPrefix(strings.TrimSpace(id), "uniequip_001_")
}

func (s *Service) loadOperatorModules() map[string]*operatorModuleCatalogData {
	path := filepath.Join(s.paths.DataDir, "operator-modules.json")
	data, err := s.opModCache.Get(path, []string{path}, func() (map[string]*operatorModuleCatalogData, error) {
		val, err := jsonstore.Read(path, map[string]any{})
		if err != nil {
			return nil, err
		}
		opsRaw := jsval.Record(jsval.Record(val)["operators"])
		out := make(map[string]*operatorModuleCatalogData, len(opsRaw))
		for id, raw := range opsRaw {
			e := jsval.Record(raw)
			if e == nil {
				continue
			}
			rarity, _ := jsval.FiniteNumber(e["rarity"])
			op := &operatorModuleCatalogData{
				ID:           id,
				Name:         jsval.Text(e["name"]),
				Rarity:       rarity,
				Profession:   jsval.Text(e["profession"]),
				ProfessionID: jsval.Text(e["professionId"]),
			}
			for _, mRaw := range jsval.Array(e["modules"]) {
				m := jsval.Record(mRaw)
				if m == nil {
					continue
				}
				mid := strings.TrimSpace(jsval.Text(m["id"]))
				if mid == "" {
					continue
				}
				order, _ := jsval.FiniteNumber(m["order"])
				unlockPhase, okPhase := jsval.FiniteNumber(m["unlockEvolvePhase"])
				if !okPhase {
					unlockPhase = 2
				}
				unlockLevel, _ := jsval.FiniteNumber(m["unlockLevel"])
				unlockFavor, okFavor := jsval.FiniteNumber(m["unlockFavor"])
				if !okFavor {
					unlockFavor = 100
				}
				missions := make([]ModuleMissionState, 0)
				for _, msRaw := range jsval.Array(m["missions"]) {
					ms := jsval.Record(msRaw)
					if ms == nil {
						continue
					}
					missions = append(missions, ModuleMissionState{
						ID:            jsval.Text(ms["id"]),
						Desc:          jsval.Text(ms["desc"]),
						JumpStageID:   jsval.Text(ms["jumpStageId"]),
						JumpStageCode: jsval.Text(ms["jumpStageCode"]),
						Status:        "pending",
					})
				}
				levels := make([]ModuleLevelCost, 0, 3)
				for _, lRaw := range jsval.Array(m["levels"]) {
					lr := jsval.Record(lRaw)
					if lr == nil {
						continue
					}
					lvlNum, ok := jsval.FiniteNumber(lr["level"])
					if !ok || lvlNum < 1 {
						continue
					}
					lmd, _ := jsval.FiniteNumber(lr["lmd"])
					mats := []MaterialRequirement{}
					if parsed := parseMatReqs(lr["materials"]); parsed != nil {
						mats = *parsed
					}
					levels = append(levels, ModuleLevelCost{
						Level:     int(lvlNum),
						LMD:       lmd,
						Materials: mats,
					})
				}
				sort.Slice(levels, func(i, j int) bool { return levels[i].Level < levels[j].Level })
				typeName2 := jsval.Text(m["typeName2"])
				typeIcon := jsval.Text(m["typeIcon"])
				typeLabel := strings.TrimSpace(jsval.Text(m["typeLabel"]))
				if typeLabel == "" {
					typeLabel = moduleTypeLabelFromIcon(typeName2, typeIcon)
				}
				op.Modules = append(op.Modules, operatorModuleCatalogEntry{
					ID:                mid,
					Name:              firstText(jsval.Text(m["name"]), mid),
					Icon:              jsval.Text(m["icon"]),
					TypeIcon:          typeIcon,
					TypeName1:         jsval.Text(m["typeName1"]),
					TypeName2:         typeName2,
					TypeLabel:         typeLabel,
					Order:             int(order),
					UnlockEvolvePhase: int(unlockPhase),
					UnlockLevel:       int(unlockLevel),
					UnlockFavor:       int(unlockFavor),
					HasUnlockMission:  jsval.Truthy(m["hasUnlockMission"]) || len(missions) > 0,
					Missions:          missions,
					Levels:            levels,
				})
			}
			if len(op.Modules) > 0 {
				out[id] = op
			}
		}
		return out, nil
	})
	if err != nil {
		s.logger.Error("加载干员模组数据失败", "error", err)
		return map[string]*operatorModuleCatalogData{}
	}
	return data
}

func firstText(values ...string) string {
	for _, v := range values {
		if trimmed := strings.TrimSpace(v); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func stringPtr(s string) *string { return &s }

func (s *Service) buildModuleOperator(
	charID string,
	cat *operatorModuleCatalogData,
	owned *operBoxOperator,
	hasCatalogFile bool,
) (ModuleOperator, bool) {
	isOwned := owned != nil && owned.Own
	var elite, level, favor float64
	equipByID := map[string]operBoxEquip{}
	defaultEquipID := ""
	if owned != nil {
		elite = max(derefFloat(owned.Elite), 0)
		level = max(derefFloat(owned.Level), 0)
		favor = max(derefFloat(owned.Favor), 0)
		defaultEquipID = owned.DefaultEquipID
		for _, eq := range owned.Equips {
			if eq.ID != "" {
				equipByID[eq.ID] = eq
			}
		}
	}

	var modules []OperatorModuleInfo
	if cat != nil && len(cat.Modules) > 0 {
		modules = make([]OperatorModuleInfo, 0, len(cat.Modules))
		for _, entry := range cat.Modules {
			curLevel := 0
			locked := true
			levelKnown := false
			if eq, ok := equipByID[entry.ID]; ok {
				levelKnown = true
				if !eq.Locked && eq.Level > 0 {
					curLevel = min(eq.Level, 3)
					locked = false
				}
			} else if isOwned && len(equipByID) > 0 {
				// Skland synced equips exist for this operator, so absent means locked.
				levelKnown = true
			}
			missions := make([]ModuleMissionState, len(entry.Missions))
			for i, ms := range entry.Missions {
				ms.Status = "pending"
				if !locked {
					ms.Status = "completed"
				}
				missions[i] = ms
			}
			reqElite := max(entry.UnlockEvolvePhase, 2)
			eliteReady := isOwned && int(elite) >= reqElite
			unlockReady := eliteReady && int(level) >= entry.UnlockLevel
			maxLvl := 3
			if len(entry.Levels) > 0 {
				maxLvl = entry.Levels[len(entry.Levels)-1].Level
			}
			modules = append(modules, OperatorModuleInfo{
				ID:                entry.ID,
				Name:              entry.Name,
				Icon:              entry.Icon,
				TypeIcon:          entry.TypeIcon,
				TypeName1:         entry.TypeName1,
				TypeName2:         entry.TypeName2,
				TypeLabel:         entry.TypeLabel,
				Order:             entry.Order,
				UnlockEvolvePhase: reqElite,
				UnlockLevel:       entry.UnlockLevel,
				UnlockFavor:       entry.UnlockFavor,
				HasUnlockMission:  entry.HasUnlockMission,
				Missions:          missions,
				Levels:            entry.Levels,
				CurrentLevel:      curLevel,
				Locked:            locked,
				Equipped:          !locked && defaultEquipID != "" && defaultEquipID == entry.ID,
				UnlockReady:       unlockReady,
				CanUpgrade:        eliteReady && curLevel < maxLvl,
				LevelKnown:        levelKnown,
			})
		}
	} else if owned != nil && len(owned.Equips) > 0 {
		// Graceful fallback when operator-modules.json hasn't been fetched yet:
		// show modules directly from Skland equips.
		eliteReady := isOwned && int(elite) >= 2
		for i, eq := range owned.Equips {
			if eq.ID == "" || isInitialEquipID(eq.ID, eq.TypeIcon) {
				continue
			}
			curLevel := 0
			locked := eq.Locked || eq.Level <= 0
			if !locked {
				curLevel = min(eq.Level, 3)
			}
			modules = append(modules, OperatorModuleInfo{
				ID:                eq.ID,
				Name:              firstText(eq.Name, eq.ID),
				TypeIcon:          eq.TypeIcon,
				TypeLabel:         moduleTypeLabelFromIcon("", eq.TypeIcon),
				Order:             i + 1,
				UnlockEvolvePhase: 2,
				UnlockLevel:       60,
				UnlockFavor:       100,
				Missions:          []ModuleMissionState{},
				Levels:            []ModuleLevelCost{},
				CurrentLevel:      curLevel,
				Locked:            locked,
				Equipped:          !locked && defaultEquipID != "" && defaultEquipID == eq.ID,
				UnlockReady:       eliteReady,
				CanUpgrade:        eliteReady && curLevel < 3,
				LevelKnown:        true,
			})
		}
	}
	if len(modules) == 0 {
		return ModuleOperator{}, false
	}

	unlockedCount := 0
	maxedCount := 0
	canUpgradeAny := false
	hasAnyEliteReady := false
	for _, m := range modules {
		if !m.Locked && m.CurrentLevel > 0 {
			unlockedCount++
		}
		if m.CurrentLevel >= 3 {
			maxedCount++
		}
		if isOwned && int(elite) >= max(m.UnlockEvolvePhase, 2) {
			hasAnyEliteReady = true
		}
		if m.CanUpgrade {
			canUpgradeAny = true
		}
	}

	name := charID
	rarity := 0.0
	profession := ""
	professionID := ""
	if cat != nil {
		name = firstText(cat.Name, name)
		rarity = cat.Rarity
		profession = cat.Profession
		professionID = cat.ProfessionID
	}
	if owned != nil {
		if name == charID && owned.Name != "" {
			name = owned.Name
		}
		if rarity == 0 && owned.Rarity != nil {
			rarity = *owned.Rarity
		}
		if profession == "" && owned.Profession != nil {
			profession = *owned.Profession
		}
	}

	var disabledReason *string
	if !isOwned {
		disabledReason = stringPtr("unowned")
	} else if !hasAnyEliteReady {
		disabledReason = stringPtr("not_elite2")
	} else if !canUpgradeAny {
		disabledReason = stringPtr("already_maxed")
	}
	return ModuleOperator{
		ID:             charID,
		Name:           name,
		Rarity:         rarity,
		Profession:     profession,
		ProfessionID:   professionID,
		Owned:          isOwned,
		CurrentElite:   elite,
		CurrentLevel:   level,
		CurrentFavor:   favor,
		Modules:        modules,
		HasModuleData:  hasCatalogFile && cat != nil,
		UnlockedCount:  unlockedCount,
		MaxedCount:     maxedCount,
		TotalModules:   len(modules),
		CanTrain:       isOwned && canUpgradeAny,
		DisabledReason: disabledReason,
	}, true
}

func isModuleElite2Ready(op ModuleOperator) bool {
	if !op.Owned {
		return false
	}
	return op.DisabledReason == nil || *op.DisabledReason == "already_maxed"
}

func (s *Service) GetModuleOperators(filters ModuleOperatorFilters) (ModuleCatalogResult, error) {
	catalog := s.loadOperatorModules()
	operBox := s.loadOperBox()
	ownedOps := operBox.ownedOperators()

	ownedMap := make(map[string]operBoxOperator, len(ownedOps))
	hasSklandEquips := false
	for _, op := range ownedOps {
		ownedMap[op.ID] = op
		if len(op.Equips) > 0 {
			hasSklandEquips = true
		}
	}

	hasModuleData := len(catalog) > 0
	seen := map[string]bool{}
	all := make([]ModuleOperator, 0, max(len(catalog), len(ownedOps)))
	for id, cat := range catalog {
		var ownedPtr *operBoxOperator
		if o, ok := ownedMap[id]; ok {
			cp := o
			ownedPtr = &cp
		}
		if mo, ok := s.buildModuleOperator(id, cat, ownedPtr, hasModuleData); ok {
			all = append(all, mo)
			seen[id] = true
		}
	}
	for id, o := range ownedMap {
		if seen[id] {
			continue
		}
		cp := o
		if mo, ok := s.buildModuleOperator(id, nil, &cp, hasModuleData); ok {
			all = append(all, mo)
		}
	}

	// Counts respect rarity filter (same pattern as GetOperatorCounts).
	var counts ModuleOperatorCounts
	for _, op := range all {
		if filters.Rarity != nil && int(op.Rarity) != *filters.Rarity {
			continue
		}
		counts.All++
		if op.Owned {
			counts.Owned++
			if isModuleElite2Ready(op) {
				counts.Upgradable++
			}
		}
	}

	status := strings.TrimSpace(filters.Status)
	if status == "" {
		status = "upgradable"
	}
	modState := strings.TrimSpace(filters.ModuleState)
	if modState == "" {
		modState = "all"
	}
	search := strings.ToLower(strings.TrimSpace(filters.Search))
	profFilter := strings.TrimSpace(filters.Profession)

	filtered := make([]ModuleOperator, 0, len(all))
	for _, op := range all {
		if filters.Rarity != nil && int(op.Rarity) != *filters.Rarity {
			continue
		}
		if profFilter != "" && op.Profession != profFilter && !strings.EqualFold(op.ProfessionID, profFilter) {
			continue
		}
		if search != "" {
			matched := strings.Contains(strings.ToLower(op.Name), search) || strings.Contains(strings.ToLower(op.ID), search)
			if !matched {
				for _, m := range op.Modules {
					if strings.Contains(strings.ToLower(m.Name), search) {
						matched = true
						break
					}
				}
			}
			if !matched {
				continue
			}
		}
		switch status {
		case "upgradable":
			if !isModuleElite2Ready(op) {
				continue
			}
		case "owned":
			if !op.Owned {
				continue
			}
		}
		switch modState {
		case "locked":
			if op.UnlockedCount > 0 {
				continue
			}
		case "incomplete":
			if op.MaxedCount >= op.TotalModules {
				continue
			}
		case "unlocked":
			if op.UnlockedCount == 0 {
				continue
			}
		case "maxed":
			if op.MaxedCount < op.TotalModules {
				continue
			}
		}
		filtered = append(filtered, op)
	}

	sort.Slice(filtered, func(i, j int) bool {
		a, b := filtered[i], filtered[j]
		if a.Owned != b.Owned {
			return a.Owned
		}
		aE2, bE2 := isModuleElite2Ready(a), isModuleElite2Ready(b)
		if aE2 != bE2 {
			return aE2
		}
		if a.CanTrain != b.CanTrain {
			return a.CanTrain
		}
		if a.Rarity != b.Rarity {
			return a.Rarity > b.Rarity
		}
		if a.CurrentElite != b.CurrentElite {
			return a.CurrentElite > b.CurrentElite
		}
		if a.CurrentLevel != b.CurrentLevel {
			return a.CurrentLevel > b.CurrentLevel
		}
		return a.Name < b.Name
	})

	return ModuleCatalogResult{
		Operators:                filtered,
		Count:                    len(filtered),
		Counts:                   counts,
		HasModuleData:            hasModuleData,
		HasSklandEquips:          hasSklandEquips,
		MissionProgressSupported: false,
	}, nil
}

func normalizeModuleSettings(value any) TrainingSettings {
	res := normalizeTrainingSettings(value)
	if _, has := res["autoRunMission"].(bool); !has {
		res["autoRunMission"] = true
	}
	return res
}

func (s *Service) loadModuleQueue() (moduleQueueFile, error) {
	def := map[string]any{"queue": []any{}, "settings": map[string]any(normalizeModuleSettings(nil)), "lastUpdated": s.nowISO()}
	val, err := jsonstore.Read(s.moduleQueuePath(), def)
	if err != nil {
		return moduleQueueFile{}, apperrors.WithStatus("AGENT_MODULE_QUEUE_READ_FAILED", "读取模组队列失败", http.StatusInternalServerError, false, map[string]any{"path": s.moduleQueuePath(), "error": err.Error()})
	}
	rec := jsval.Record(val)
	rawItems := jsval.Array(rec["queue"])
	items := make([]ModuleQueueItem, 0, len(rawItems))
	for i, raw := range rawItems {
		r := jsval.Record(raw)
		if r == nil {
			continue
		}
		opID := strings.TrimSpace(jsval.Text(r["operatorId"]))
		modID := strings.TrimSpace(jsval.Text(r["moduleId"]))
		if opID == "" || modID == "" {
			continue
		}
		id := strings.TrimSpace(jsval.Text(r["id"]))
		if id == "" {
			id = moduleQueueItemID(opID, modID)
		}
		cur := int(numberOr(r["currentLevel"], 0))
		tgt := int(numberOr(r["targetLevel"], 3))
		if tgt < 1 {
			tgt = 1
		}
		if tgt > 3 {
			tgt = 3
		}
		prio := int(numberOr(r["priority"], float64(i+1)))
		items = append(items, ModuleQueueItem{
			ID:                id,
			OperatorID:        opID,
			ModuleID:          modID,
			CurrentLevel:      cur,
			TargetLevel:       tgt,
			Priority:          prio,
			AddedAt:           jsval.Text(r["addedAt"]),
			MissionCompleted:  jsval.Truthy(r["missionCompleted"]),
			MissionStatus:     strings.TrimSpace(jsval.Text(r["missionStatus"])),
			MissionLastError:  strings.TrimSpace(jsval.Text(r["missionLastError"])),
			MissionCopilotURI: strings.TrimSpace(jsval.Text(r["missionCopilotUri"])),
		})
	}
	return moduleQueueFile{
		Queue:       items,
		Settings:    normalizeModuleSettings(jsval.Record(rec["settings"])),
		LastUpdated: jsval.Text(rec["lastUpdated"]),
	}, nil
}

func (s *Service) saveModuleQueue(q moduleQueueFile) error {
	payload := map[string]any{
		"queue":       q.Queue,
		"settings":    q.Settings,
		"lastUpdated": s.nowISO(),
	}
	if err := jsonstore.Write(s.moduleQueuePath(), payload, true); err != nil {
		return apperrors.WithStatus("AGENT_MODULE_QUEUE_WRITE_FAILED", "保存模组队列失败", http.StatusInternalServerError, false, map[string]any{"path": s.moduleQueuePath(), "error": err.Error()})
	}
	return nil
}

func calculateModuleMaterials(levels []ModuleLevelCost, currentLevel, targetLevel int, depot map[string]float64) ([]CalculatedMaterial, LMDRequirement, bool, int) {
	needMap := map[string]float64{}
	needOrder := []string{}
	nameMap := map[string]string{}
	var lmdNeeded float64
	for _, lvl := range levels {
		if lvl.Level <= currentLevel || lvl.Level > targetLevel {
			continue
		}
		lmdNeeded += lvl.LMD
		for _, m := range lvl.Materials {
			if m.ID == "" || m.Count <= 0 {
				continue
			}
			if _, ok := needMap[m.ID]; !ok {
				needOrder = append(needOrder, m.ID)
			}
			needMap[m.ID] += m.Count
			if m.Name != "" {
				nameMap[m.ID] = m.Name
			}
		}
	}
	mats := make([]CalculatedMaterial, 0, len(needOrder))
	totalUnits := 0.0
	haveUnits := 0.0
	allSatisfied := true
	for _, id := range needOrder {
		needed := needMap[id]
		have := depot[id]
		still := max(needed-have, 0)
		if still > 0 {
			allSatisfied = false
		}
		totalUnits += needed
		haveUnits += min(have, needed)
		mats = append(mats, CalculatedMaterial{
			ID:          id,
			Name:        firstText(nameMap[id], id),
			Needed:      needed,
			Have:        have,
			StillNeeded: still,
		})
	}
	lmdHave := depot["4001"]
	lmdStill := max(lmdNeeded-lmdHave, 0)
	if lmdStill > 0 {
		allSatisfied = false
	}
	progress := 100
	if currentLevel < targetLevel && totalUnits > 0 {
		progress = int(math.Round(haveUnits / totalUnits * 100))
		if progress > 100 {
			progress = 100
		}
	} else if currentLevel < targetLevel && len(levels) == 0 {
		progress = 0
		allSatisfied = false
	}
	return mats, LMDRequirement{Needed: lmdNeeded, Have: lmdHave, StillNeeded: lmdStill}, allSatisfied, progress
}

func calculateModuleProgress(mats []CalculatedMaterial, lmd LMDRequirement, isComplete bool) int {
	if isComplete {
		return 100
	}
	totalUnits := 0.0
	haveUnits := 0.0
	for _, m := range mats {
		if m.Needed <= 0 {
			continue
		}
		totalUnits += m.Needed
		if m.Craftable {
			haveUnits += m.Needed
		} else {
			haveUnits += min(m.Have, m.Needed)
		}
	}
	if lmd.Needed > 0 {
		lmdTotal := lmd.Needed / 1000
		lmdHave := min(lmd.Have, lmd.Needed) / 1000
		totalUnits += lmdTotal
		haveUnits += lmdHave
	}
	if totalUnits <= 0 {
		return 100
	}
	p := int(math.Round(haveUnits / totalUnits * 100))
	return min(max(p, 0), 100)
}

func (s *Service) buildModuleQueueState(clientType string) (ModuleQueueResult, error) {
	q, err := s.loadModuleQueue()
	if err != nil {
		return ModuleQueueResult{}, err
	}
	catalog := s.loadOperatorModules()
	operBox := s.loadOperBox()
	depot := s.loadDepot()
	database := s.loadMaterialsDatabase()

	ownedMap := make(map[string]operBoxOperator, len(operBox.ownedOperators()))
	for _, op := range operBox.ownedOperators() {
		ownedMap[op.ID] = op
	}

	simDepot := maps.Clone(depot.Items)
	if simDepot == nil {
		simDepot = map[string]float64{}
	}
	planDepot := maps.Clone(depot.Items)
	if planDepot == nil {
		planDepot = map[string]float64{}
	}

	enriched := make([]EnrichedModuleQueueItem, 0, len(q.Queue))
	aggNeeds := map[string]float64{}
	aggOrder := []string{}
	planOps := make([]PlanOperator, 0, len(q.Queue))
	hasModuleData := len(catalog) > 0

	for _, item := range q.Queue {
		cat := catalog[item.OperatorID]
		var ownedPtr *operBoxOperator
		if o, ok := ownedMap[item.OperatorID]; ok {
			cp := o
			ownedPtr = &cp
		}
		mo, _ := s.buildModuleOperator(item.OperatorID, cat, ownedPtr, hasModuleData)
		var targetMod OperatorModuleInfo
		foundMod := false
		for _, m := range mo.Modules {
			if m.ID == item.ModuleID {
				targetMod = m
				foundMod = true
				break
			}
		}
		if !foundMod {
			targetMod = OperatorModuleInfo{
				ID:        item.ModuleID,
				Name:      item.ModuleID,
				TypeLabel: "模组",
				Locked:    item.CurrentLevel == 0,
				Missions:  []ModuleMissionState{},
				Levels:    []ModuleLevelCost{},
			}
		}
		curLevel := item.CurrentLevel
		if foundMod && targetMod.LevelKnown {
			curLevel = targetMod.CurrentLevel
		}
		item.CurrentLevel = curLevel
		if curLevel > 0 || item.MissionCompleted {
			item.MissionCompleted = true
			item.MissionStatus = "completed"
			item.MissionLastError = ""
			for i := range targetMod.Missions {
				targetMod.Missions[i].Status = "completed"
			}
		} else if len(targetMod.Missions) > 0 && item.MissionStatus == "" {
			item.MissionStatus = "pending"
		}

		mats, lmd, isComplete, progress := calculateModuleMaterials(targetMod.Levels, curLevel, item.TargetLevel, simDepot)
		planMats, _, _, _ := calculateModuleMaterials(targetMod.Levels, curLevel, item.TargetLevel, planDepot)
		for _, pm := range planMats {
			if pm.Needed > 0 && planDepot[pm.ID] > 0 {
				planDepot[pm.ID] = max(planDepot[pm.ID]-pm.Needed, 0)
			}
			if pm.StillNeeded > 0 {
				if _, seen := aggNeeds[pm.ID]; !seen {
					aggOrder = append(aggOrder, pm.ID)
				}
				aggNeeds[pm.ID] += pm.StillNeeded
			}
		}
		calc := materialCalculation{Materials: mats, LMD: lmd, IsComplete: isComplete}
		simDepot = s.annotateCraftableMaterials(&calc, simDepot, database)
		mats = calc.Materials
		if len(targetMod.Levels) > 0 {
			isComplete = calc.IsComplete
			progress = calculateModuleProgress(mats, lmd, isComplete)
		}
		if curLevel >= item.TargetLevel {
			isComplete = true
			progress = 100
		}

		opName := firstText(mo.Name, item.OperatorID)
		var profPtr *string
		if mo.Profession != "" {
			p := mo.Profession
			profPtr = &p
		}
		enriched = append(enriched, EnrichedModuleQueueItem{
			ModuleQueueItem: item,
			Operator:        QueueOperator{ID: item.OperatorID, Name: opName, Rarity: mo.Rarity, Profession: profPtr},
			Module:          targetMod,
			Materials:       mats,
			LMD:             lmd,
			IsComplete:      isComplete,
			Progress:        progress,
		})
		label := fmt.Sprintf("%s·%s模组", opName, targetMod.TypeLabel)
		planOps = append(planOps, PlanOperator{
			ID:           item.ID,
			Name:         label,
			Rarity:       mo.Rarity,
			Profession:   profPtr,
			CurrentElite: float64(curLevel),
			TargetElite:  float64(item.TargetLevel),
			Materials:    mats,
		})
	}

	var plan *TrainingPlan
	if len(enriched) > 0 && database != nil && len(database.Materials) > 0 {
		if len(aggNeeds) == 0 {
			empty := []CalculatedMaterial{}
			p := TrainingPlan{
				Operators:         planOps,
				Materials:         &empty,
				MaterialHierarchy: []MaterialHierarchyNode{},
				SynthesisTree:     []MaterialHierarchyNode{},
				Stages:            []TrainingStage{},
				Warnings:          []string{"所有模组材料已集齐！"},
				Mode:              "all",
			}
			plan = &p
		} else {
			resourceOpen := s.isResourceCollectionOpen(clientType, s.now())
			// Pass planDepot (only top-level direct stock deducted) so synthesis expansion does not double-deduct sub-materials.
			p := s.buildPlanFromNeeds(planOps, aggNeeds, aggOrder, planDepot, depot, database, "all", clientType, resourceOpen)
			plan = &p
		}
	}

	res := ModuleQueueResult{
		Queue:       enriched,
		Settings:    q.Settings,
		LastUpdated: q.LastUpdated,
		Plan:        plan,
	}
	if cfg, cfgErr := s.loadAutomationConfig(); cfgErr == nil {
		cnt := countModuleSmartStages(cfg)
		if cnt > 0 {
			res.SmartStagesSynced = true
			res.SmartStageCount = cnt
		}
	}
	return res, nil
}

func (s *Service) GetModuleQueue() (ModuleQueueResult, error) {
	return s.buildModuleQueueState("")
}

func (s *Service) AddToModuleQueue(req AddModuleQueueRequest) (ModuleQueueResult, error) {
	opID := strings.TrimSpace(req.OperatorID)
	modID := strings.TrimSpace(req.ModuleID)
	if opID == "" || modID == "" {
		return ModuleQueueResult{}, apperrors.Validation("AGENT_VALIDATION_MODULE_REQUIRED", "缺少 operatorId 或 moduleId 参数", nil)
	}
	targetLevel := req.TargetLevel
	if targetLevel < 1 || targetLevel > 3 {
		targetLevel = 3
	}

	catalog := s.loadOperatorModules()
	operBox := s.loadOperBox()
	ownedOps := operBox.ownedOperators()
	var ownedPtr *operBoxOperator
	for _, op := range ownedOps {
		if op.ID == opID {
			cp := op
			ownedPtr = &cp
			break
		}
	}
	if ownedPtr == nil && len(ownedOps) > 0 {
		return ModuleQueueResult{}, apperrors.Validation("AGENT_MODULE_UNOWNED", "尚未拥有该干员，无法加入模组队列", map[string]any{"operatorId": opID})
	}
	curLevel := 0
	requiredElite := 2
	if mo, ok := s.buildModuleOperator(opID, catalog[opID], ownedPtr, len(catalog) > 0); ok {
		for _, m := range mo.Modules {
			if m.ID == modID {
				curLevel = m.CurrentLevel
				requiredElite = max(m.UnlockEvolvePhase, 2)
				break
			}
		}
		if ownedPtr != nil && int(mo.CurrentElite) < requiredElite {
			return ModuleQueueResult{}, apperrors.Validation("AGENT_MODULE_NOT_ELITE2", "该干员尚未精二，无法解锁模组", map[string]any{"currentElite": mo.CurrentElite, "requiredElite": requiredElite})
		}
	}
	if curLevel >= targetLevel {
		return ModuleQueueResult{}, apperrors.Validation("AGENT_MODULE_ALREADY_REACHED", "该模组已达到目标等级", map[string]any{"currentLevel": curLevel, "targetLevel": targetLevel})
	}

	id := moduleQueueItemID(opID, modID)
	s.mu.Lock()
	q, err := s.loadModuleQueue()
	if err != nil {
		s.mu.Unlock()
		return ModuleQueueResult{}, err
	}
	updated := false
	for i := range q.Queue {
		if q.Queue[i].ID == id {
			q.Queue[i].CurrentLevel = curLevel
			q.Queue[i].TargetLevel = targetLevel
			updated = true
			break
		}
	}
	if !updated {
		q.Queue = append(q.Queue, ModuleQueueItem{
			ID:           id,
			OperatorID:   opID,
			ModuleID:     modID,
			CurrentLevel: curLevel,
			TargetLevel:  targetLevel,
			Priority:     len(q.Queue) + 1,
			AddedAt:      s.nowISO(),
		})
	}
	saveErr := s.saveModuleQueue(q)
	s.mu.Unlock()
	if saveErr != nil {
		return ModuleQueueResult{}, saveErr
	}
	s.syncModuleQueueToSmartStages()
	return s.GetModuleQueue()
}

func (s *Service) UpdateModuleQueueTarget(id string, targetLevel int) (ModuleQueueResult, error) {
	id = strings.TrimSpace(id)
	if id == "" || targetLevel < 1 || targetLevel > 3 {
		return ModuleQueueResult{}, apperrors.Validation("AGENT_VALIDATION_MODULE_TARGET", "目标等级必须为 1–3", nil)
	}
	s.mu.Lock()
	q, err := s.loadModuleQueue()
	if err != nil {
		s.mu.Unlock()
		return ModuleQueueResult{}, err
	}
	found := false
	for i := range q.Queue {
		if q.Queue[i].ID == id {
			if targetLevel <= q.Queue[i].CurrentLevel {
				s.mu.Unlock()
				return ModuleQueueResult{}, apperrors.Validation("AGENT_MODULE_ALREADY_REACHED", "目标等级必须高于当前模组等级", nil)
			}
			q.Queue[i].TargetLevel = targetLevel
			found = true
			break
		}
	}
	if !found {
		s.mu.Unlock()
		return ModuleQueueResult{}, apperrors.NotFound("AGENT_MODULE_ITEM_NOT_FOUND", "模组队列中不存在该目标", map[string]any{"id": id})
	}
	saveErr := s.saveModuleQueue(q)
	s.mu.Unlock()
	if saveErr != nil {
		return ModuleQueueResult{}, saveErr
	}
	s.syncModuleQueueToSmartStages()
	return s.GetModuleQueue()
}

func (s *Service) RemoveFromModuleQueue(id string) (ModuleQueueResult, error) {
	id = strings.TrimSpace(id)
	s.mu.Lock()
	q, err := s.loadModuleQueue()
	if err != nil {
		s.mu.Unlock()
		return ModuleQueueResult{}, err
	}
	next := make([]ModuleQueueItem, 0, len(q.Queue))
	for _, it := range q.Queue {
		if it.ID == id {
			continue
		}
		it.Priority = len(next) + 1
		next = append(next, it)
	}
	q.Queue = next
	saveErr := s.saveModuleQueue(q)
	s.mu.Unlock()
	if saveErr != nil {
		return ModuleQueueResult{}, saveErr
	}
	s.syncModuleQueueToSmartStages()
	return s.GetModuleQueue()
}

func (s *Service) ReorderModuleQueue(ids []string) (ModuleQueueResult, error) {
	s.mu.Lock()
	q, err := s.loadModuleQueue()
	if err != nil {
		s.mu.Unlock()
		return ModuleQueueResult{}, err
	}
	byID := make(map[string]ModuleQueueItem, len(q.Queue))
	for _, it := range q.Queue {
		byID[it.ID] = it
	}
	next := make([]ModuleQueueItem, 0, len(q.Queue))
	seen := map[string]bool{}
	for _, id := range ids {
		if it, ok := byID[id]; ok && !seen[id] {
			seen[id] = true
			it.Priority = len(next) + 1
			next = append(next, it)
		}
	}
	for _, it := range q.Queue {
		if !seen[it.ID] {
			it.Priority = len(next) + 1
			next = append(next, it)
		}
	}
	q.Queue = next
	saveErr := s.saveModuleQueue(q)
	s.mu.Unlock()
	if saveErr != nil {
		return ModuleQueueResult{}, saveErr
	}
	s.syncModuleQueueToSmartStages()
	return s.GetModuleQueue()
}

func (s *Service) UpdateModuleSettings(overrides map[string]any) (TrainingSettings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	q, err := s.loadModuleQueue()
	if err != nil {
		return nil, err
	}
	merged := maps.Clone(q.Settings)
	maps.Copy(merged, overrides)
	q.Settings = normalizeTrainingSettings(merged)
	if err := s.saveModuleQueue(q); err != nil {
		return nil, err
	}
	return q.Settings, nil
}

// syncModuleQueueToSmartStages reconciles auto-managed module material farming
// stages (tagged smartSource="module") in automation-tasks.json without
// touching pinned, elite smart, mastery smart, or normal stages.
func (s *Service) syncModuleQueueToSmartStages() {
	state, err := s.buildModuleQueueState("")
	if err != nil {
		s.logger.Error("计算模组刷取计划失败", "error", err)
		return
	}
	var applicable []TrainingStage
	var labels []string
	if state.Plan != nil {
		applicable = getApplicableStages(*state.Plan)
		for _, op := range state.Plan.Operators {
			if name := strings.TrimSpace(op.Name); name != "" && !slices.Contains(labels, name) {
				labels = append(labels, name)
			}
		}
	}
	if err := s.writeModuleSmartStages(applicable, labels); err != nil {
		s.logger.Error("同步模组自动刷取关卡失败", "error", err)
	}
}

func (s *Service) writeModuleSmartStages(applicable []TrainingStage, labels []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cfg, err := s.loadAutomationConfig()
	if err != nil {
		return err
	}
	taskFlow := jsval.Array(cfg["taskFlow"])
	var fightTask map[string]any
	for _, raw := range taskFlow {
		if t := jsval.Record(raw); t != nil && t["commandId"] == "fight" {
			fightTask = t
			break
		}
	}
	if fightTask == nil {
		if len(applicable) == 0 {
			return nil
		}
		fightTask = map[string]any{
			"id": fmt.Sprintf("fight-%d", s.now().UnixMilli()), "name": "理智作战", "description": "自动刷关卡消耗理智",
			"commandId": "fight", "enabled": true,
			"params": map[string]any{"stage": "1-7", "stages": []any{}, "medicine": float64(0), "expiringMedicine": 0, "stone": float64(0), "series": 0},
		}
		taskFlow = append(taskFlow, fightTask)
		cfg["taskFlow"] = taskFlow
	}
	curParams := jsval.Record(fightTask["params"])
	if curParams == nil {
		curParams = map[string]any{}
	}
	var pinned, eliteSmart, masterySmart, existingModuleSmart, normal []any
	for _, raw := range jsval.Array(curParams["stages"]) {
		r := jsval.Record(raw)
		switch {
		case r != nil && jsval.Truthy(r["pinned"]):
			pinned = append(pinned, raw)
		case isModuleSmartStage(r):
			existingModuleSmart = append(existingModuleSmart, raw)
		case isMasterySmartStage(r):
			masterySmart = append(masterySmart, raw)
		case isEliteSmartStage(r):
			eliteSmart = append(eliteSmart, raw)
		default:
			normal = append(normal, raw)
		}
	}
	if len(applicable) == 0 && len(existingModuleSmart) == 0 {
		return nil
	}
	moduleSmart := make([]any, 0, len(applicable))
	for _, st := range applicable {
		times := stageTimes(st)
		moduleSmart = append(moduleSmart, map[string]any{
			"stage":             st.Stage,
			"times":             jsval.StringOrNullish(times),
			"smart":             true,
			"smartSource":       "module",
			"trainingOperators": labels,
		})
	}
	newStages := make([]any, 0, len(pinned)+len(eliteSmart)+len(masterySmart)+len(moduleSmart)+len(normal))
	newStages = append(newStages, pinned...)
	newStages = append(newStages, eliteSmart...)
	newStages = append(newStages, masterySmart...)
	newStages = append(newStages, moduleSmart...)
	newStages = append(newStages, normal...)
	nextParams := maps.Clone(curParams)
	nextParams["stages"] = newStages
	fightTask["params"] = nextParams
	cfg["taskFlow"] = taskFlow
	return jsonstore.Write(s.automationTaskPath(), cfg, true)
}

// RefreshModuleSmartStages syncs module queue current levels from operbox,
// prunes completed targets, and refreshes smartSource="module" stages.
func (s *Service) RefreshModuleSmartStages() error {
	s.mu.Lock()
	q, err := s.loadModuleQueue()
	if err != nil {
		s.mu.Unlock()
		return err
	}
	if len(q.Queue) == 0 {
		s.mu.Unlock()
		return s.writeModuleSmartStages(nil, nil)
	}
	operBox := s.loadOperBox()
	catalog := s.loadOperatorModules()
	ownedMap := make(map[string]operBoxOperator, len(operBox.ownedOperators()))
	for _, op := range operBox.ownedOperators() {
		ownedMap[op.ID] = op
	}
	changed := false
	next := make([]ModuleQueueItem, 0, len(q.Queue))
	for _, it := range q.Queue {
		if o, ok := ownedMap[it.OperatorID]; ok {
			cp := o
			if mo, okMod := s.buildModuleOperator(it.OperatorID, catalog[it.OperatorID], &cp, len(catalog) > 0); okMod {
				for _, m := range mo.Modules {
					if m.ID == it.ModuleID && m.LevelKnown {
						if it.CurrentLevel != m.CurrentLevel {
							it.CurrentLevel = m.CurrentLevel
							changed = true
						}
						break
					}
				}
			}
		}
		if it.CurrentLevel >= it.TargetLevel {
			changed = true
			s.logger.Info("干员模组已达到目标等级，已自动移出模组队列", "id", it.ID, "currentLevel", it.CurrentLevel, "targetLevel", it.TargetLevel)
			continue
		}
		it.Priority = len(next) + 1
		next = append(next, it)
	}
	if changed {
		q.Queue = next
		if saveErr := s.saveModuleQueue(q); saveErr != nil {
			s.mu.Unlock()
			return saveErr
		}
	}
	s.mu.Unlock()
	s.syncModuleQueueToSmartStages()
	return nil
}

func countModuleSmartStages(cfg map[string]any) int {
	n := 0
	for _, raw := range jsval.Array(cfg["taskFlow"]) {
		if task := jsval.Record(raw); task != nil && task["commandId"] == "fight" {
			for _, stRaw := range jsval.Array(jsval.Record(task["params"])["stages"]) {
				if st := jsval.Record(stRaw); isModuleSmartStage(st) {
					n++
				}
			}
		}
	}
	return n
}

var moduleMissionLoopPattern = regexp.MustCompile(`完成\s*(\d+)\s*次战斗`)

// InferModuleMissionLoopTimes extracts the required battle count from unlock mission descriptions.
func InferModuleMissionLoopTimes(missions []ModuleMissionState) int {
	times := 1
	for _, ms := range missions {
		if m := moduleMissionLoopPattern.FindStringSubmatch(ms.Desc); len(m) == 2 {
			if n, err := strconv.Atoi(m[1]); err == nil && n > times && n <= 20 {
				times = n
			}
		}
	}
	return times
}

// PendingModuleMissions returns Lv.0 module queue items whose unlock missions have not yet completed,
// along with whether automatic mission execution is enabled in module queue settings.
func (s *Service) PendingModuleMissions() ([]EnrichedModuleQueueItem, bool) {
	state, err := s.GetModuleQueue()
	if err != nil {
		return nil, false
	}
	enabled := true
	if v, ok := state.Settings["autoRunMission"].(bool); ok {
		enabled = v
	}
	if !enabled {
		return nil, false
	}
	pending := make([]EnrichedModuleQueueItem, 0, len(state.Queue))
	for _, item := range state.Queue {
		if item.CurrentLevel > 0 || item.MissionCompleted || len(item.Module.Missions) == 0 {
			continue
		}
		pending = append(pending, item)
	}
	return pending, true
}

// RecordModuleMissionOutcome persists automatic unlock mission execution state for a queue item.
func (s *Service) RecordModuleMissionOutcome(id string, completed bool, copilotURI, errMsg string) error {
	id = strings.TrimSpace(id)
	if id == "" {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	q, err := s.loadModuleQueue()
	if err != nil {
		return err
	}
	changed := false
	for i := range q.Queue {
		if q.Queue[i].ID != id {
			continue
		}
		if completed {
			q.Queue[i].MissionCompleted = true
			q.Queue[i].MissionStatus = "completed"
			q.Queue[i].MissionLastError = ""
		} else {
			q.Queue[i].MissionStatus = "failed"
			q.Queue[i].MissionLastError = strings.TrimSpace(errMsg)
		}
		if uri := strings.TrimSpace(copilotURI); uri != "" {
			q.Queue[i].MissionCopilotURI = uri
		}
		changed = true
		break
	}
	if !changed {
		return nil
	}
	return s.saveModuleQueue(q)
}
