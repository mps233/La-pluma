package activity

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"

	prtsinfra "github.com/mps233/la-pluma/go/internal/infra/prts"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	navigationLogMaxBytes = 2 * 1024 * 1024
	maxDiscoveryStages    = 12
	candidatesPerStage    = 3
	setCandidateLimit     = 8
)

var (
	activityCodePattern = regexp.MustCompile(`^[A-Z0-9]{2,8}$`)
	contentJSONPattern  = regexp.MustCompile(`(?i)_s\d+$`)
)

// --- Navigation Preflight ---

func AssessActivityNavigation(activity, tasks any) NavigationResult {
	rec := jsval.Record(activity)
	code := strings.ToUpper(strings.TrimSpace(jsval.StringOrEmpty(rec["code"])))
	if code == "" {
		return blockedNavigation(rec, "activity-unavailable", "无法确认当前活动，未准备活动作业。")
	}
	if !activityCodePattern.MatchString(code) {
		return blockedNavigation(rec, "activity-code-invalid", "当前活动代号格式异常，未准备活动作业。")
	}
	taskMap := jsval.Record(tasks)
	if tasks == nil || taskMap == nil {
		return blockedNavigation(rec, "navigation-resource-unavailable", fmt.Sprintf("未找到 %s 的活动导航资源。", code))
	}
	openOptKey, openKeys := code+"-OpenOpt", []string{code + "-OpenOcr", code + "-Open"}
	openOpt := jsval.Record(taskMap[openOptKey])
	var openSeq map[string]any
	for _, k := range openKeys {
		if jsval.Truthy(taskMap[k]) {
			openSeq = jsval.Record(taskMap[k])
			break
		}
	}
	stagePat := regexp.MustCompile(`(?i)^` + regexp.QuoteMeta(code) + `-(?:\d+|EX-\d+|S-\d+|MO-\d+|TR-\d+)$`)
	stageCount, hasStageEntry := 0, false
	for k, raw := range taskMap {
		t := jsval.Record(raw)
		if t == nil || !stagePat.MatchString(k) {
			continue
		}
		stageCount++
		if referencesTask(t["sub"], openOptKey) && len(toArrayValues(t["next"])) > 0 {
			hasStageEntry = true
		}
	}
	hasOpenSeq := false
	if openOpt != nil && openSeq != nil && len(toArrayValues(openSeq["next"])) > 0 {
		for _, nxt := range toArrayValues(openOpt["next"]) {
			for _, k := range openKeys {
				if referencesTask([]any{nxt}, k) {
					hasOpenSeq = true
				}
			}
		}
	}
	if !hasOpenSeq || !hasStageEntry {
		return blockedNavigation(rec, "navigation-incomplete", fmt.Sprintf("%s 的资源未包含从主页进入活动关卡的完整导航链，未准备活动作业。", code))
	}
	name := code
	if v, ok := rec["name"].(string); ok && v != "" {
		name = v
	}
	return NavigationResult{
		State: "ready", CanPrepare: true, Reason: "已确认当前活动和从主页进入活动关卡的导航资源；此接口不会启动作业。",
		Activity:   NavigationActivity{Code: stringPtr(code), Name: stringPtr(name), Source: optRecordStr(rec, "source"), Stages: stagesFromAny(rec["stages"])},
		Navigation: &NavigationInfo{Source: "maa-resource", StageFile: fmt.Sprintf("tasks/Stages/%s.json", code), StageCount: stageCount, EntryTask: openOptKey},
	}
}

func blockedNavigation(rec map[string]any, reasonCode, reason string) NavigationResult {
	return NavigationResult{
		State: "blocked", ReasonCode: stringPtr(reasonCode), Reason: reason,
		Activity: NavigationActivity{Code: optRecordStr(rec, "code"), Name: optRecordStr(rec, "name"), Source: optRecordStr(rec, "source"), Stages: stagesFromAny(rec["stages"])},
	}
}

func (s *Service) Check(ctx context.Context, clientType string) (NavigationResult, error) {
	var info *Info
	var err error
	if s.currentSource != nil {
		info, err = s.currentSource.CurrentActivity(ctx, clientType)
	} else {
		info, err = s.CurrentActivity(ctx, clientType)
	}
	if err != nil {
		return NavigationResult{}, err
	}
	rec := activityRecordFromInfo(info)
	if info == nil || info.Code == nil || *info.Code == "" {
		return AssessActivityNavigation(rec, nil), nil
	}
	code := strings.ToUpper(*info.Code)
	dir, err := s.ResourceDir(ctx)
	if err != nil {
		return blockedNavigation(rec, "navigation-resource-unavailable", fmt.Sprintf("未找到 %s 的活动导航资源，未准备活动作业。", *info.Code)), nil
	}
	tasks, err := readJSONFile(filepath.Join(dir, "tasks", "Stages", code+".json"))
	if err != nil {
		return blockedNavigation(rec, "navigation-resource-unavailable", fmt.Sprintf("未找到 %s 的活动导航资源，未准备活动作业。", *info.Code)), nil
	}
	res := AssessActivityNavigation(rec, tasks)
	if res.Navigation != nil {
		res.Navigation.SpecialStages = s.supportsSpecialStageNavigation(code)
	}
	return res, nil
}

