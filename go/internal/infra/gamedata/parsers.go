package gamedata

import (
	"math"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

var (
	leadingIntegerPattern  = regexp.MustCompile(`^[\t\n\v\f\r ]*([+-]?[0-9]+)`)
	stageIDSuffixPattern   = regexp.MustCompile(`#[fn]#`)
	skillRichTagPattern    = regexp.MustCompile(`</?[@$][^>]*>|</>|<>`)
	skillPlaceholderRegexp = regexp.MustCompile(`\{(-?)([^:}]+)(?::([^}]+))?\}`)
	professionMap          = map[string]string{
		"PIONEER": "先锋", "WARRIOR": "近卫", "SNIPER": "狙击", "TANK": "重装",
		"MEDIC": "医疗", "SUPPORT": "辅助", "CASTER": "术师", "SPECIAL": "特种",
	}
)

func firstTruthy(values ...any) any {
	for _, v := range values {
		if jsval.Truthy(v) {
			return v
		}
	}
	if len(values) == 0 {
		return nil
	}
	return values[len(values)-1]
}

func parseIntJS(value any) int {
	if m := leadingIntegerPattern.FindStringSubmatch(jsval.StringJSON(value)); m != nil {
		if n, err := strconv.ParseInt(m[1], 10, 64); err == nil {
			return int(n)
		}
	}
	return 0
}

func parseRarity(value any) int {
	if text, ok := jsval.TextOK(value); ok {
		if strings.HasPrefix(text, "TIER_") {
			return parseIntJS(strings.TrimPrefix(text, "TIER_"))
		}
		return 0
	}
	if n, ok := jsval.Numeric(value); ok {
		return int(n) + 1
	}
	return 0
}

func dateOnly(now time.Time) string { return now.UTC().Format(timefmt.DateLayout) }

// --- Stages & Zones ---

type StageInfo struct {
	ID              string `json:"id"`
	Code            any    `json:"code"`
	Name            any    `json:"name"`
	Difficulty      any    `json:"difficulty"`
	DangerLevel     any    `json:"dangerLevel"`
	DangerPoint     any    `json:"dangerPoint"`
	APCost          any    `json:"apCost"`
	StageType       any    `json:"stageType"`
	Thumbnail       string `json:"thumbnail"`
	ZoneID          any    `json:"zoneId"`
	ZoneName        string `json:"zoneName,omitempty"`
	IsMainStage     bool   `json:"isMainStage"`
	IsActivityStage bool   `json:"isActivityStage"`
	IsResourceStage bool   `json:"isResourceStage"`
}

func ParseStageData(stageTable any) map[string]StageInfo {
	stages := map[string]StageInfo{}
	for id, raw := range jsval.Record(jsval.Record(stageTable)["stages"]) {
		s := jsval.Record(raw)
		if s == nil {
			continue
		}
		code, present := s["code"]
		if !present || !jsval.Truthy(code) {
			continue
		}
		if text, ok := code.(string); ok && text == "null" {
			continue
		}
		st, _ := jsval.TextOK(s["stageType"])
		stages[jsval.StringJSON(code)] = StageInfo{
			ID: id, Code: code, Name: s["name"], Difficulty: s["difficulty"],
			DangerLevel: firstTruthy(s["dangerLevel"], ""), DangerPoint: firstTruthy(s["dangerPoint"], 0),
			APCost: firstTruthy(s["apCost"], 0), StageType: s["stageType"],
			Thumbnail:       StageThumbnailBaseURL + "/" + stageIDSuffixPattern.ReplaceAllString(id, "") + ".png",
			ZoneID:          s["zoneId"],
			IsMainStage:     st == "MAIN",
			IsActivityStage: st == "ACTIVITY" || st == "CAMPAIGN",
			IsResourceStage: st == "DAILY" || st == "WEEKLY",
		}
	}
	return stages
}

func ParseZoneNames(zoneTable any) map[string]string {
	names := map[string]string{}
	for zid, raw := range jsval.Record(jsval.Record(zoneTable)["zones"]) {
		z := jsval.Record(raw)
		for _, k := range []string{"zoneNameSecond", "zoneNameFirst", "zoneNameThird"} {
			if v, ok := jsval.TextOK(z[k]); ok && strings.TrimSpace(v) != "" {
				names[jsval.StringJSON(zid)] = strings.TrimSpace(v)
				break
			}
		}
	}
	return names
}

// --- Paradox Operators ---

type ParadoxOperator struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	StageID   any    `json:"stage_id"`
	StageName any    `json:"stage_name"`
}

