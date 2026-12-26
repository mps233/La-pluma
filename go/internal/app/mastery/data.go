package mastery

import (
	"log/slog"
	"maps"
	"math"
	"net/http"
	"net/url"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/domain/snapshot"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

const (
	defaultClientType  = "Official"
	minimumCLIVersion  = "0.7.8"
	minimumCoreVersion = "6.21.4"
	skillIconBaseURL   = "https://web.hycdn.cn/arknights/game/assets/char_skill"
)

var (
	clientTypeNames = map[string]string{"official": "Official", "bilibili": "Bilibili", "txwy": "txwy", "yostaren": "YostarEN", "yostarjp": "YostarJP", "yostarkr": "YostarKR"}
	roleNames       = map[string]string{"PIONEER": "Pioneer", "WARRIOR": "Warrior", "SNIPER": "Sniper", "TANK": "Tank", "MEDIC": "Medic", "SUPPORT": "Support", "CASTER": "Caster", "SPECIAL": "Special"}
)

type DataOptions struct {
	Paths        config.Paths
	Logger       *slog.Logger
	Now          func() time.Time
	Material     *MaterialDatabase
	SkillMastery SkillMasteryProvider
}

type DataService struct {
	paths            config.Paths
	logger           *slog.Logger
	now              func() time.Time
	materialOverride *MaterialDatabase
	skillMastery     SkillMasteryProvider
}

type BattleRecord struct{ Name, NameEN, NameJP, NameKR, NameTW *string }
type MaterialItem struct{ Name, IconID string }
type MaterialDatabase struct {
	Items   map[string]MaterialItem
	Recipes map[string]map[string]float64
}

type CatalogOptions struct {
	ClientType, Search string
	Rarity             *int
	Status             MasteryCandidateStatus
	Limit              int
}

type OperatorDetailOptions struct {
	ClientType    string
	DeclaredLevel int
}

type operBoxOperator struct {
	ID, Name             string
	Rarity, Elite, Level *float64
	OwnTrue, OwnNotFalse bool
	Skills               map[string]int
}

type operBoxFile struct {
	Data, AllOpers []operBoxOperator
	Timestamp      *string
}

type depotFile struct {
	Items     map[string]float64
	Timestamp *string
}

func NewDataService(o DataOptions) *DataService {
	s := &DataService{paths: o.Paths, logger: slog.Default(), now: func() time.Time { return time.Now().UTC() }, materialOverride: o.Material, skillMastery: o.SkillMastery}
	if o.Logger != nil {
		s.logger = o.Logger
	}
	if o.Now != nil {
		s.now = o.Now
	}
	return s
}

func (s *DataService) MasteryDataPath() string {
	return filepath.Join(s.paths.DataDir, "operator-mastery.json")
}
func (s *DataService) OperBoxPath() string { return s.paths.OperBoxPath() }
func (s *DataService) DepotPath() string   { return s.paths.DepotPath() }

func NormalizeMasteryData(raw any) *MasteryDataFile {
	rec := jsval.Record(raw)
	ops := jsval.Record(rec["operators"])
	if ops == nil {
		return nil
	}
	normalized := make(map[string]OperatorMastery, len(ops))
	for id, rawOp := range ops {
		op := jsval.Record(rawOp)
		if op == nil {
			continue
		}
		if _, ok := op["id"].(string); !ok {
			continue
		}
		var skills []OperatorSkill
		for _, rawSk := range jsval.Array(op["skills"]) {
			sk := jsval.Record(rawSk)
			skID, ok := sk["skillId"].(string)
			idx, idxOK := jsval.FiniteNumberOrNull(sk["index"])
			if !ok || !idxOK || idx < 1 {
				continue
			}
			var levels []MasteryLevel
			for _, rawLvl := range jsval.Array(sk["mastery"]) {
				lvl := jsval.Record(rawLvl)
				lvlNum, ok := jsval.FiniteNumberOrNull(lvl["level"])
				if !ok || lvlNum < 1 {
					continue
				}
				mats := []MasteryMaterial{}
				for _, rawMat := range jsval.Array(lvl["materials"]) {
					m := jsval.Record(rawMat)
					cnt, ok := jsval.FiniteNumberOrNull(m["count"])
					if m == nil || m["id"] == nil || !ok || cnt <= 0 {
						continue
					}
					mid := jsval.StringOrNullish(m["id"])
					mats = append(mats, MasteryMaterial{ID: mid, Name: nonEmptyStr(jsval.Text(m["name"]), mid), Count: cnt})
				}
				entry := MasteryLevel{Level: lvlNum, Materials: mats}
				if u := jsval.Record(lvl["unlock"]); u != nil {
					entry.Unlock = &MasteryUnlock{Phase: optStr(u, "phase"), Level: optPresentNum(u, "level")}
				}
				levels = append(levels, entry)
			}
			var levelDetails []SkillDetailLevel
			for _, rawDet := range jsval.Array(sk["levelDetails"]) {
				det := jsval.Record(rawDet)
				if det == nil {
					continue
				}
				ml, mlOK := jsval.FiniteNumberOrNull(det["masteryLevel"])
				if !mlOK || ml < 0 || ml > 3 {
					continue
				}
				spCost, _ := jsval.FiniteNumberOrNull(det["spCost"])
				initSp, _ := jsval.FiniteNumberOrNull(det["initSp"])
				dur, _ := jsval.FiniteNumberOrNull(det["duration"])
				maxCharge, _ := jsval.FiniteNumberOrNull(det["maxChargeTime"])
				levelDetails = append(levelDetails, SkillDetailLevel{
					MasteryLevel:  int(ml),
					Description:   jsval.Text(det["description"]),
					SpCost:        int(spCost),
					InitSp:        int(initSp),
					Duration:      dur,
					MaxChargeTime: int(maxCharge),
				})
			}
			if len(levels) > 0 {
				skills = append(skills, OperatorSkill{
					Index: idx, SkillID: skID, Name: nonEmptyStr(jsval.Text(sk["name"]), skID), IconID: optStr(sk, "iconId"),
					SpType: jsval.Text(sk["spType"]), SkillType: jsval.Text(sk["skillType"]), LevelDetails: levelDetails,
					Mastery: levels,
				})
			}
		}
		if len(skills) == 0 {
			continue
		}
		prof, ok := op["profession"].(string)
		if !ok {
			prof = "未知"
		}
		profID, ok := op["professionId"].(string)
		if !ok {
			profID = "UNKNOWN"
		}
		rarity, _ := jsval.FiniteNumberOrNull(op["rarity"])
		normalized[id] = OperatorMastery{ID: id, Name: nonEmptyStr(jsval.Text(op["name"]), id), Rarity: rarity, Profession: prof, ProfessionID: profID, Skills: skills}
	}
	meta := jsval.Record(rec["metadata"])
	if meta == nil {
		meta = map[string]any{}
	}
	return &MasteryDataFile{Operators: normalized, Metadata: meta}
}

func (s *DataService) LoadMasteryData() (*MasteryDataFile, error) {
	path := s.MasteryDataPath()
	raw, err := jsonstore.Read(path, nil)
	if err != nil {
		return nil, dataUnavailableErr(path, err)
	}
	norm := NormalizeMasteryData(raw)
	if norm == nil {
		return nil, apperrors.WithStatus("AGENT_MASTERY_DATA_MISSING", "专精数据不可用，请重新安装或更新应用后重试", http.StatusServiceUnavailable, true, map[string]any{"path": path})
	}
	return norm, nil
}

func (s *DataService) loadOperBox() (*operBoxFile, error) {
	path := s.OperBoxPath()
	val, err := jsonstore.Read(path, map[string]any{})
	if err != nil {
		return nil, dataUnavailableErr(path, err)
	}
	doc, err := snapshot.DecodeOperBox(val)
	if err != nil {
		return nil, dataUnavailableErr(path, err)
	}
	res := &operBoxFile{}
	for _, raw := range doc.Data {
		r := jsval.Record(raw)
		id, ok := r["id"].(string)
		if !ok {
			continue
		}
		ownRaw, hasOwn := r["own"]
		var skills map[string]int
		if rawSkills, ok := r["skills"].([]any); ok && len(rawSkills) > 0 {
			skills = make(map[string]int, len(rawSkills))
			for _, rawSkill := range rawSkills {
				sr := jsval.Record(rawSkill)
				sid := jsval.Text(sr["id"])
				if sid == "" {
					continue
				}
				lvl := 0
				if v, ok := jsval.FiniteNumberOrNull(sr["level"]); ok {
					lvl = int(v)
				} else if v, ok := jsval.FiniteNumberOrNull(sr["specializeLevel"]); ok {
					lvl = int(v)
				}
				skills[sid] = min(max(lvl, 0), 3)
			}
		}
		res.Data = append(res.Data, operBoxOperator{
			ID: id, Name: jsval.Text(r["name"]), Rarity: optPresentNum(r, "rarity"), Elite: optPresentNum(r, "elite"), Level: optPresentNum(r, "level"),
			OwnTrue: hasOwn && ownRaw == true, OwnNotFalse: !(hasOwn && ownRaw == false), Skills: skills,
		})
	}
	for _, e := range doc.AllOpers {
		if e.ID != "" {
			r := e.Rarity
			res.AllOpers = append(res.AllOpers, operBoxOperator{ID: e.ID, Name: e.Name, Rarity: &r, OwnTrue: e.Own, OwnNotFalse: e.Own})
		}
	}
	if doc.Timestamp != "" {
		ts := doc.Timestamp
		res.Timestamp = &ts
	}
	return res, nil
}

func (s *DataService) loadDepot() (*depotFile, error) {
	path := s.DepotPath()
	val, err := jsonstore.Read(path, map[string]any{})
	if err != nil {
		return nil, dataUnavailableErr(path, err)
	}
	doc, err := snapshot.DecodeDepot(val)
	if err != nil {
		return nil, dataUnavailableErr(path, err)
	}
	res := &depotFile{Items: map[string]float64{}}
	for _, it := range doc.Items {
		if it.ID != "" {
			res.Items[it.ID] = numberOr(it.Count, 0)
		}
	}
	if doc.Timestamp != "" {
		ts := doc.Timestamp
		res.Timestamp = &ts
	}
	return res, nil
}

func (s *DataService) loadBattleData() map[string]*BattleRecord {
	val, err := jsonstore.Read(filepath.Join(s.paths.MaaDataDir, "resource", "battle_data.json"), map[string]any{})
	chars := jsval.Record(jsval.Record(val)["chars"])
	if err != nil || chars == nil {
		return map[string]*BattleRecord{}
	}
	out := make(map[string]*BattleRecord, len(chars))
	for id, raw := range chars {
		e := jsval.Record(raw)
		out[id] = &BattleRecord{Name: optStr(e, "name"), NameEN: optStr(e, "name_en"), NameJP: optStr(e, "name_jp"), NameKR: optStr(e, "name_kr"), NameTW: optStr(e, "name_tw")}
	}
	return out
}

func (s *DataService) loadMaterialDatabase() *MaterialDatabase {
	if s.materialOverride != nil {
		return s.materialOverride
	}
	dir := filepath.Join(s.paths.MaaDataDir, "resource")
	idxVal, err := jsonstore.Read(filepath.Join(dir, "item_index.json"), map[string]any{})
	db := &MaterialDatabase{Items: map[string]MaterialItem{}, Recipes: map[string]map[string]float64{}}
	index := jsval.Record(idxVal)
	if err != nil || index == nil {
		return db
	}
	tblVal, _ := jsonstore.Read(filepath.Join(dir, "gamedata", "excel", "item_table.json"), map[string]any{})
	tableItems := jsval.Record(jsval.Record(tblVal)["items"])
	for id, raw := range index {
		it, ti := jsval.Record(raw), jsval.Record(tableItems[id])
		db.Items[id] = MaterialItem{
			Name:   nonEmptyStr(jsval.Text(it["name"]), jsval.Text(ti["name"]), "物品_"+id),
			IconID: nonEmptyStr(jsval.Text(ti["iconId"]), id),
		}
		if formula := jsval.Record(it["formula"]); len(formula) > 0 {
			recipe := make(map[string]float64, len(formula))
			for subID, cnt := range formula {
				if v, ok := jsval.FiniteNumber(cnt); ok && v > 0 {
					recipe[subID] = v
				}
			}
			if len(recipe) > 0 {
				db.Recipes[id] = recipe
			}
		}
	}
	return db
}

func BattleName(rec *BattleRecord, clientType string) (*string, error) {
	if rec == nil {
		return nil, nil
	}
	ct, err := normalizeClientType(clientType)
	if err != nil {
		return nil, err
	}
	var v *string
	switch ct {
	case "txwy":
		v = firstPtr(rec.NameTW, rec.Name)
	case "YostarEN":
		v = firstPtr(rec.NameEN, rec.Name)
	case "YostarJP":
		v = firstPtr(rec.NameJP, rec.Name)
	case "YostarKR":
		v = firstPtr(rec.NameKR, rec.Name)
	default:
		v = rec.Name
	}
	if v == nil || *v == "" {
		return nil, nil
	}
	return v, nil
}

type ownedState struct {
	name                   string
	rarity, elite, level   float64
	owned, ownedStateKnown bool
}

func resolveOwnedState(op OperatorMastery, operBox *operBoxFile, battleChars map[string]*BattleRecord, clientType string) (ownedState, error) {
	details := make(map[string]operBoxOperator, len(operBox.Data))
	ownedIDs := map[string]bool{}
	for _, o := range operBox.Data {
		details[o.ID] = o
		if o.OwnNotFalse {
			ownedIDs[o.ID] = true
		}
	}
	for _, o := range operBox.AllOpers {
		if o.OwnTrue {
			ownedIDs[o.ID] = true
		}
	}
	return resolveOwnedFromMaps(op, details, ownedIDs, battleChars, clientType)
}

func resolveOwnedFromMaps(op OperatorMastery, details map[string]operBoxOperator, ownedIDs map[string]bool, battleChars map[string]*BattleRecord, clientType string) (ownedState, error) {
	detail, hasDetail := details[op.ID]
	ownedFlag := ownedIDs[op.ID]
	st := ownedState{name: op.Name, rarity: op.Rarity, owned: ownedFlag, ownedStateKnown: hasDetail || !ownedFlag}
	if hasDetail {
		if detail.Elite != nil {
			st.elite = *detail.Elite
		}
		if detail.Level != nil {
			st.level = *detail.Level
		}
		if detail.Rarity != nil && *detail.Rarity != 0 {
			st.rarity = *detail.Rarity
		}
	}
	bn, err := BattleName(battleChars[op.ID], clientType)
	if err != nil {
		return st, err
	}
	if bn != nil && *bn != "" {
		st.name = *bn
	} else if hasDetail && detail.Name != "" {
		st.name = detail.Name
	}
	return st, nil
}

func (s *DataService) loadSklandSkillLevels() map[string]map[string]int {
	if s.skillMastery == nil {
		return nil
	}
	return s.skillMastery.SkillMasteryLevels()
}

func resolveSkillLevels(opID string, details map[string]operBoxOperator, sklandLevels map[string]map[string]int) map[string]int {
	if sklandLevels != nil {
		if m := sklandLevels[opID]; len(m) > 0 {
			return m
		}
	}
	if d, ok := details[opID]; ok && len(d.Skills) > 0 {
		return d.Skills
	}
	return nil
}

func buildSkillSummaries(skills []OperatorSkill, known map[string]int) []MasterySkillSummary {
	out := make([]MasterySkillSummary, 0, len(skills))
	for _, sk := range skills {
		var cm *int
		if known != nil {
			if lvl, ok := known[sk.SkillID]; ok {
				v := min(max(lvl, 0), 3)
				cm = &v
			}
		}
		out = append(out, MasterySkillSummary{
			Index:          int(sk.Index),
			SkillID:        sk.SkillID,
			Name:           sk.Name,
			IconID:         sk.IconID,
			CurrentMastery: cm,
		})
	}
	return out
}

func (s *DataService) GetCandidates(options CatalogOptions) (MasteryCandidateList, error) {
	masteryData, err := s.LoadMasteryData()
	if err != nil {
		return MasteryCandidateList{}, err
	}
	operBox, err := s.loadOperBox()
	if err != nil {
		return MasteryCandidateList{}, err
	}
	clientType, err := normalizeClientType(options.ClientType)
	if err != nil {
		return MasteryCandidateList{}, err
	}
	battleChars := s.loadBattleData()
	sklandLevels := s.loadSklandSkillLevels()
	details, ownedIDs := make(map[string]operBoxOperator, len(operBox.Data)), map[string]bool{}
	for _, o := range operBox.Data {
		details[o.ID] = o
		if o.OwnNotFalse {
			ownedIDs[o.ID] = true
		}
	}
	for _, o := range operBox.AllOpers {
		if o.OwnTrue {
			ownedIDs[o.ID] = true
		}
	}
	search := strings.ToLower(strings.TrimSpace(options.Search))
	status := options.Status
	if status == "" {
		status = CandidateStatusAll
	}
	limit := 500
	if options.Limit != 0 {
		limit = min(max(options.Limit, 1), 1000)
	}
	candidates := make([]MasteryCandidate, 0, len(masteryData.Operators))
	for _, op := range masteryData.Operators {
		st, _ := resolveOwnedFromMaps(op, details, ownedIDs, battleChars, clientType)
		var reason *string
		switch {
		case !st.owned:
			r := "unowned"
			reason = &r
		case !st.ownedStateKnown:
			r := "state_unknown"
			reason = &r
		case st.elite < 2:
			r := "not_elite2"
			reason = &r
		case len(op.Skills) == 0:
			r := "no_skills"
			reason = &r
		}
		cand := MasteryCandidate{
			ID: op.ID, Name: st.name, Rarity: st.rarity, Profession: op.Profession, ProfessionID: op.ProfessionID,
			CurrentElite: st.elite, CurrentLevel: st.level, Owned: st.owned, OwnedStateKnown: st.ownedStateKnown,
			SkillCount: len(op.Skills), Skills: buildSkillSummaries(op.Skills, resolveSkillLevels(op.ID, details, sklandLevels)),
			Eligible: reason == nil, DisabledReason: reason,
		}
		if (search != "" && !strings.Contains(strings.ToLower(cand.Name), search) && !strings.Contains(strings.ToLower(cand.ID), search)) ||
			(options.Rarity != nil && *options.Rarity != 0 && cand.Rarity != float64(*options.Rarity)) ||
			(status == CandidateStatusEligible && !cand.Eligible) ||
			(status == CandidateStatusOwned && !cand.Owned) {
			continue
		}
		candidates = append(candidates, cand)
	}
	collator := collate.New(language.Chinese)
	sort.SliceStable(candidates, func(i, j int) bool {
		l, r := candidates[i], candidates[j]
		if l.Eligible != r.Eligible {
			return l.Eligible
		}
		if l.Rarity != r.Rarity {
			return l.Rarity > r.Rarity
		}
		if c := collator.CompareString(l.Name, r.Name); c != 0 {
			return c < 0
		}
		return l.ID < r.ID
	})
	total := len(candidates)
	if limit < total {
		candidates = candidates[:limit]
	}
	return MasteryCandidateList{
		Operators: candidates, Total: total,
		DataFreshness: CandidateFreshness{
			Operbox: FreshnessEntry{Timestamp: operBox.Timestamp, AgeDays: ageDays(operBox.Timestamp, s.now())},
			Mastery: MasteryFreshness{LastUpdated: metadataString(masteryData.Metadata, "lastUpdated")},
		},
	}, nil
}

func canCraftMasteryMaterial(id string, needed float64, depot map[string]float64, recipes map[string]map[string]float64, visiting map[string]bool) bool {
	if math.IsNaN(needed) || math.IsInf(needed, 0) || needed <= 0 {
		return true
	}
	have := depot[id]
	still := max(needed-have, 0)
	if have > 0 {
		depot[id] = max(have-needed, 0)
	}
	if still == 0 {
		return true
	}
	if visiting[id] {
		return false
	}
	recipe := recipes[id]
	if len(recipe) == 0 {
		return false
	}
	visiting[id] = true
	defer delete(visiting, id)
	keys := make([]string, 0, len(recipe))
	for subID := range recipe {
		keys = append(keys, subID)
	}
	sort.Strings(keys)
	for _, subID := range keys {
		mult := recipe[subID]
		if math.IsNaN(mult) || math.IsInf(mult, 0) || mult <= 0 {
			return false
		}
		if !canCraftMasteryMaterial(subID, mult*still, depot, recipes, visiting) {
			return false
		}
	}
	return true
}

func MaterialNodesForLevel(level MasteryLevel, depotItems map[string]float64, db *MaterialDatabase) []MasteryMaterialNode {
	nodes := make([]MasteryMaterialNode, 0, len(level.Materials))
	var simDepot map[string]float64
	if db != nil && len(db.Recipes) > 0 {
		simDepot = maps.Clone(depotItems)
		if simDepot == nil {
			simDepot = map[string]float64{}
		}
		for _, m := range level.Materials {
			if m.Count > 0 && simDepot[m.ID] > 0 {
				simDepot[m.ID] = max(simDepot[m.ID]-m.Count, 0)
			}
		}
	}
	for _, m := range level.Materials {
		var it MaterialItem
		if db != nil {
			it = db.Items[m.ID]
		}
		have := depotItems[m.ID]
		still := math.Max(0, m.Count-have)
		craftable := false
		if still > 0 && simDepot != nil {
			trial := maps.Clone(simDepot)
			if canCraftMasteryMaterial(m.ID, still, trial, db.Recipes, map[string]bool{}) {
				craftable = true
				simDepot = trial
			}
		}
		nodes = append(nodes, MasteryMaterialNode{
			ID: m.ID, Name: nonEmptyStr(it.Name, m.Name), IconID: nonEmptyStr(it.IconID, m.ID),
			Count: m.Count, Have: have, Needed: m.Count, StillNeeded: still, Craftable: craftable,
		})
	}
	return nodes
}

type ItemMaterialEvaluation struct {
	Known           bool
	HasDepot        bool
	DepotTimestamp  string
	NextStepReady   bool
	RemainingNeeded []MasteryMaterial
}

// EvaluateItemMaterials checks an item's next mastery step against depot.json
// (including Workshop recipe synthesis) and aggregates all remaining required
// materials for levels not yet started/confirmed.
func (s *DataService) EvaluateItemMaterials(item MasteryQueueItem) ItemMaterialEvaluation {
	out := ItemMaterialEvaluation{}
	masteryData, err := s.LoadMasteryData()
	if err != nil || masteryData == nil {
		return out
	}
	op, ok := masteryData.Operators[item.OperatorID]
	if !ok {
		return out
	}
	var skill *OperatorSkill
	for i := range op.Skills {
		if int(op.Skills[i].Index) == item.SkillIndex {
			skill = &op.Skills[i]
			break
		}
	}
	if skill == nil {
		return out
	}
	depot, err := s.loadDepot()
	if err != nil || depot == nil {
		return out
	}
	matDB := s.loadMaterialDatabase()
	out.Known = true
	out.HasDepot = len(depot.Items) > 0 || (depot.Timestamp != nil && strings.TrimSpace(*depot.Timestamp) != "")
	out.DepotTimestamp = strings.TrimSpace(derefString(depot.Timestamp))

	nextLevelNum := item.ConfirmedLevel + 1
	if item.Phase == PhaseTraining && item.StartedLevel != nil && *item.StartedLevel > item.ConfirmedLevel {
		nextLevelNum = *item.StartedLevel + 1
	}
	out.NextStepReady = true
	if nextLevelNum <= item.TargetLevel {
		for _, lvl := range skill.Mastery {
			if int(lvl.Level) != nextLevelNum {
				continue
			}
			nodes := MaterialNodesForLevel(lvl, depot.Items, matDB)
			for _, n := range nodes {
				if n.StillNeeded > 0 && !n.Craftable {
					out.NextStepReady = false
					break
				}
			}
			break
		}
	}

	// Aggregate all unstarted mastery levels (skipping any level currently inside
	// the training room since its materials are already consumed in-game).
	baseLevel := item.ConfirmedLevel
	if item.Phase == PhaseTraining && item.StartedLevel != nil && *item.StartedLevel > baseLevel {
		baseLevel = *item.StartedLevel
	}
	totals := map[string]float64{}
	names := map[string]string{}
	order := []string{}
	for _, lvl := range skill.Mastery {
		lv := int(lvl.Level)
		if lv <= baseLevel || lv > item.TargetLevel {
			continue
		}
		for _, m := range lvl.Materials {
			if m.ID == "" || m.Count <= 0 {
				continue
			}
			if _, seen := totals[m.ID]; !seen {
				order = append(order, m.ID)
				name := m.Name
				if matDB != nil && matDB.Items[m.ID].Name != "" {
					name = matDB.Items[m.ID].Name
				}
				names[m.ID] = name
			}
			totals[m.ID] += m.Count
		}
	}
	out.RemainingNeeded = make([]MasteryMaterial, 0, len(order))
	for _, id := range order {
		out.RemainingNeeded = append(out.RemainingNeeded, MasteryMaterial{ID: id, Name: names[id], Count: totals[id]})
	}
	return out
}

func (s *DataService) GetOperatorDetail(operatorID string, options OperatorDetailOptions) (MasteryOperatorDetail, error) {
	masteryData, err := s.LoadMasteryData()
	if err != nil {
		return MasteryOperatorDetail{}, err
	}
	operBox, err := s.loadOperBox()
	if err != nil {
		return MasteryOperatorDetail{}, err
	}
	depot, err := s.loadDepot()
	if err != nil {
		return MasteryOperatorDetail{}, err
	}
	op, ok := masteryData.Operators[operatorID]
	if !ok {
		return MasteryOperatorDetail{}, apperrors.WithStatus("AGENT_MASTERY_OPERATOR_NOT_FOUND", "未找到干员："+operatorID, http.StatusNotFound, false, map[string]any{"operatorId": operatorID})
	}
	clientType, err := normalizeClientType(options.ClientType)
	if err != nil {
		return MasteryOperatorDetail{}, err
	}
	battleChars, matDB := s.loadBattleData(), s.loadMaterialDatabase()
	st, err := resolveOwnedState(op, operBox, battleChars, clientType)
	if err != nil {
		return MasteryOperatorDetail{}, err
	}
	maaName := op.Name
	if rec := battleChars[operatorID]; rec != nil && rec.Name != nil && *rec.Name != "" {
		maaName = *rec.Name
	}
	declared := min(max(options.DeclaredLevel, 0), 3)
	detailsByID := make(map[string]operBoxOperator, len(operBox.Data))
	for _, o := range operBox.Data {
		detailsByID[o.ID] = o
	}
	knownSkillLevels := resolveSkillLevels(operatorID, detailsByID, s.loadSklandSkillLevels())
	skills := make([]MasterySkillDetail, 0, len(op.Skills))
	for _, sk := range op.Skills {
		levels := make([]MasteryLevelDetail, 0, len(sk.Mastery))
		for _, lvl := range sk.Mastery {
			levels = append(levels, MasteryLevelDetail{Level: lvl.Level, Materials: lvl.Materials, Unlock: lvl.Unlock, MaterialNodes: MaterialNodesForLevel(lvl, depot.Items, matDB)})
		}
		var cm *int
		if knownSkillLevels != nil {
			if lvl, ok := knownSkillLevels[sk.SkillID]; ok {
				v := min(max(lvl, 0), 3)
				cm = &v
			}
		}
		var nextLvl *MasteryLevelDetail
		nextNodes := []MasteryMaterialNode{}
		for i := range levels {
			if levels[i].Level == float64(declared+1) {
				nextLvl = &levels[i]
				nextNodes = levels[i].MaterialNodes
				break
			}
		}
		iconKey := nonEmptyStr(derefString(sk.IconID), sk.SkillID)
		iconURL := ""
		if iconKey != "" {
			iconURL = skillIconBaseURL + "/" + url.PathEscape(iconKey) + ".png"
		}
		skills = append(skills, MasterySkillDetail{
			Index: sk.Index, SkillID: sk.SkillID, Name: sk.Name, IconID: sk.IconID, IconURL: iconURL,
			SpType: sk.SpType, SkillType: sk.SkillType, LevelDetails: sk.LevelDetails, CurrentMastery: cm,
			Mastery: sk.Mastery, Levels: levels, NextLevel: nextLvl, NextMaterialNodes: nextNodes,
		})
	}
	return MasteryOperatorDetail{
		ID: op.ID, Name: st.name, NameForMaa: maaName, Role: roleFromProfession(op.ProfessionID),
		Rarity: st.rarity, Profession: op.Profession, ProfessionID: op.ProfessionID,
		CurrentElite: st.elite, CurrentLevel: st.level, Owned: st.owned, OwnedStateKnown: st.ownedStateKnown,
		Skills: skills, ClientType: clientType,
		DataFreshness: DetailFreshness{
			Operbox: FreshnessEntry{Timestamp: operBox.Timestamp, AgeDays: ageDays(operBox.Timestamp, s.now())},
			Depot:   FreshnessEntry{Timestamp: depot.Timestamp, AgeDays: ageDays(depot.Timestamp, s.now())},
			Mastery: MasteryFreshness{LastUpdated: metadataString(masteryData.Metadata, "lastUpdated")},
		},
	}, nil
}

func (s *DataService) Preflight(clientType string) (MasteryDataPreflight, error) {
	ct, err := normalizeClientType(clientType)
	if err != nil {
		return MasteryDataPreflight{}, err
	}
	var masteryErr *string
	opCount := 0
	if data, err := s.LoadMasteryData(); err != nil {
		msg := errorMessage(err)
		masteryErr = &msg
	} else {
		opCount = len(data.Operators)
	}
	return MasteryDataPreflight{
		Supported: masteryErr == nil, ClientType: ct, MinimumMaaCliVersion: minimumCLIVersion, MinimumMaaCoreVersion: minimumCoreVersion,
		MasteryData: MasteryDataPreflightDetails{Available: masteryErr == nil, OperatorCount: opCount, Error: masteryErr},
	}, nil
}

// --- Shared Value & Parsing Helpers ---

func normalizeClientType(v string) (string, error) {
	k := strings.ToLower(strings.TrimSpace(v))
	if k == "" {
		return defaultClientType, nil
	}
	if n, ok := clientTypeNames[k]; ok {
		return n, nil
	}
	return "", apperrors.WithStatus("MAA_CLIENT_TYPE_INVALID", "不支持的客户端类型: "+v, 400, false, map[string]any{"clientType": v})
}

func roleFromProfession(profID string) *string {
	if r, ok := roleNames[strings.ToUpper(profID)]; ok {
		return &r
	}
	return nil
}

func parseTimestamp(v string) (time.Time, bool) {
	for _, layout := range []string{time.RFC3339Nano, timefmt.DateLayout, "2006-01-02 15:04:05"} {
		if t, err := time.Parse(layout, v); err == nil {
			return t, true
		}
	}
	return time.Time{}, false
}

func ageDays(ts *string, now time.Time) *int {
	if ts == nil || *ts == "" {
		return nil
	}
	t, ok := parseTimestamp(*ts)
	if !ok {
		return nil
	}
	d := max(int(math.Round(now.Sub(t).Hours()/24)), 0)
	return &d
}

func asRecord(v any) (map[string]any, bool) { r := jsval.Record(v); return r, r != nil }
func asArray(v any) ([]any, bool)           { a := jsval.Array(v); return a, a != nil }
func formatISO(t time.Time) string          { return timefmt.FormatMillis(t) }
func dataUnavailableErr(path string, err error) error {
	return apperrors.WithStatus("AGENT_MASTERY_DATA_UNAVAILABLE", "专精数据读取失败："+err.Error(), http.StatusServiceUnavailable, true, map[string]any{"path": path})
}
func optStr(r map[string]any, k string) *string {
	if s, ok := r[k].(string); ok {
		return &s
	}
	return nil
}
func metadataString(r map[string]any, k string) *string {
	if s, ok := r[k].(string); ok && s != "" {
		return &s
	}
	return nil
}
func optPresentNum(r map[string]any, k string) *float64 {
	if _, ok := r[k]; !ok {
		return nil
	}
	if n, ok := jsval.FiniteNumberOrNull(r[k]); ok {
		return &n
	}
	return nil
}
func numberOr(v any, fb float64) float64 {
	if n, ok := jsval.FiniteNumberOrNull(v); ok {
		return n
	}
	return fb
}
func integerValue(v any) (int, bool) {
	n, ok := jsval.FiniteNumberOrNull(v)
	if !ok || n != math.Trunc(n) || n > math.MaxInt32 || n < math.MinInt32 {
		return 0, false
	}
	return int(n), true
}
func boolNotFalse(v any) bool { b, ok := v.(bool); return !ok || b }
func flexNumbers(v any) []*float64 {
	arr := jsval.Array(v)
	if arr == nil {
		return nil
	}
	out := make([]*float64, len(arr))
	for i, raw := range arr {
		if n, ok := jsval.FiniteNumberOrNull(raw); ok {
			out[i] = &n
		}
	}
	return out
}
func firstPtr(vals ...*string) *string {
	for _, v := range vals {
		if v != nil {
			return v
		}
	}
	return nil
}
func nonEmptyStr(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}
func derefString(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
func errorMessage(err error) string {
	if err == nil {
		return ""
	}
	if appErr, ok := apperrors.As(err); ok {
		return appErr.Message
	}
	return err.Error()
}