func (s *Service) GetActivityRunPreflight(ctx context.Context, clientType string) (NavigationResult, error) {
	return s.Check(ctx, clientType)
}

func (s *Service) ResourceDir(ctx context.Context) (string, error) {
	if s.resourceDir != nil {
		return s.resourceDir.ResourceDir(ctx)
	}
	staticDir := s.resource.ResourceDir()
	if info, err := os.Stat(filepath.Join(staticDir, "tasks", "Stages")); err == nil && info.IsDir() {
		return staticDir, nil
	}
	if s.executor != nil {
		run, err := s.executor.RunCommand(ctx, "dir", []string{"resource"}, "", "", true)
		if err != nil {
			if info, statErr := os.Stat(staticDir); statErr == nil && info.IsDir() {
				return staticDir, nil
			}
			return "", err
		}
		if dir := strings.TrimSpace(commandStdout(run)); dir != "" {
			return dir, nil
		}
		return "", fmt.Errorf("无法读取 MAA 资源目录")
	}
	return staticDir, nil
}

type navigationLogToken struct {
	LogPath string `json:"logPath"`
	Size    int64  `json:"size"`
}

type defaultNavigationLog struct{ executor Executor }

func (l *defaultNavigationLog) Checkpoint(ctx context.Context) string {
	if l.executor == nil {
		return ""
	}
	run, err := l.executor.RunCommand(ctx, "dir", []string{"log"}, "", "", true)
	if err != nil {
		return ""
	}
	dir := strings.TrimSpace(commandStdout(run))
	if dir == "" {
		return ""
	}
	p := filepath.Join(dir, "asst.log")
	info, err := os.Stat(p)
	if err != nil {
		return ""
	}
	b, _ := json.Marshal(navigationLogToken{LogPath: p, Size: info.Size()})
	return string(b)
}

func (l *defaultNavigationLog) ReadSince(_ context.Context, checkpoint string) string {
	var tok navigationLogToken
	if checkpoint == "" || json.Unmarshal([]byte(checkpoint), &tok) != nil || tok.LogPath == "" {
		return ""
	}
	info, err := os.Stat(tok.LogPath)
	if err != nil || info.Size() <= tok.Size {
		return ""
	}
	n := min(info.Size()-tok.Size, int64(navigationLogMaxBytes))
	f, err := os.Open(tok.LogPath)
	if err != nil {
		return ""
	}
	defer f.Close()
	buf := make([]byte, n)
	read, err := f.ReadAt(buf, info.Size()-n)
	if err != nil && err != io.EOF {
		return ""
	}
	return string(buf[:read])
}

// --- Preferences & Selection ---

func NormalizeRaid(v any) string {
	if s, ok := v.(string); ok {
		switch s {
		case "raid", "1":
			return "raid"
		case "both", "2":
			return "both"
		}
	}
	return "normal"
}

func GetCombatCopilotPreferences(combatTasks any) CombatCopilotPreferences {
	t := jsval.Record(combatTasks)
	p := jsval.Record(jsval.Record(t["advancedParams"])["copilot"])
	fm := "auto"
	if s, ok := jsval.Record(t["autoFormation"])["copilot"].(string); ok {
		fm = s
	}
	var loop any = 1
	switch v := p["loopTimes"].(type) {
	case string, json.Number, float64, float32, int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64:
		loop = v
	}
	boolNotFalse := func(v any) bool { b, ok := v.(bool); return !ok || b }
	return CombatCopilotPreferences{
		Raid: NormalizeRaid(p["raid"]), LoopTimes: loop, IgnoreRequirements: boolNotFalse(p["ignoreRequirements"]),
		UseSanityPotion: p["useSanityPotion"] == true, AddTrust: p["addTrust"] == true,
		FormationIndex: p["formationIndex"], SupportUsage: p["supportUsage"], SupportName: p["supportName"],
		AllowOneMissingOperator: boolNotFalse(p["allowOneMissingOperator"]), FormationMode: fm,
	}
}

func (s *Service) LoadActivitySelectionContext(ctx context.Context) SelectionContext {
	var cfg map[string]any
	if s.configLoader != nil {
		cfg, _ = s.configLoader.Load("combat-tasks")
	}
	var owned, usable map[string]struct{}
	if s.operBoxLoader != nil {
		if box, err := s.operBoxLoader.LoadOperBox(ctx); err == nil {
			owned, usable = ownedOperatorNames(box), usableOperatorNames(box)
		}
	}
	if len(usable) == 0 {
		usable = owned
	}
	return SelectionContext{Preferences: GetCombatCopilotPreferences(cfg), OwnedOperators: owned, UsableOperators: usable}
}