func ParseParadoxOperators(handbook, characters any) []ParadoxOperator {
	hb := jsval.Record(handbook)
	stageData, hbDict, chars := jsval.Record(hb["handbookStageData"]), jsval.Record(hb["handbookDict"]), jsval.Record(characters)
	ops := make([]ParadoxOperator, 0, len(stageData))
	for cid, raw := range stageData {
		s := jsval.Record(raw)
		stageID := firstTruthy(s["stageId"], s["code"])
		if !jsval.Truthy(stageID) {
			continue
		}
		ops = append(ops, ParadoxOperator{
			ID:        cid,
			Name:      jsval.StringJSON(firstTruthy(jsval.Record(chars[cid])["name"], jsval.Record(hbDict[cid])["infoName"], cid)),
			StageID:   stageID,
			StageName: firstTruthy(s["name"], ""),
		})
	}
	collator := collate.New(language.Make("zh-Hans-CN"))
	rank := func(text string) int {
		for _, r := range text {
			switch {
			case unicode.Is(unicode.Han, r):
				return 2
			case unicode.IsDigit(r):
				return 1
			case unicode.IsLetter(r):
				if unicode.Is(unicode.Latin, r) {
					return 3
				}
				return 4
			default:
				return 0
			}
		}
		return 0
	}
	sort.SliceStable(ops, func(i, j int) bool {
		if lr, rr := rank(ops[i].Name), rank(ops[j].Name); lr != rr {
			return lr < rr
		}
		if c := collator.CompareString(ops[i].Name, ops[j].Name); c != 0 {
			return c < 0
		}
		return ops[i].ID < ops[j].ID
	})
	return ops
}

// --- Materials & Formulas ---

type BestStage struct {
	Stage      string  `json:"stage"`
	Efficiency float64 `json:"efficiency"`
	DropRate   float64 `json:"dropRate"`
}

type Material struct {
	ID         string      `json:"id"`
	Name       string      `json:"name"`
	Rarity     int         `json:"rarity"`
	BestStages []BestStage `json:"bestStages,omitempty"`
}

type MaterialsFile struct {
	Materials     map[string]Material `json:"materials"`
	Recipes       map[string]any      `json:"recipes"`
	StageSchedule map[string]any      `json:"stageSchedule"`
}

type Recipe struct {
	ID        string         `json:"id"`
	Name      string         `json:"name"`
	Type      string         `json:"type"`
	Materials map[string]any `json:"materials"`
}

type MaterialsBundle struct {
	Materials MaterialsFile
	Formulas  map[string]Recipe
}

func ParseMaterials(itemTable any) map[string]Material {
	materials := map[string]Material{}
	for id, raw := range jsval.Record(jsval.Record(itemTable)["items"]) {
		item := jsval.Record(raw)
		it, _ := jsval.TextOK(item["itemType"])
		ct, _ := jsval.TextOK(item["classifyType"])
		if it != "MATERIAL" || ct != "MATERIAL" {
			continue
		}
		drops := jsval.Array(item["stageDropList"])
		best := make([]BestStage, 0, 3)
		for i := 0; i < len(drops) && i < 3; i++ {
			d := jsval.Record(drops[i])
			sid, ok1 := jsval.TextOK(d["stageId"])
			occ, ok2 := jsval.Numeric(d["occPer"])
			if ok1 && sid != "" && ok2 && occ != 0 {
				best = append(best, BestStage{Stage: sid, Efficiency: 1.0, DropRate: math.Round((occ/10000)*10000) / 10000})
			}
		}
		materials[id] = Material{
			ID: id, Name: jsval.StringJSON(firstTruthy(item["name"], "")),
			Rarity: parseIntJS(firstTruthy(item["rarity"], "")), BestStages: best,
		}
	}
	return materials
}