func ownedOperatorNames(box any) map[string]struct{} {
	rec := jsval.Record(box)
	allOpers := jsval.Array(rec["allOpers"])
	source := jsval.Array(rec["data"])
	for _, op := range allOpers {
		if r := jsval.Record(op); r != nil {
			if _, ok := r["own"]; ok {
				source = allOpers
				break
			}
		}
	}
	names := map[string]struct{}{}
	for _, op := range source {
		r := jsval.Record(op)
		if own, ok := r["own"].(bool); ok && !own {
			continue
		}
		if name := strings.TrimSpace(jsval.StringOrEmpty(r["name"])); name != "" {
			names[name] = struct{}{}
		}
	}
	if len(names) == 0 {
		return nil
	}
	return names
}

func usableOperatorNames(box any) map[string]struct{} {
	names := map[string]struct{}{}
	for _, raw := range jsval.Array(jsval.Record(box)["data"]) {
		r := jsval.Record(raw)
		if r == nil {
			continue
		}
		if own, ok := r["own"].(bool); ok && !own {
			continue
		}
		name := strings.TrimSpace(jsval.StringOrEmpty(r["name"]))
		if name != "" && (jsval.NumberOrZero(r["elite"]) > 0 || jsval.NumberOrZero(r["level"]) > 1) {
			names[name] = struct{}{}
		}
	}
	if len(names) == 0 {
		return nil
	}
	return names
}

func FindMissingOperators(content any, owned map[string]struct{}) MissingOperatorInfo {
	if len(owned) == 0 {
		return MissingOperatorInfo{Names: []string{}, Unknown: true}
	}
	src := jsval.Record(content)
	readNames := func(v any) []string {
		var out []string
		for _, raw := range jsval.Array(v) {
			if name := strings.TrimSpace(jsval.StringOrEmpty(jsval.Record(raw)["name"])); name != "" && !slices.Contains(out, name) {
				out = append(out, name)
			}
		}
		return out
	}
	missing := []string{}
	for _, n := range readNames(src["opers"]) {
		if _, ok := owned[n]; !ok {
			missing = append(missing, n)
		}
	}
	missingGroups := 0
	for _, rawG := range jsval.Array(src["groups"]) {
		gNames := readNames(jsval.Record(rawG)["opers"])
		if len(gNames) > 0 && !slices.ContainsFunc(gNames, func(n string) bool { _, ok := owned[n]; return ok }) {
			missingGroups++
		}
	}
	return MissingOperatorInfo{Names: missing, Count: len(missing) + missingGroups, MissingGroups: missingGroups}
}

func CanRunWithOperators(missing *MissingOperatorInfo, prefs any) bool {
	if missing == nil || missing.Count == 0 || missing.Unknown {
		return true
	}
	if missing.Count != 1 {
		return false
	}
	src := jsval.Record(prefs)
	if allow, ok := src["allowOneMissingOperator"].(bool); ok && !allow {
		return false
	}
	su := 0.0
	if jsval.Truthy(src["supportUsage"]) {
		su = jsval.NumberOrZero(src["supportUsage"])
	}
	if su == 1 {
		return true
	}
	if su == 2 {
		sn := strings.TrimSpace(jsval.StringOrEmpty(src["supportName"]))
		return sn != "" && slices.Contains(missing.Names, sn)
	}
	return false
}

// --- Discovery & Substitution ---

type DiscoveryOptions struct {
	AllowCurrentMap bool
	Selection       *SelectionContext
	Preflight       *NavigationResult
}

func parseContent(item map[string]any) map[string]any {
	if item == nil {
		return map[string]any{}
	}
	if text, ok := item["content"].(string); ok {
		if v, err := jsval.ParseJSON([]byte(text)); err == nil {
			if r := jsval.Record(v); r != nil {
				return r
			}
		}
		return map[string]any{}
	}
	if r := jsval.Record(item["content"]); r != nil {
		return r
	}
	return map[string]any{}
}

func contentTitle(c map[string]any) string {
	doc := jsval.Record(c["doc"])
	if doc == nil || !jsval.Truthy(doc["title"]) {
		return ""
	}
	return jsval.String(doc["title"])
}

func isPresetFormation(c map[string]any) bool {
	return len(jsval.Array(c["opers"])) == 0 && len(jsval.Array(c["groups"])) == 0 && contentJSONPattern.MatchString(jsval.StringOrEmpty(c["stage_name"]))
}

func stageTitleMatches(title, stage any) bool {
	return regexp.MustCompile(`(?i)(?:^|[\s\-_【（(】\[])` + regexp.QuoteMeta(jsval.StringOrEmpty(stage)) + `(?:\s|$|[-_:：,【（(】\]])`).MatchString(jsval.StringOrEmpty(title))
}

func findKnownStage(title any, stages []string) string {
	for _, st := range stages {
		if stageTitleMatches(title, st) {
			return st
		}
	}
	return ""
}

func CoversActivityStages(contents []any, activityCode string, stages []string) bool {
	if len(contents) == 0 || len(stages) == 0 {
		return false
	}
	pat := regexp.MustCompile(`(?i)(?:^|[\s\-_【（(】])` + regexp.QuoteMeta(activityCode) + `-(?:\d+|EX-\d+|S-\d+|MO-\d+|TR-\d+)(?:\s|$|[-_:：,【（(])`)
	actual := map[string]bool{}
	for _, raw := range contents {
		title := contentTitle(jsval.Record(raw))
		if !pat.MatchString(title) {
			return false
		}
		if st := findKnownStage(title, stages); st != "" {
			actual[st] = true
		}
	}
	for _, st := range stages {
		if !actual[st] {
			return false
		}
	}
	return true
}

func ScoreCopilotSetMembers(members []CopilotSetMember) CopilotSetScore {
	var lvlSum, ratioSum float64
	var count, unrated int
	for _, m := range members {
		if m.Stage == nil {
			continue
		}
		count++
		lvlSum += m.RatingLevel
		ratioSum += m.RatingRatio
		if m.RatingLevel <= 0 && m.RatingRatio <= 0 {
			unrated++
		}
	}
	if count == 0 {
		return CopilotSetScore{}
	}
	return CopilotSetScore{RatingScore: lvlSum / float64(count), RatingRatio: ratioSum / float64(count), UnratedMainStages: unrated}
}

func RankActivityCopilotsForStage(items []any, stage, stageID string, sel *SelectionContext) []CopilotCandidate {
	var ops map[string]struct{}
	var prefs map[string]any
	if sel != nil {
		ops, prefs = sel.OwnedOperators, sel.Preferences.Map()
	}
	cands := []CopilotCandidate{}
	for _, raw := range items {
		it := jsval.Record(raw)
		id, ok := jsval.Integer(it["id"])
		if !ok || id <= 0 {
			continue
		}
		content := parseContent(it)
		missing := FindMissingOperators(content, ops)
		allowed := sel == nil || CanRunWithOperators(&missing, prefs)
		if !allowed {
			continue
		}
		titleVal := jsval.Record(content["doc"])["title"]
		if !jsval.Truthy(titleVal) {
			titleVal = jsval.Record(it["doc"])["title"]
		}
		title := ""
		if jsval.Truthy(titleVal) {
			title = strings.TrimSpace(jsval.String(titleVal))
		}
		stageName := strings.TrimSpace(jsval.StringOrEmpty(content["stage_name"]))
		if !stageTitleMatches(title, stage) && (stageID == "" || stageName != stageID) {
			continue
		}
		uploader := optRecordStr(it, "uploader")
		if uploader == nil {
			uploader = optRecordStr(it, "uploader_id")
		}
		cands = append(cands, CopilotCandidate{
			ID: id, URI: fmt.Sprintf("prts://%d", id), Stage: stage, Title: title, StageName: stageName,
			PresetFormation: isPresetFormation(content), Uploader: uploader, UploadTime: optRecordStr(it, "upload_time"),
			RatingLevel: jsval.NumberOrZero(it["rating_level"]), RatingRatio: jsval.NumberOrZero(it["rating_ratio"]),
			NotEnoughRating: it["not_enough_rating"] == true, HotScore: jsval.NumberOrZero(it["hot_score"]), Views: jsval.NumberOrZero(it["views"]),
			MissingOperators: missing.Names, MissingOperatorCount: missing.Count, RequiresSupport: missing.Count > 0, Allowed: true,
		})
	}
	sort.SliceStable(cands, func(i, j int) bool {
		l, r := cands[i], cands[j]
		if l.RatingLevel != r.RatingLevel {
			return l.RatingLevel > r.RatingLevel
		}
		if l.RatingRatio != r.RatingRatio {
			return l.RatingRatio > r.RatingRatio
		}
		lu, ru := derefPtr(l.UploadTime), derefPtr(r.UploadTime)
		if lu != ru {
			return lu > ru
		}
		if l.HotScore != r.HotScore {
			return l.HotScore > r.HotScore
		}
		return l.Views > r.Views
	})
	if len(cands) > candidatesPerStage {
		cands = cands[:candidatesPerStage]
	}
	return cands
}