func BuildMaterialsFile(existing any, materials map[string]Material) MaterialsFile {
	if materials == nil {
		materials = map[string]Material{}
	}
	root := jsval.Record(existing)
	recipes, sched := jsval.Record(root["recipes"]), jsval.Record(root["stageSchedule"])
	if recipes == nil {
		recipes = map[string]any{}
	}
	if sched == nil {
		sched = map[string]any{}
	}
	return MaterialsFile{Materials: materials, Recipes: recipes, StageSchedule: sched}
}

func BuildFormulas(buildingData, itemTable any) map[string]Recipe {
	formulaCosts := map[string][]any{}
	b := jsval.Record(buildingData)
	for _, g := range [][2]string{{"workshopFormulas", "WORKSHOP"}, {"manufactFormulas", "MANUFACTURE"}} {
		for fid, raw := range jsval.Record(b[g[0]]) {
			if costs := jsval.Array(jsval.Record(raw)["costs"]); costs != nil {
				formulaCosts[g[1]+"_"+fid] = costs
			}
		}
	}
	recipes := map[string]Recipe{}
	for id, raw := range jsval.Record(jsval.Record(itemTable)["items"]) {
		item := jsval.Record(raw)
		plist := jsval.Array(item["buildingProductList"])
		if len(plist) == 0 {
			continue
		}
		p := jsval.Record(plist[0])
		rt, ok1 := jsval.TextOK(p["roomType"])
		fid, ok2 := jsval.TextOK(p["formulaId"])
		costs := formulaCosts[rt+"_"+fid]
		if !ok1 || rt == "" || !ok2 || fid == "" || len(costs) == 0 {
			continue
		}
		mats := map[string]any{}
		for _, rc := range costs {
			c := jsval.Record(rc)
			if mid, ok := jsval.TextOK(c["id"]); ok && mid != "" && jsval.Truthy(c["count"]) {
				mats[mid] = c["count"]
			}
		}
		if len(mats) == 0 {
			continue
		}
		rtype := "manufacture"
		if rt == "WORKSHOP" {
			rtype = "craft"
		}
		recipes[id] = Recipe{ID: id, Name: jsval.StringJSON(firstTruthy(item["name"], "")), Type: rtype, Materials: mats}
	}
	return recipes
}

func MergeFormulas(materialsRoot any, formulas map[string]Recipe) (map[string]any, error) {
	root := jsval.Record(materialsRoot)
	if root == nil {
		norm, err := jsonstore.Normalize(materialsRoot)
		if err != nil {
			return nil, apperrors.WithStatus("GAMEDATA_INVALID_MATERIALS", "材料数据格式无效", http.StatusInternalServerError, false, map[string]any{"cause": err.Error()})
		}
		root = jsval.Record(norm)
	}
	if root == nil {
		return nil, apperrors.WithStatus("GAMEDATA_INVALID_MATERIALS", "材料数据必须是 JSON 对象", http.StatusInternalServerError, false, nil)
	}
	merged := map[string]any{}
	for k, v := range jsval.Record(root["recipes"]) {
		merged[k] = v
	}
	for k, v := range formulas {
		merged[k] = v
	}
	res := make(map[string]any, len(root))
	for k, v := range root {
		res[k] = v
	}
	res["recipes"] = merged
	return res, nil
}

// --- Operator Elite Materials ---

type OperatorMaterial struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Count any    `json:"count"`
}
type Elite1Cost struct {
	LMD       any                `json:"lmd"`
	Materials []OperatorMaterial `json:"materials"`
}
type Elite2Cost struct {
	LMD       any                `json:"lmd"`
	Materials []OperatorMaterial `json:"materials"`
	Chips     []OperatorMaterial `json:"chips"`
}
type OperatorRecord struct {
	ID         string      `json:"id"`
	Name       string      `json:"name"`
	Rarity     int         `json:"rarity"`
	Profession any         `json:"profession"`
	Elite1     *Elite1Cost `json:"elite1,omitempty"`
	Elite2     *Elite2Cost `json:"elite2,omitempty"`
}
type OperatorMaterialsMetadata struct {
	Version        string `json:"version"`
	LastUpdated    string `json:"lastUpdated"`
	TotalOperators int    `json:"totalOperators"`
	Source         string `json:"source"`
	Notes          string `json:"notes"`
}
type OperatorMaterialsFile struct {
	Operators map[string]OperatorRecord `json:"operators"`
	Metadata  OperatorMaterialsMetadata `json:"metadata"`
}