func (s *Service) findMatchingCopilotSets(ctx context.Context, act NavigationActivity, stages []string, sel *SelectionContext) ([]CopilotSetMatch, error) {
	kw := derefPtr(act.Name)
	if kw == "" {
		kw = derefPtr(act.Code)
	}
	sets, err := s.prts.QuerySets(ctx, kw, 1, 20)
	if err != nil {
		if st, ok := err.(*prtsinfra.StatusError); ok {
			return nil, fmt.Errorf("作业集查询失败: HTTP %d", st.StatusCode)
		}
		return nil, err
	}
	var ops map[string]struct{}
	var prefs map[string]any
	if sel != nil {
		ops, prefs = sel.OwnedOperators, sel.Preferences.Map()
	}
	matches := []CopilotSetMatch{}
	considered := 0
	for _, rawSet := range sets {
		set := jsval.Record(rawSet)
		if set == nil || jsval.Text(set["status"]) != "PUBLIC" {
			continue
		}
		if considered >= setCandidateLimit {
			break
		}
		considered++
		var ids []int
		for _, rid := range jsval.Array(set["copilot_ids"]) {
			if id, ok := jsval.Integer(rid); ok {
				ids = append(ids, id)
			}
		}
		if len(ids) < len(stages) {
			continue
		}
		type rec struct {
			id            int
			content       map[string]any
			lvl, ratio    float64
			notEnoughRate bool
		}
		records := make([]rec, 0, len(ids))
		contents := make([]any, 0, len(ids))
		failed := false
		for _, id := range ids {
			data, err := s.prts.GetCopilotWithRetry(ctx, id)
			if err != nil {
				failed = true
				break
			}
			rid := int(jsval.NumberOrZero(data["id"]))
			if rid == 0 {
				rid = id
			}
			c := parseContent(data)
			records = append(records, rec{rid, c, jsval.NumberOrZero(data["rating_level"]), jsval.NumberOrZero(data["rating_ratio"]), data["not_enough_rating"] == true})
			contents = append(contents, c)
		}
		if failed || !CoversActivityStages(contents, derefPtr(act.Code), stages) {
			continue
		}
		members := make([]CopilotSetMember, 0, len(records))
		matchStages := []string{}
		allAllowed := true
		for _, r := range records {
			var stPtr *string
			if st := findKnownStage(contentTitle(r.content), stages); st != "" {
				stPtr = stringPtr(st)
				matchStages = append(matchStages, st)
			}
			missing := FindMissingOperators(r.content, ops)
			allowed := sel == nil || CanRunWithOperators(&missing, prefs)
			if !allowed {
				allAllowed = false
			}
			members = append(members, CopilotSetMember{
				ID: r.id, Stage: stPtr, RatingLevel: r.lvl, RatingRatio: r.ratio, NotEnoughRating: r.notEnoughRate,
				MissingOperators: missing.Names, MissingOperatorCount: missing.Count, RequiresSupport: missing.Count > 0 && allowed, Allowed: allowed,
			})
		}
		if !allAllowed {
			continue
		}
		score := ScoreCopilotSetMembers(members)
		setID := jsval.String(set["id"])
		name := jsval.Text(set["name"])
		if name == "" {
			name = "作业集 " + setID
		}
		updVal := set["update_time"]
		if !jsval.Truthy(updVal) {
			updVal = set["create_time"]
		}
		var updPtr *string
		if v, ok := updVal.(string); ok {
			updPtr = stringPtr(v)
		}
		matches = append(matches, CopilotSetMatch{
			ID: setID, Name: name, Creator: optRecordStr(set, "creator"), UpdatedAt: updPtr, Stages: matchStages,
			Members: members, RatingScore: score.RatingScore, RatingRatio: score.RatingRatio, UnratedMainStages: score.UnratedMainStages, Source: "prts-set-query",
		})
	}
	sort.SliceStable(matches, func(i, j int) bool {
		l, r := matches[i], matches[j]
		if l.RatingScore != r.RatingScore {
			return l.RatingScore > r.RatingScore
		}
		if l.RatingRatio != r.RatingRatio {
			return l.RatingRatio > r.RatingRatio
		}
		if l.UnratedMainStages != r.UnratedMainStages {
			return l.UnratedMainStages > r.UnratedMainStages
		}
		return derefPtr(l.UpdatedAt) > derefPtr(r.UpdatedAt)
	})
	return matches, nil
}

func (s *Service) queryStageCandidates(ctx context.Context, stage string, sel *SelectionContext) (*StageCandidateResult, error) {
	var stageID *string
	var keywords []string
	if s.stageResolver != nil {
		if v, ok := s.stageResolver.StageID(ctx, stage); ok && v != "" {
			stageID = stringPtr(v)
			keywords = append(keywords, v)
		}
	}
	if stage != "" && !slices.Contains(keywords, stage) {
		keywords = append(keywords, stage)
	}
	return s.queryStageCandidatesForKeywords(ctx, stage, stageID, keywords, sel, 50, false, 1)
}

func (s *Service) queryStageCandidatesByID(ctx context.Context, stageID, stage string, sel *SelectionContext) (*StageCandidateResult, error) {
	var keywords []string
	var sidPtr *string
	if stage != "" {
		keywords = append(keywords, stage)
	}
	if stageID != "" {
		sidPtr = stringPtr(stageID)
		if !slices.Contains(keywords, stageID) {
			keywords = append(keywords, stageID)
		}
	}
	return s.queryStageCandidatesForKeywords(ctx, stage, sidPtr, keywords, sel, 100, true, 2)
}

func (s *Service) queryStageCandidatesForKeywords(ctx context.Context, stage string, stageID *string, keywords []string, sel *SelectionContext, limit int, merge bool, pages int) (*StageCandidateResult, error) {
	if limit <= 0 {
		limit = 50
	}
	if pages <= 0 {
		pages = 1
	}
	sidVal := derefPtr(stageID)
	var lastQuery *string
	var lastErr error
	succeeded := false
	reliable := make([]any, 0, len(keywords)*limit)
	seenIDs := map[int]struct{}{}
	for _, kw := range keywords {
		kwReliable := make([]any, 0, limit*pages)
		for page := 1; page <= pages; page++ {
			q := fmt.Sprintf("%s/copilot/query?level_keyword=%s&page=%d&limit=%d&order_by=hot", s.prts.BaseURL(), url.QueryEscape(kw), page, limit)
			lastQuery = &q
			items, err := s.prts.QueryCopilots(ctx, kw, page, limit, "hot")
			if err != nil {
				if st, ok := err.(*prtsinfra.StatusError); ok {
					lastErr = fmt.Errorf("作业站请求失败: HTTP %d", st.StatusCode)
				} else {
					lastErr = err
				}
				continue
			}
			succeeded = true
			for _, raw := range items {
				r := jsval.Record(raw)
				if r == nil || jsval.Text(r["status"]) != "PUBLIC" || r["not_enough_rating"] == true {
					continue
				}
				if avail, ok := r["available"].(bool); ok && !avail {
					continue
				}
				if id, ok := jsval.Integer(r["id"]); ok {
					if _, dup := seenIDs[id]; dup {
						continue
					}
					seenIDs[id] = struct{}{}
				}
				kwReliable = append(kwReliable, raw)
				if merge {
					reliable = append(reliable, raw)
				}
			}
		}
		if !merge {
			if cands := RankActivityCopilotsForStage(kwReliable, stage, sidVal, sel); len(cands) > 0 {
				return &StageCandidateResult{Stage: stage, StageID: stageID, Query: lastQuery, Candidates: cands}, nil
			}
		}
	}
	if merge && len(reliable) > 0 {
		if cands := RankActivityCopilotsForStage(reliable, stage, sidVal, sel); len(cands) > 0 {
			return &StageCandidateResult{Stage: stage, StageID: stageID, Query: lastQuery, Candidates: cands}, nil
		}
	}
	if !succeeded && lastErr != nil {
		return nil, lastErr
	}
	return &StageCandidateResult{Stage: stage, StageID: stageID, Query: lastQuery, Candidates: []CopilotCandidate{}}, nil
}

func CanUseCurrentMapFallback(preflight NavigationResult) bool {
	return preflight.State == "blocked" && preflight.ReasonCode != nil && *preflight.ReasonCode == "navigation-resource-unavailable" &&
		preflight.Activity.Code != nil && *preflight.Activity.Code != "" && len(preflight.Activity.Stages) > 0
}