func ParseOperatorMaterials(characterData, itemTable any) map[string]OperatorRecord {
	ops := map[string]OperatorRecord{}
	items := jsval.Record(jsval.Record(itemTable)["items"])
	itemName := func(id any) any { return jsval.Record(items[jsval.StringJSON(id)])["name"] }
	splitCosts := func(costs []any) (any, []OperatorMaterial, []OperatorMaterial, []OperatorMaterial) {
		var lmd any = 0
		all, mats, chips := make([]OperatorMaterial, 0, len(costs)), make([]OperatorMaterial, 0, len(costs)), make([]OperatorMaterial, 0)
		for _, rc := range costs {
			c := jsval.Record(rc)
			if c == nil {
				continue
			}
			if id, ok := jsval.TextOK(c["id"]); ok && id == "4001" {
				if lmd == 0 {
					lmd = firstTruthy(c["count"], 0)
				}
				continue
			}
			m := OperatorMaterial{ID: jsval.StringJSON(c["id"]), Name: jsval.StringJSON(firstTruthy(itemName(c["id"]), c["id"])), Count: c["count"]}
			all = append(all, m)
			if strings.HasPrefix(m.ID, "32") {
				chips = append(chips, m)
			} else {
				mats = append(mats, m)
			}
		}
		return lmd, all, mats, chips
	}
	for cid, raw := range jsval.Record(characterData) {
		ch := jsval.Record(raw)
		phases := jsval.Array(ch["phases"])
		rarity := parseRarity(ch["rarity"])
		if ch == nil || len(phases) == 0 || jsval.Truthy(ch["isNotObtainable"]) || rarity < 4 {
			continue
		}
		prof := ch["profession"]
		if pid, ok := jsval.TextOK(prof); ok {
			if mapped, ok := professionMap[pid]; ok {
				prof = mapped
			}
		}
		op := OperatorRecord{ID: cid, Name: jsval.StringJSON(firstTruthy(ch["name"], cid)), Rarity: rarity, Profession: prof}
		if len(phases) >= 2 {
			if costs := jsval.Array(jsval.Record(phases[1])["evolveCost"]); costs != nil {
				lmd, all, _, _ := splitCosts(costs)
				op.Elite1 = &Elite1Cost{LMD: lmd, Materials: all}
			}
		}
		if len(phases) >= 3 {
			if costs := jsval.Array(jsval.Record(phases[2])["evolveCost"]); costs != nil {
				lmd, _, mats, chips := splitCosts(costs)
				op.Elite2 = &Elite2Cost{LMD: lmd, Materials: mats, Chips: chips}
			}
		}
		if op.Elite1 != nil || op.Elite2 != nil {
			ops[cid] = op
		}
	}
	return ops
}

func BuildOperatorMaterialsFile(characterData, itemTable any, now time.Time) OperatorMaterialsFile {
	ops := ParseOperatorMaterials(characterData, itemTable)
	return OperatorMaterialsFile{
		Operators: ops,
		Metadata: OperatorMaterialsMetadata{
			Version: "2.0.0", LastUpdated: dateOnly(now), TotalOperators: len(ops),
			Source: SourceAttribution, Notes: "自动从游戏数据生成，包含所有 4 星及以上可招募干员的精英化材料",
		},
	}
}

// --- Operator Mastery ---