func (s *Service) FindActivityCopilotCandidates(ctx context.Context, clientType string, opts DiscoveryOptions) (*Candidates, error) {
	if strings.TrimSpace(clientType) == "" {
		clientType = DefaultClientType
	}
	var preflight NavigationResult
	if opts.Preflight != nil {
		preflight = *opts.Preflight
	} else {
		loaded, err := s.Check(ctx, clientType)
		if err != nil {
			return nil, err
		}
		preflight = loaded
	}
	resp := &Candidates{
		Execution: DiscoveryExecution{Mode: "manual-selection-required"},
		Source:    DiscoverySource{Provider: "prts.maa.plus", Endpoint: "/copilot/query", OrderBy: "hot"},
		Ranking:   []string{"仅保留公开、可用且评分充足的作业", "评分等级和评分比例优先", "同等评分按上传时间、热度和浏览量排序"},
		Preflight: preflight,
		Stages:    []StageCandidateResult{},
	}
	fallback := opts.AllowCurrentMap && CanUseCurrentMapFallback(preflight)
	if preflight.State != "ready" && !fallback {
		resp.State, resp.Reason = "blocked", preflight.Reason
		return resp, nil
	}
	code := derefPtr(preflight.Activity.Code)
	pat, patErr := regexp.Compile(`(?i)^` + regexp.QuoteMeta(code) + `-(?:\d+|EX-\d+|S-\d+|MO-\d+|TR-\d+)$`)
	var stages []string
	for _, raw := range preflight.Activity.Stages {
		st := strings.ToUpper(strings.TrimSpace(raw))
		if st != "" && (patErr != nil || pat.MatchString(st)) && !slices.Contains(stages, st) {
			stages = append(stages, st)
		}
	}
	sort.SliceStable(stages, func(i, j int) bool { return compareActivityStageCodes(stages[i], stages[j]) < 0 })
	if len(stages) > maxDiscoveryStages {
		stages = stages[:maxDiscoveryStages]
	}
	if len(stages) == 0 {
		resp.State, resp.Reason = "blocked", "当前活动未提供可精确匹配的关卡列表，未查询作业站。"
		return resp, nil
	}
	results := make([]StageCandidateResult, len(stages))
	var wg sync.WaitGroup
	for i, st := range stages {
		wg.Add(1)
		go func(idx int, stage string) {
			defer wg.Done()
			res, err := s.queryStageCandidates(ctx, stage, opts.Selection)
			if err != nil {
				results[idx] = StageCandidateResult{Stage: stage, Candidates: []CopilotCandidate{}, Error: err.Error()}
				return
			}
			results[idx] = *res
		}(i, st)
	}
	wg.Wait()
	sets, err := s.findMatchingCopilotSets(ctx, preflight.Activity, stages, opts.Selection)
	if err != nil || sets == nil {
		sets = []CopilotSetMatch{}
	}
	var topSet *CopilotSetMatch
	if len(sets) > 0 {
		cp := sets[0]
		topSet = &cp
	}
	candCount := 0
	for _, r := range results {
		candCount += len(r.Candidates)
	}
	resp.Stages = results
	if candCount > 0 || topSet != nil {
		resp.State = "candidates-ready"
		if fallback {
			resp.Reason = "未找到主页自动导航资源。请先手动进入当前活动关卡地图；系统将仅尝试在该地图内识别并运行作业。"
			resp.NavigationMode = "current-map-fallback"
		} else {
			resp.Reason = "已按当前活动的明确关卡代号找到候选作业，请选择后再执行。"
			resp.NavigationMode = "home-navigation"
		}
		resp.MatchingSet, resp.MatchingSets = topSet, sets
		return resp, nil
	}
	resp.State, resp.Reason = "blocked", "未找到满足可靠性条件的活动作业，未生成执行计划。"
	return resp, nil
}

// --- Set Substitution ---

func (s *Service) resolveSetSubstitutions(ctx context.Context, plan Plan, selected []PlanEntry, sel SelectionContext) (Plan, []ActivitySubstitution, []ActivitySkippedStage) {
	ops := sel.UsableOperators
	if len(ops) == 0 {
		ops = sel.OwnedOperators
	}
	if len(selected) == 0 || len(ops) == 0 {
		return plan, nil, nil
	}
	replacements := map[string]ActivitySubstitution{}
	skipped := map[string]ActivitySkippedStage{}
	for _, entry := range selected {
		key := entryKey(entry)
		item, err := s.prts.GetCopilot(ctx, entry.CopilotID)
		if err != nil {
			continue
		}
		missing := FindMissingOperators(parseContent(item), ops)
		if missing.Count == 0 {
			continue
		}
		allowed := CanRunWithOperators(&missing, sel.Preferences.Map())
		candSel := sel
		candSel.OwnedOperators = ops
		cand := s.findStageSubstitute(ctx, entry, candSel)
		if s.logger != nil {
			cid, cMiss, cTitle := 0, -1, ""
			if cand != nil {
				cid, cMiss, cTitle = cand.ID, cand.MissingOperatorCount, cand.Title
			}
			s.logger.Debug("activity substitution probe", "stage", entry.DisplayStage, "stageId", entry.StageID,
				"copilotId", entry.CopilotID, "mode", entry.Mode, "usable", len(ops), "missing", missing.Count,
				"allowed", allowed, "candidateId", cid, "candidateMissing", cMiss, "candidateTitle", cTitle)
		}
		if cand != nil && cand.MissingOperatorCount == 0 {
			replacements[key] = ActivitySubstitution{entry.ItemIndex, entry.DisplayStage, entry.Mode, entry.CopilotID, cand.ID, cand.Title, missing.Names}
			continue
		}
		if allowed {
			continue
		}
		if cand == nil {
			skipped[key] = ActivitySkippedStage{entry.ItemIndex, entry.DisplayStage, entry.Mode, entry.CopilotID, "没有找到适合当前干员 Box 的作业", missing.Names}
			continue
		}
		replacements[key] = ActivitySubstitution{entry.ItemIndex, entry.DisplayStage, entry.Mode, entry.CopilotID, cand.ID, cand.Title, missing.Names}
	}
	if len(replacements) == 0 && len(skipped) == 0 {
		return plan, nil, nil
	}
	modified := plan
	modified.Entries = make([]PlanEntry, 0, len(plan.Entries))
	for _, entry := range plan.Entries {
		key := entryKey(entry)
		if _, drop := skipped[key]; drop {
			continue
		}
		if rep, ok := replacements[key]; ok {
			entry.OriginalCopilotID = entry.CopilotID
			entry.CopilotID = rep.CopilotID
		}
		modified.Entries = append(modified.Entries, entry)
	}
	subs := make([]ActivitySubstitution, 0, len(replacements))
	for _, r := range replacements {
		subs = append(subs, r)
	}
	skips := make([]ActivitySkippedStage, 0, len(skipped))
	for _, sk := range skipped {
		skips = append(skips, sk)
	}
	return modified, subs, skips
}