type MasteryMaterial struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	Count float64 `json:"count"`
}
type MasteryUnlock struct {
	Phase *string `json:"phase,omitempty"`
	Level any     `json:"level,omitempty"`
}
type MasteryLevel struct {
	Level     int               `json:"level"`
	Materials []MasteryMaterial `json:"materials"`
	Unlock    *MasteryUnlock    `json:"unlock,omitempty"`
}
type SkillDetailLevel struct {
	MasteryLevel  int     `json:"masteryLevel"`
	Description   string  `json:"description"`
	SpCost        int     `json:"spCost"`
	InitSp        int     `json:"initSp"`
	Duration      float64 `json:"duration"`
	MaxChargeTime int     `json:"maxChargeTime,omitempty"`
}
type OperatorSkill struct {
	Index        int                `json:"index"`
	SkillID      string             `json:"skillId"`
	Name         string             `json:"name"`
	IconID       *string            `json:"iconId"`
	SpType       string             `json:"spType,omitempty"`
	SkillType    string             `json:"skillType,omitempty"`
	LevelDetails []SkillDetailLevel `json:"levelDetails,omitempty"`
	Mastery      []MasteryLevel     `json:"mastery"`
}
type OperatorMastery struct {
	ID           string          `json:"id"`
	Name         string          `json:"name"`
	Rarity       int             `json:"rarity"`
	Profession   string          `json:"profession"`
	ProfessionID string          `json:"professionId"`
	Skills       []OperatorSkill `json:"skills"`
}
type MasteryMetadata struct {
	Version        string   `json:"version"`
	LastUpdated    string   `json:"lastUpdated"`
	TotalOperators int      `json:"totalOperators"`
	TotalSkills    int      `json:"totalSkills"`
	Source         string   `json:"source"`
	SourceTables   []string `json:"sourceTables"`
	Notes          string   `json:"notes"`
}
type MasteryFile struct {
	Operators map[string]OperatorMastery `json:"operators"`
	Metadata  MasteryMetadata            `json:"metadata"`
}

func normalizeSkillType(v any) string {
	switch t := v.(type) {
	case string:
		switch strings.ToUpper(strings.TrimSpace(t)) {
		case "MANUAL":
			return "manual"
		case "AUTO":
			return "auto"
		case "PASSIVE":
			return "passive"
		}
	default:
		if n, ok := jsval.FiniteNumberOrNull(v); ok {
			switch int(n) {
			case 0:
				return "passive"
			case 1:
				return "manual"
			case 2:
				return "auto"
			}
		}
	}
	return ""
}

func normalizeSpType(v any) string {
	switch t := v.(type) {
	case string:
		switch strings.ToUpper(strings.TrimSpace(t)) {
		case "INCREASE_WITH_TIME", "1":
			return "auto"
		case "INCREASE_WHEN_ATTACK", "2":
			return "attack"
		case "INCREASE_WHEN_TAKEN_DAMAGE", "4":
			return "hit"
		case "8", "PASSIVE":
			return "passive"
		}
	default:
		if n, ok := jsval.FiniteNumberOrNull(v); ok {
			switch int(n) {
			case 1:
				return "auto"
			case 2:
				return "attack"
			case 4:
				return "hit"
			case 8:
				return "passive"
			}
		}
	}
	return ""
}

func formatSkillNumber(val float64, formatSpec string) string {
	spec := strings.TrimSpace(formatSpec)
	isPercent := strings.HasSuffix(spec, "%")
	if isPercent {
		val *= 100
		spec = strings.TrimSuffix(spec, "%")
	}
	// Determine max decimals from format specifier (e.g. "0", "0.0", "0.00", "0.#", "0.##").
	decimals := 2
	if spec != "" {
		if dot := strings.IndexByte(spec, '.'); dot >= 0 {
			decimals = len(spec) - dot - 1
		} else {
			decimals = 0
		}
	}
	pow := math.Pow10(decimals)
	rounded := math.Round(val*pow) / pow
	if rounded == 0 {
		rounded = 0 // avoid "-0"
	}
	out := strconv.FormatFloat(rounded, 'f', decimals, 64)
	if strings.Contains(out, ".") {
		out = strings.TrimRight(out, "0")
		out = strings.TrimRight(out, ".")
	}
	if isPercent {
		out += "%"
	}
	return out
}

func renderSkillDescription(rawDesc string, blackboard []any, duration float64) string {
	if rawDesc == "" {
		return ""
	}
	bbNum := make(map[string]float64, len(blackboard))
	bbStr := make(map[string]string, len(blackboard))
	for _, entry := range blackboard {
		rec := jsval.Record(entry)
		k, ok := jsval.TextOK(rec["key"])
		if !ok || k == "" {
			continue
		}
		lk := strings.ToLower(k)
		if vs, ok := jsval.TextOK(rec["valueStr"]); ok && vs != "" {
			bbStr[lk] = vs
		}
		if v, ok := jsval.FiniteNumberOrNull(rec["value"]); ok {
			bbNum[lk] = v
		}
	}
	text := strings.ReplaceAll(rawDesc, `\n`, "\n")
	text = skillRichTagPattern.ReplaceAllString(text, "")
	text = skillPlaceholderRegexp.ReplaceAllStringFunc(text, func(m string) string {
		parts := skillPlaceholderRegexp.FindStringSubmatch(m)
		if len(parts) < 4 {
			return m
		}
		negate, key, fmtSpec := parts[1] == "-", strings.ToLower(strings.TrimSpace(parts[2])), parts[3]
		if vs, ok := bbStr[key]; ok {
			return vs
		}
		val, ok := bbNum[key]
		if !ok && key == "duration" && duration > 0 {
			val, ok = duration, true
		}
		if !ok {
			return m
		}
		if negate {
			val = -val
		}
		return formatSkillNumber(val, fmtSpec)
	})
	return strings.TrimSpace(text)
}

func extractSkillDetailLevels(sRec map[string]any) (string, string, []SkillDetailLevel) {
	lvls := jsval.Array(sRec["levels"])
	if len(lvls) == 0 {
		return "", "", nil
	}
	var picks []struct {
		mastery int
		idx     int
	}
	if len(lvls) >= 10 {
		picks = []struct{ mastery, idx int }{{0, 6}, {1, 7}, {2, 8}, {3, 9}}
	} else if len(lvls) >= 4 {
		base := len(lvls) - 4
		picks = []struct{ mastery, idx int }{{0, base}, {1, base + 1}, {2, base + 2}, {3, base + 3}}
	} else {
		picks = []struct{ mastery, idx int }{{0, len(lvls) - 1}}
	}
	var spType, skillType string
	out := make([]SkillDetailLevel, 0, len(picks))
	for _, p := range picks {
		rec := jsval.Record(lvls[p.idx])
		if rec == nil {
			continue
		}
		sp := jsval.Record(rec["spData"])
		if st := normalizeSkillType(rec["skillType"]); st != "" && skillType == "" {
			skillType = st
		}
		if spt := normalizeSpType(sp["spType"]); spt != "" && spType == "" {
			spType = spt
		}
		dur, _ := jsval.FiniteNumberOrNull(rec["duration"])
		spCost, _ := jsval.FiniteNumberOrNull(sp["spCost"])
		initSp, _ := jsval.FiniteNumberOrNull(sp["initSp"])
		maxCharge, _ := jsval.FiniteNumberOrNull(sp["maxChargeTime"])
		rawDesc, _ := jsval.TextOK(rec["description"])
		desc := renderSkillDescription(rawDesc, jsval.Array(rec["blackboard"]), dur)
		if desc == "" && spCost == 0 && initSp == 0 && dur == 0 {
			continue
		}
		detail := SkillDetailLevel{
			MasteryLevel: p.mastery,
			Description:  desc,
			SpCost:       int(math.Round(spCost)),
			InitSp:       int(math.Round(initSp)),
			Duration:     dur,
		}
		if int(math.Round(maxCharge)) > 1 {
			detail.MaxChargeTime = int(math.Round(maxCharge))
		}
		out = append(out, detail)
	}
	return spType, skillType, out
}