func (s *Service) findStageSubstitute(ctx context.Context, entry PlanEntry, sel SelectionContext) *CopilotCandidate {
	if cands := s.stageSubstituteCandidates(ctx, entry, sel); len(cands) > 0 {
		return &cands[0]
	}
	return nil
}

func (s *Service) stageSubstituteCandidates(ctx context.Context, entry PlanEntry, sel SelectionContext) []CopilotCandidate {
	res, err := s.queryStageCandidatesByID(ctx, entry.StageID, entry.DisplayStage, &sel)
	if err != nil || res == nil {
		return nil
	}
	cands := make([]CopilotCandidate, 0, len(res.Candidates))
	for _, c := range res.Candidates {
		if !c.Allowed || c.ID == entry.CopilotID || (entry.Mode == "raid" && c.PresetFormation) ||
			(entry.StageID != "" && c.StageName != "" && c.StageName != entry.StageID) {
			continue
		}
		cands = append(cands, c)
	}
	sort.SliceStable(cands, func(i, j int) bool {
		if cands[i].MissingOperatorCount != cands[j].MissingOperatorCount {
			return cands[i].MissingOperatorCount < cands[j].MissingOperatorCount
		}
		return cands[i].RatingLevel > cands[j].RatingLevel
	})
	return cands
}

func (s *Service) nextStageCandidate(ctx context.Context, entry PlanEntry, tried map[int]struct{}, sel SelectionContext) *CopilotCandidate {
	for _, c := range s.stageSubstituteCandidates(ctx, entry, sel) {
		if _, seen := tried[c.ID]; !seen && c.ID != entry.CopilotID {
			cp := c
			return &cp
		}
	}
	return nil
}

func entryKey(e PlanEntry) string {
	if e.Key != "" {
		return e.Key
	}
	return fmt.Sprintf("%d:%d:%s", e.ItemIndex, e.CopilotID, e.Mode)
}

func appendSkippedPending(result *ExecutionResult, plan Plan, skipped []ActivitySkippedStage) {
	if result == nil || len(skipped) == 0 {
		return
	}
	if result.Data == nil {
		result.Data = map[string]any{}
	}
	pending, _ := result.Data["pending"].([]any)
	for _, entry := range plan.Entries {
		for _, sk := range skipped {
			if entry.ItemIndex == sk.ItemIndex && entry.CopilotID == sk.CopilotID && entry.Mode == sk.Mode {
				pending = append(pending, map[string]any{
					"key": entry.Key, "itemIndex": entry.ItemIndex, "copilotId": entry.CopilotID,
					"stageId": entry.StageID, "displayStage": entry.DisplayStage, "mode": entry.Mode,
				})
				break
			}
		}
	}
	result.Data["pending"] = pending
}

// --- Discovery Helpers ---

func optRecordStr(r map[string]any, key string) *string {
	if v, ok := r[key].(string); ok {
		return stringPtr(v)
	}
	return nil
}

func stagesFromAny(v any) []string {
	if out := strictStringSlice(v); out != nil {
		return out
	}
	return []string{}
}

func toArrayValues(v any) []any {
	if arr, ok := v.([]any); ok {
		return arr
	}
	if jsval.Truthy(v) {
		return []any{v}
	}
	return nil
}

func referencesTask(values any, taskName string) bool {
	for _, v := range toArrayValues(values) {
		if s, ok := v.(string); ok && s == taskName {
			return true
		}
		if strings.HasSuffix(jsval.String(v), "@"+taskName) {
			return true
		}
	}
	return false
}

func activityRecordFromInfo(info *Info) map[string]any {
	if info == nil {
		return map[string]any{}
	}
	rec := map[string]any{"stages": info.Stages}
	if info.Code != nil {
		rec["code"] = *info.Code
	}
	if info.Name != nil {
		rec["name"] = *info.Name
	}
	if info.Source != nil {
		rec["source"] = *info.Source
	}
	return rec
}

func derefPtr(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func compareActivityStageCodes(left, right string) int {
	if ln, rn := activityStageNumber(left), activityStageNumber(right); ln != nil && rn != nil && *ln != *rn {
		if *ln < *rn {
			return -1
		}
		return 1
	}
	return strings.Compare(left, right)
}

func averageRunPlanRating(entries []RunPlanEntry) float64 {
	if len(entries) == 0 {
		return 0
	}
	total := 0.0
	for _, e := range entries {
		total += e.RatingLevel
	}
	return total / float64(len(entries))
}