func ParseOperatorMastery(characterData, skillTable, itemTable any) map[string]OperatorMastery {
	skillRecs, itemRecs := jsval.Record(skillTable), jsval.Record(jsval.Record(itemTable)["items"])
	itemName := func(id string) string {
		if n, ok := jsval.TextOK(jsval.Record(itemRecs[id])["name"]); ok && n != "" {
			return n
		}
		return id
	}
	ops := map[string]OperatorMastery{}
	for cid, raw := range jsval.Record(characterData) {
		ch := jsval.Record(raw)
		if ch == nil {
			continue
		}
		if notObt, _ := ch["isNotObtainable"].(bool); notObt {
			continue
		}
		rarity := parseRarity(ch["rarity"])
		rawSkills := jsval.Array(ch["skills"])
		if len(jsval.Array(ch["phases"])) == 0 || rarity < 4 || len(rawSkills) == 0 {
			continue
		}
		skills := make([]OperatorSkill, 0, len(rawSkills))
		for idx, rs := range rawSkills {
			s := jsval.Record(rs)
			sid, ok := jsval.TextOK(s["skillId"])
			if !ok || sid == "" {
				continue
			}
			sRec := jsval.Record(skillRecs[sid])
			var firstLvl map[string]any
			if lvls := jsval.Array(sRec["levels"]); len(lvls) > 0 {
				firstLvl = jsval.Record(lvls[0])
			}
			sname := sid
			if n, ok := jsval.TextOK(firstLvl["name"]); ok && n != "" {
				sname = n
			}
			var iconID *string
			if icon, ok := jsval.TextOK(firstLvl["iconId"]); ok && icon != "" {
				iconID = &icon
			} else if icon, ok := jsval.TextOK(sRec["iconId"]); ok {
				iconID = &icon
			}
			mastery := make([]MasteryLevel, 0)
			for mIdx, rc := range jsval.Array(s["levelUpCostCond"]) {
				cond := jsval.Record(rc)
				if cond == nil {
					continue
				}
				mats := make([]MasteryMaterial, 0)
				for _, rawCost := range jsval.Array(cond["levelUpCost"]) {
					c := jsval.Record(rawCost)
					if c == nil || c["id"] == nil {
						continue
					}
					if count, ok := jsval.FiniteNumberOrNull(c["count"]); ok && count > 0 {
						id := jsval.StringJSON(c["id"])
						mats = append(mats, MasteryMaterial{ID: id, Name: itemName(id), Count: count})
					}
				}
				var unlock *MasteryUnlock
				if u := jsval.Record(cond["unlockCond"]); u != nil {
					unlock = &MasteryUnlock{}
					if p, ok := jsval.TextOK(u["phase"]); ok {
						unlock.Phase = &p
					}
					if l, ok := jsval.Numeric(u["level"]); ok {
						unlock.Level = l
					}
				}
				mastery = append(mastery, MasteryLevel{Level: mIdx + 1, Materials: mats, Unlock: unlock})
			}
			spType, skillType, levelDetails := extractSkillDetailLevels(sRec)
			if len(mastery) > 0 {
				skills = append(skills, OperatorSkill{
					Index: idx + 1, SkillID: sid, Name: sname, IconID: iconID,
					SpType: spType, SkillType: skillType, LevelDetails: levelDetails, Mastery: mastery,
				})
			}
		}
		if len(skills) == 0 {
			continue
		}
		pid := "UNKNOWN"
		if v, ok := jsval.TextOK(ch["profession"]); ok {
			pid = v
		}
		prof := pid
		if m, ok := professionMap[pid]; ok {
			prof = m
		}
		name := cid
		if n, ok := jsval.TextOK(ch["name"]); ok && n != "" {
			name = n
		}
		ops[cid] = OperatorMastery{ID: cid, Name: name, Rarity: rarity, Profession: prof, ProfessionID: pid, Skills: skills}
	}
	return ops
}

func BuildMasteryFile(characterData, skillTable, itemTable any, now time.Time) MasteryFile {
	ops := ParseOperatorMastery(characterData, skillTable, itemTable)
	totalSkills := 0
	for _, op := range ops {
		totalSkills += len(op.Skills)
	}
	return MasteryFile{
		Operators: ops,
		Metadata: MasteryMetadata{
			Version: "1.1.0", LastUpdated: dateOnly(now), TotalOperators: len(ops), TotalSkills: totalSkills,
			Source: SourceAttribution, SourceTables: []string{"character_table.json", "skill_table.json", "item_table.json"},
			Notes: "包含 4 星及以上可招募干员的技能与 M1-M3 专精材料；运行时权威状态以 MaaCore OperProgress 回调为准",
		},
	}
}
