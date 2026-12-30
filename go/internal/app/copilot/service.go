package copilot

import (
	"context"
	"fmt"
	"log/slog"
	"maps"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	prtsinfra "github.com/mps233/la-pluma/go/internal/infra/prts"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	defaultPlanTTL                = 30 * time.Minute
	progressFile                  = "copilot-progress.json"
	stageMapCacheTTL              = 5 * time.Minute
	tilePosDirName                = "Arknights-Tile-Pos"
	defaultStageStatsURL          = "https://penguin-stats.io/PenguinStats/api/v2/stages?server=CN"
	PRTSRequestCode               = "COPILOT_PRTS_REQUEST_FAILED"
	levelCatalogPath              = "/arknights/level?language=zh_cn"
	levelCatalogTTL               = 6 * time.Hour
	levelCatalogFailureTTL        = time.Minute
	levelCatalogTimeout           = 12 * time.Second
	defaultBattleProgressInterval = 5 * time.Second
)

var (
	presetFormationPattern   = regexp.MustCompile(`(?i)_s\d+$`)
	navigationStagePattern   = regexp.MustCompile(`(?i)\b(?:[A-Z]{1,5}|\d{1,2})-(?:(?:EX|S|MO|TR)-)?\d+\b`)
	loadedCopilotFilePattern = regexp.MustCompile(`"file_name"\s*:\s*"([^"]+)"(?s:.{0,500}?)"what"\s*:\s*"CopilotListLoadTaskFileSuccess"`)
	battleProgressPattern    = regexp.MustCompile(`Kills:\s*(\d{1,4})\s*/\s*(\d{1,4})`)
)

type Content = map[string]any
type HTTPClient = prtsinfra.HTTPClient

type BattleProgress struct {
	Kills int `json:"kills"`
	Total int `json:"total"`
}

type BattleProgressSampler interface {
	Checkpoint(ctx context.Context) string
	ReadLogSince(ctx context.Context, checkpoint string) string
	SampleBattleProgress(ctx context.Context, checkpoint string, expectedTotal *int) (*BattleProgress, error)
}

type DropRecorder interface{ RecordDrops(payload any) error }

type PlanItem struct {
	ID              int      `json:"id"`
	StageID         string   `json:"stageId"`
	Stage           string   `json:"stage"`
	APCost          *float64 `json:"apCost"`
	PresetFormation bool     `json:"presetFormation"`
	SupportsRaid    bool     `json:"supportsRaid"`
	Difficulty      int      `json:"difficulty"`
	DifficultyMode  string   `json:"difficultyMode"`
	Operators       []any    `json:"operators"`
	Groups          []any    `json:"groups"`
}

type PlanEntry struct {
	Key               string   `json:"key"`
	ItemIndex         int      `json:"itemIndex"`
	CopilotID         int      `json:"copilotId"`
	OriginalCopilotID int      `json:"originalCopilotId,omitempty"`
	StageID           string   `json:"stageId"`
	DisplayStage      string   `json:"displayStage"`
	APCost            *float64 `json:"apCost"`
	Mode              string   `json:"mode"`
	PresetFormation   bool     `json:"presetFormation"`
	Completed         *bool    `json:"completed,omitempty"`
}

type Plan struct {
	SetID   string      `json:"setId"`
	Name    string      `json:"name"`
	Items   []PlanItem  `json:"items"`
	Entries []PlanEntry `json:"entries"`
}

type PlanBuilder func(ctx context.Context, setId, raid string) (*Plan, error)

type planBuildCall struct {
	done chan struct{}
	plan *Plan
	err  error
}

type planCacheEntry struct {
	expiresAt time.Time
	value     *Plan
}

type ServiceOptions struct {
	Paths             config.Paths
	PRTS              *PRTSClient
	PlanTTL           time.Duration
	Now               func() time.Time
	Logger            *slog.Logger
	BattleSampler     BattleProgressSampler
	BattleInterval    time.Duration
	BattleOCRDisabled bool
	ManualExecutor    StepExecutor
	Executor          Executor
	LeaseRunner       LeaseRunner
	DropRecorder      DropRecorder
}

type Service struct {
	paths          config.Paths
	prts           *PRTSClient
	resource       *ResourceIndex
	now            func() time.Time
	planTTL        time.Duration
	logger         *slog.Logger
	battleSampler  BattleProgressSampler
	battleInterval time.Duration
	battleDisabled bool
	executor       Executor
	lease          LeaseRunner
	dropRecorder   DropRecorder
	planMu         sync.Mutex
	planCache      map[string]planCacheEntry
	planInFlight   map[string]*planBuildCall
	progressMu     sync.Mutex
	manual         *ManualManager
}

func NewWithOptions(o ServiceOptions) *Service {
	now := o.Now
	if now == nil {
		now = time.Now
	}
	ttl := o.PlanTTL
	if ttl <= 0 {
		ttl = defaultPlanTTL
	}
	prts := o.PRTS
	if prts == nil {
		prts = NewPRTSClient(PRTSClientOptions{})
	}
	logger := o.Logger
	if logger == nil {
		logger = slog.Default()
	}
	bi := o.BattleInterval
	if bi <= 0 {
		bi = defaultBattleProgressInterval
	}
	s := &Service{
		paths: o.Paths, prts: prts, resource: NewResourceIndex(o.Paths), now: now, planTTL: ttl, logger: logger,
		battleSampler: o.BattleSampler, battleInterval: bi, battleDisabled: o.BattleOCRDisabled,
		executor: o.Executor, lease: o.LeaseRunner, dropRecorder: o.DropRecorder,
		planCache: map[string]planCacheEntry{}, planInFlight: map[string]*planBuildCall{},
	}
	me := o.ManualExecutor
	if me == nil {
		me = s.ManualStepExecutor()
	}
	s.manual = NewManualManagerWithOptions(s.BuildPlan, me, ManualOptions{Now: now})
	return s
}

func (s *Service) PRTS() *PRTSClient        { return s.prts }
func (s *Service) Resource() *ResourceIndex { return s.resource }
func (s *Service) Paths() config.Paths      { return s.paths }
func (s *Service) Manual() *ManualManager   { return s.manual }
func (s *Service) ProgressPath() string     { return filepath.Join(s.paths.DataDir, progressFile) }

func (s *Service) SampleBattleProgress(ctx context.Context, checkpoint string, expectedTotal *int) *BattleProgress {
	if s == nil || s.battleSampler == nil {
		return nil
	}
	p, err := s.battleSampler.SampleBattleProgress(ctx, checkpoint, expectedTotal)
	if err != nil {
		return nil
	}
	return p
}

func (s *Service) BuildPlan(ctx context.Context, setId, raid string) (*Plan, error) {
	plan, err := s.cachedPlan(ctx, setId, raid)
	if err != nil {
		return nil, err
	}
	completed := progressSet(s.LoadProgress()[plan.SetID])
	res := &Plan{SetID: plan.SetID, Name: plan.Name, Items: plan.Items, Entries: make([]PlanEntry, len(plan.Entries))}
	for i, e := range plan.Entries {
		_, done := completed[e.Key]
		e.Completed = &done
		res.Entries[i] = e
	}
	return res, nil
}

func (s *Service) cachedPlan(ctx context.Context, setId, raid string) (*Plan, error) {
	if raid == "" {
		raid = "normal"
	}
	key := setId + "\x00" + raid
	s.planMu.Lock()
	if c, ok := s.planCache[key]; ok && c.expiresAt.After(s.now()) {
		s.planMu.Unlock()
		return c.value, nil
	}
	if call, ok := s.planInFlight[key]; ok {
		s.planMu.Unlock()
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-call.done:
			return call.plan, call.err
		}
	}
	call := &planBuildCall{done: make(chan struct{})}
	s.planInFlight[key] = call
	s.planMu.Unlock()

	plan, err := s.BuildPlanUncached(ctx, setId, raid)
	s.planMu.Lock()
	if err == nil {
		s.planCache[key] = planCacheEntry{expiresAt: s.now().Add(s.planTTL), value: plan}
	}
	call.plan, call.err = plan, err
	delete(s.planInFlight, key)
	s.planMu.Unlock()
	close(call.done)
	return plan, err
}

func (s *Service) BuildPlanUncached(ctx context.Context, setId, raid string) (*Plan, error) {
	if raid == "" {
		raid = "normal"
	}
	set, err := s.prts.GetSet(ctx, setId)
	if err != nil {
		return nil, err
	}
	setRec := jsval.Record(set)
	ids := jsval.Array(setRec["copilot_ids"])
	type itemRaw struct {
		id      int
		content Content
	}
	contents, stageNames := make([]itemRaw, 0, len(ids)), make([]string, 0, len(ids))
	for _, idVal := range ids {
		data, err := s.prts.GetCopilot(ctx, jsval.String(idVal))
		if err != nil {
			return nil, err
		}
		cid, _ := jsval.Integer(idVal)
		content := ParseCopilotContent(data)
		contents = append(contents, itemRaw{cid, content})
		stageNames = append(stageNames, ContentStageName(content))
	}
	stageCodes := s.resource.StageCodeMap(ctx, stageNames, s.prts.StageStats)
	items := make([]PlanItem, 0, len(contents))
	for _, c := range contents {
		stageName := ContentStageName(c.content)
		info := stageCodes[stageName]
		display := info.Code
		if display == "" {
			display = GetNavigationStage(c.content)
		}
		if display == "" {
			display = "prts://" + jsval.String(c.id)
		}
		preset := IsPresetFormationCopilot(c.content)
		difficulty, difficultyMode := ResolveCopilotDifficulty(c.content, preset)
		opers, groups := ContentOpers(c.content), ContentGroups(c.content)
		if opers == nil {
			opers = []any{}
		}
		if groups == nil {
			groups = []any{}
		}
		var apPtr *float64
		if info.APCost > 0 {
			v := info.APCost
			apPtr = &v
		}
		items = append(items, PlanItem{
			ID: c.id, StageID: stageName, Stage: display, APCost: apPtr,
			PresetFormation: preset, SupportsRaid: !preset, Difficulty: difficulty, DifficultyMode: difficultyMode,
			Operators: opers, Groups: groups,
		})
	}
	modes := []string{"normal"}
	if raid == "both" {
		modes = []string{"normal", "raid"}
	} else if raid == "raid" {
		modes = []string{"raid"}
	}
	entries := make([]PlanEntry, 0, len(items)*len(modes))
	for idx, it := range items {
		for _, mode := range modes {
			if mode == "raid" && !it.SupportsRaid {
				continue
			}
			entries = append(entries, PlanEntry{
				Key: fmt.Sprintf("%d:%d:%s", idx, it.ID, mode), ItemIndex: idx, CopilotID: it.ID,
				StageID: it.StageID, DisplayStage: it.Stage, APCost: it.APCost, Mode: mode, PresetFormation: it.PresetFormation,
			})
		}
	}
	name := jsval.Text(setRec["name"])
	if name == "" {
		name = "作业集 " + setId
	}
	return &Plan{SetID: setId, Name: name, Items: items, Entries: entries}, nil
}

func (s *Service) LoadProgress() map[string][]string {
	val, err := jsonstore.Read(s.ProgressPath(), map[string]any{})
	if err != nil {
		return map[string][]string{}
	}
	rec := jsval.Record(val)
	out := make(map[string][]string, len(rec))
	for id, raw := range rec {
		if arr, ok := raw.([]any); ok {
			keys := make([]string, 0, len(arr))
			for _, e := range arr {
				if k, ok := e.(string); ok {
					keys = append(keys, k)
				}
			}
			out[id] = keys
		}
	}
	return out
}

func (s *Service) MarkCompleted(setId string, keys []string) error {
	s.progressMu.Lock()
	defer s.progressMu.Unlock()
	progress := s.LoadProgress()
	existing := progress[setId]
	if existing == nil {
		existing = []string{}
	}
	for _, k := range keys {
		if !slices.Contains(existing, k) {
			existing = append(existing, k)
		}
	}
	progress[setId] = existing
	return s.saveProgressLocked(progress)
}

func (s *Service) ResetProgress(setId any) error {
	s.progressMu.Lock()
	defer s.progressMu.Unlock()
	progress := s.LoadProgress()
	delete(progress, jsval.String(setId))
	return s.saveProgressLocked(progress)
}

func (s *Service) saveProgressLocked(progress map[string][]string) error {
	if progress == nil {
		progress = map[string][]string{}
	}
	if err := jsonstore.Write(s.ProgressPath(), progress, true); err != nil {
		return apperrors.WithStatus("COPILOT_PROGRESS_WRITE_FAILED", "保存作业集进度失败", http.StatusInternalServerError, false, map[string]any{"path": s.ProgressPath(), "error": err.Error()})
	}
	return nil
}

// --- PRTS Client ---

type PRTSClientOptions struct {
	BaseURL, StageStatsURL string
	HTTPClient             HTTPClient
	Timeout                time.Duration
	MaxAttempts            int
	Sleep                  func(context.Context, time.Duration) error
}

type levelCatalogCache struct {
	expiresAt time.Time
	byCode    map[string][]string
	byName    map[string]string
}

type PRTSClient struct {
	client        *prtsinfra.Client
	stageStatsURL string
	attempts      int
	levelMu       sync.Mutex
	levelCache    *levelCatalogCache
}

func NewPRTSClient(o PRTSClientOptions) *PRTSClient {
	if o.StageStatsURL == "" {
		o.StageStatsURL = defaultStageStatsURL
	}
	if o.MaxAttempts <= 0 {
		o.MaxAttempts = 3
	}
	if o.Timeout <= 0 {
		o.Timeout = 15 * time.Second
	}
	return &PRTSClient{
		client:        prtsinfra.New(prtsinfra.Options{BaseURL: o.BaseURL, HTTPClient: o.HTTPClient, Timeout: o.Timeout, Sleep: o.Sleep}),
		stageStatsURL: o.StageStatsURL,
		attempts:      o.MaxAttempts,
	}
}

func (c *PRTSClient) BaseURL() string { return c.client.BaseURL() }

func (c *PRTSClient) retryPolicy() prtsinfra.RetryPolicy {
	return prtsinfra.RetryPolicy{Attempts: c.attempts, Delay: func(a int) time.Duration { return time.Duration(500*(a+1)) * time.Millisecond }}
}

func (c *PRTSClient) GetSet(ctx context.Context, setId string) (map[string]any, error) {
	v, err := c.fetchJSON(ctx, http.MethodGet, fmt.Sprintf("%s/set/get?id=%s", c.BaseURL(), url.QueryEscape(setId)), nil)
	return jsval.Record(v), err
}

func (c *PRTSClient) GetSetRaw(ctx context.Context, setId string) (map[string]any, error) {
	v, err := c.doJSON(ctx, http.MethodGet, fmt.Sprintf("%s/set/get?id=%s", c.BaseURL(), url.QueryEscape(setId)), nil)
	return jsval.Record(v), err
}

func (c *PRTSClient) GetCopilot(ctx context.Context, id string) (map[string]any, error) {
	v, err := c.fetchJSON(ctx, http.MethodGet, fmt.Sprintf("%s/copilot/get/%s", c.BaseURL(), url.PathEscape(id)), nil)
	return jsval.Record(v), err
}

func (c *PRTSClient) GetCopilotRaw(ctx context.Context, id string) (map[string]any, error) {
	v, err := c.doJSON(ctx, http.MethodGet, fmt.Sprintf("%s/copilot/get/%s", c.BaseURL(), url.PathEscape(id)), nil)
	return jsval.Record(v), err
}

func (c *PRTSClient) QueryCopilots(ctx context.Context, keyword string, page, limit int, orderBy string) ([]any, error) {
	ep := fmt.Sprintf("%s/copilot/query?level_keyword=%s&page=%d&limit=%d&order_by=%s", c.BaseURL(), url.QueryEscape(keyword), page, limit, url.QueryEscape(orderBy))
	return c.queryDataArray(ctx, http.MethodGet, ep, nil)
}

func (c *PRTSClient) QueryCopilotsWithDocument(ctx context.Context, levelKeyword, document string, page, limit int, orderBy string) ([]any, error) {
	q := url.Values{}
	if kw := strings.TrimSpace(levelKeyword); kw != "" {
		q.Set("level_keyword", kw)
	}
	if doc := strings.TrimSpace(document); doc != "" {
		q.Set("document", doc)
	}
	q.Set("page", strconv.Itoa(max(page, 1)))
	q.Set("limit", strconv.Itoa(max(limit, 1)))
	if ob := strings.TrimSpace(orderBy); ob != "" {
		q.Set("order_by", ob)
	}
	q.Set("desc", "true")
	ep := fmt.Sprintf("%s/copilot/query?%s", c.BaseURL(), q.Encode())
	return c.queryDataArray(ctx, http.MethodGet, ep, nil)
}

func (c *PRTSClient) QuerySets(ctx context.Context, keyword string, page, limit int) ([]any, error) {
	return c.queryDataArray(ctx, http.MethodPost, c.BaseURL()+"/set/query", map[string]any{"keyword": keyword, "page": page, "limit": limit})
}

func (c *PRTSClient) queryDataArray(ctx context.Context, method, ep string, body any) ([]any, error) {
	payload, err := c.doJSON(ctx, method, ep, body)
	if err != nil {
		return nil, err
	}
	rec := jsval.Record(payload)
	if code, ok := jsval.Number(rec["status_code"]); !ok || code != 200 {
		return []any{}, nil
	}
	return append([]any{}, jsval.Array(jsval.Record(rec["data"])["data"])...), nil
}

func (c *PRTSClient) ResolveStageIDs(ctx context.Context, query string) []string {
	norm := strings.ToUpper(strings.TrimSpace(query))
	if norm == "" {
		return nil
	}
	cat := c.levelCatalog(ctx)
	if cat == nil {
		return nil
	}
	if ids := cat.byCode[norm]; len(ids) > 0 {
		return slices.Clone(ids)
	}
	if id := cat.byName[strings.TrimSpace(query)]; id != "" {
		return []string{id}
	}
	return nil
}

func (c *PRTSClient) levelCatalog(ctx context.Context) *levelCatalogCache {
	c.levelMu.Lock()
	defer c.levelMu.Unlock()
	now := time.Now()
	if c.levelCache != nil && c.levelCache.expiresAt.After(now) {
		if len(c.levelCache.byCode) == 0 && len(c.levelCache.byName) == 0 {
			return nil
		}
		return c.levelCache
	}
	cat, err := c.fetchLevelCatalog(ctx)
	if err != nil {
		c.levelCache = &levelCatalogCache{expiresAt: now.Add(levelCatalogFailureTTL)}
		return nil
	}
	c.levelCache = cat
	return cat
}

func (c *PRTSClient) fetchLevelCatalog(ctx context.Context) (*levelCatalogCache, error) {
	fCtx, cancel := context.WithTimeout(ctx, levelCatalogTimeout)
	defer cancel()
	payload, err := c.doJSON(fCtx, http.MethodGet, c.BaseURL()+levelCatalogPath, nil)
	if err != nil {
		return nil, err
	}
	rec := jsval.Record(payload)
	if code, ok := jsval.Number(rec["status_code"]); !ok || code != 200 {
		return nil, fmt.Errorf("关卡列表返回失败")
	}
	items := jsval.Array(rec["data"])
	if len(items) == 0 {
		return nil, fmt.Errorf("关卡列表为空")
	}
	type cand struct {
		id   string
		rank int
	}
	cands, nameIDs := map[string][]cand{}, map[string]map[string]bool{}
	for _, raw := range items {
		lvl := jsval.Record(raw)
		sid := cleanStageSearchID(jsval.Text(lvl["stage_id"]))
		if sid == "" {
			continue
		}
		if disp := strings.ToUpper(strings.TrimSpace(jsval.Text(lvl["cat_three"]))); disp != "" {
			cands[disp] = append(cands[disp], cand{sid, 0})
			for rank, suf := range []string{"（标准）", "（简单）", "（磨难）"} {
				if base, ok := strings.CutSuffix(disp, suf); ok {
					if base = strings.TrimSpace(base); base != "" && base != disp {
						cands[base] = append(cands[base], cand{sid, rank + 1})
					}
					break
				}
			}
		}
		if name := strings.TrimSpace(jsval.Text(lvl["name"])); name != "" {
			if nameIDs[name] == nil {
				nameIDs[name] = map[string]bool{}
			}
			nameIDs[name][sid] = true
		}
	}
	byCode, byName := make(map[string][]string, len(cands)), map[string]string{}
	for code, list := range cands {
		sort.SliceStable(list, func(i, j int) bool { return list[i].rank < list[j].rank })
		var ids []string
		for _, item := range list {
			if !slices.Contains(ids, item.id) {
				ids = append(ids, item.id)
			}
		}
		byCode[code] = ids
	}
	for name, ids := range nameIDs {
		if len(ids) == 1 {
			for id := range ids {
				byName[name] = id
			}
		}
	}
	return &levelCatalogCache{expiresAt: time.Now().Add(levelCatalogTTL), byCode: byCode, byName: byName}, nil
}

func (c *PRTSClient) StageStats(ctx context.Context) ([]any, error) {
	if c.stageStatsURL == "" || c.stageStatsURL == "-" {
		return nil, nil
	}
	v, err := c.fetchJSON(ctx, http.MethodGet, c.stageStatsURL, nil)
	return jsval.Array(v), err
}

func (c *PRTSClient) fetchJSON(ctx context.Context, method, ep string, body any) (any, error) {
	v, err := c.client.DoWithRetryFunc(ctx, func() (any, error) {
		p, err := c.client.Do(ctx, method, ep, body)
		if err != nil {
			return nil, err
		}
		rec := jsval.Record(p)
		if rec == nil {
			return p, nil
		}
		if code, ok := jsval.Number(rec["status_code"]); ok && code != 0 && code != 200 {
			msg := jsval.Text(rec["message"])
			if msg == "" {
				msg = "作业站返回失败"
			}
			return nil, fmt.Errorf("%s", msg)
		}
		if data := rec["data"]; jsval.Truthy(data) {
			return data, nil
		}
		return p, nil
	}, c.retryPolicy())
	if err != nil {
		return nil, prtsRequestError(err)
	}
	return v, nil
}

func (c *PRTSClient) doJSON(ctx context.Context, method, ep string, body any) (any, error) {
	v, err := c.client.DoWithRetry(ctx, method, ep, body, c.retryPolicy())
	if err != nil {
		return nil, prtsRequestError(err)
	}
	return v, nil
}

func prtsRequestError(cause error) *apperrors.Error {
	msg := "网络异常"
	if cause != nil && cause.Error() != "" {
		msg = cause.Error()
	}
	return apperrors.WithStatus(PRTSRequestCode, "作业站请求失败: "+msg, http.StatusBadGateway, true, map[string]any{"cause": msg})
}

// --- Resource Index ---

type StageCodeInfo struct {
	Code   string
	APCost float64
}

type ResourceIndex struct {
	resourceDir, gameDataDir string
	now                      func() time.Time
	mu                       sync.Mutex
	stageMaps                map[string]struct {
		exp time.Time
		val map[string]StageCodeInfo
	}
	tileNames *struct {
		dir   string
		exp   time.Time
		names []string
	}
	stageRecord map[string]struct {
		exp    time.Time
		byCode map[string][]map[string]any
	}
}

func NewResourceIndex(paths config.Paths) *ResourceIndex {
	r := &ResourceIndex{resourceDir: paths.MaaResourceDir(), gameDataDir: paths.DataDir, now: time.Now}
	r.ClearCache()
	return r
}

func (r *ResourceIndex) ResourceDir() string { return r.resourceDir }

func (r *ResourceIndex) ClearCache() {
	r.mu.Lock()
	r.stageMaps = make(map[string]struct {
		exp time.Time
		val map[string]StageCodeInfo
	})
	r.tileNames = nil
	r.stageRecord = make(map[string]struct {
		exp    time.Time
		byCode map[string][]map[string]any
	})
	r.mu.Unlock()
}

func (r *ResourceIndex) HasStageTile(stageID string) bool {
	if stageID = strings.TrimSpace(stageID); stageID == "" {
		return true
	}
	dirs := []string{filepath.Join(r.resourceDir, tilePosDirName), filepath.Join(filepath.Dir(r.resourceDir), "MaaResource", "resource", tilePosDirName)}
	r.mu.Lock()
	defer r.mu.Unlock()
	inspected := false
	for _, dir := range dirs {
		if info, err := os.Stat(dir); err != nil || !info.IsDir() {
			continue
		}
		inspected = true
		for _, name := range r.tileFilenamesLocked(dir) {
			if strings.HasPrefix(name, stageID+"-") || strings.HasPrefix(name, stageID+"#") {
				return true
			}
		}
	}
	return !inspected
}

func (r *ResourceIndex) StageByCode(code string) (map[string]any, bool, error) {
	recs, err := r.stageRecordsByCode(code)
	if err != nil || len(recs) == 0 {
		return nil, false, err
	}
	return recs[0], true, nil
}

func (r *ResourceIndex) StageIDsByCode(code string) []string {
	recs, err := r.stageRecordsByCode(code)
	if err != nil || len(recs) == 0 {
		return nil
	}
	var ids []string
	for _, rec := range recs {
		sid := cleanStageSearchID(jsval.Text(rec["stageId"]))
		if sid == "" {
			sid = cleanStageSearchID(jsval.Text(rec["id"]))
		}
		if sid != "" && !slices.Contains(ids, sid) {
			ids = append(ids, sid)
		}
	}
	return ids
}

func (r *ResourceIndex) stageRecordsByCode(code string) ([]map[string]any, error) {
	norm := strings.ToUpper(strings.TrimSpace(code))
	if norm == "" {
		return nil, nil
	}
	cat, err := r.loadStageCatalog()
	if err != nil {
		return nil, err
	}
	return cat[norm], nil
}

func (r *ResourceIndex) loadStageCatalog() (map[string][]map[string]any, error) {
	key := r.resourceDir + "\x00" + r.gameDataDir
	r.mu.Lock()
	if c, ok := r.stageRecord[key]; ok && c.exp.After(r.now()) {
		r.mu.Unlock()
		return c.byCode, nil
	}
	r.mu.Unlock()

	paths := []string{filepath.Join(r.resourceDir, "stages.json"), filepath.Join(filepath.Dir(r.resourceDir), "MaaResource", "resource", "stages.json")}
	if strings.TrimSpace(r.gameDataDir) != "" {
		paths = append(paths, filepath.Join(r.gameDataDir, "stages.json"))
	}
	byCode, loaded := map[string][]map[string]any{}, false
	var lastErr error
	for _, p := range paths {
		v, err := jsonstore.Read(p, nil)
		if err != nil {
			lastErr = err
			continue
		}
		loaded = true
		for _, rec := range stageRecords(v) {
			code := strings.ToUpper(strings.TrimSpace(jsval.Text(rec["code"])))
			if code == "" {
				continue
			}
			if strings.TrimSpace(jsval.Text(rec["stageId"])) == "" {
				if id := strings.TrimSpace(jsval.Text(rec["id"])); id != "" {
					rec["stageId"] = id
				}
			}
			byCode[code] = append(byCode[code], rec)
		}
	}
	if !loaded && lastErr != nil {
		return nil, lastErr
	}
	r.mu.Lock()
	r.stageRecord[key] = struct {
		exp    time.Time
		byCode map[string][]map[string]any
	}{r.now().Add(stageMapCacheTTL), byCode}
	r.mu.Unlock()
	return byCode, nil
}

func cleanStageSearchID(stageID string) string {
	stageID, _, _ = strings.Cut(strings.TrimSpace(stageID), "#")
	stageID = strings.TrimSuffix(strings.TrimSuffix(stageID, "_perm"), "_rep")
	return strings.TrimSpace(stageID)
}

func (r *ResourceIndex) StageCodeMap(ctx context.Context, stageIDs []string, stats func(context.Context) ([]any, error)) map[string]StageCodeInfo {
	var norm []string
	for _, id := range stageIDs {
		if id != "" && !slices.Contains(norm, id) {
			norm = append(norm, id)
		}
	}
	if len(norm) == 0 {
		return map[string]StageCodeInfo{}
	}
	sort.Strings(norm)
	key := strings.Join(norm, "\x00")

	r.mu.Lock()
	if c, ok := r.stageMaps[key]; ok && c.exp.After(r.now()) {
		out := maps.Clone(c.val)
		r.mu.Unlock()
		return out
	}
	res := r.loadStageCodeMapLocal(norm)
	r.mu.Unlock()

	missing := map[string]bool{}
	for _, id := range stageIDs {
		if id != "" && (res[id].Code == "" || res[id].APCost == 0) {
			missing[id] = true
		}
	}
	if len(missing) > 0 && stats != nil {
		if stages, err := stats(ctx); err == nil {
			for _, raw := range stages {
				st := jsval.Record(raw)
				sid := jsval.StringOrNullish(st["stageId"])
				if st != nil && jsval.Truthy(st["code"]) && missing[sid] {
					res[sid] = StageCodeInfo{Code: jsval.String(st["code"]), APCost: nonNegFloat(jsval.NumberOrZero(st["apCost"]))}
				}
			}
		}
	}
	r.mu.Lock()
	r.stageMaps[key] = struct {
		exp time.Time
		val map[string]StageCodeInfo
	}{r.now().Add(stageMapCacheTTL), maps.Clone(res)}
	r.mu.Unlock()
	return res
}

func (r *ResourceIndex) loadStageCodeMapLocal(stageIDs []string) map[string]StageCodeInfo {
	res := map[string]StageCodeInfo{}
	tileDir := filepath.Join(r.resourceDir, tilePosDirName)
	names := r.tileFilenamesLocked(tileDir)
	for _, sid := range stageIDs {
		for _, name := range names {
			if strings.HasSuffix(name, ".json") && (strings.HasPrefix(name, sid+"-") || strings.HasPrefix(name, sid+"#")) {
				if v, err := jsonstore.Read(filepath.Join(tileDir, name), nil); err == nil {
					if code := jsval.Text(jsval.Record(v)["code"]); code != "" {
						res[sid] = StageCodeInfo{Code: code}
					}
				}
				break
			}
		}
	}
	if stages, err := jsonstore.Read(filepath.Join(r.resourceDir, "stages.json"), nil); err == nil {
		for _, st := range stageRecords(stages) {
			if !jsval.Truthy(st["stageId"]) || !jsval.Truthy(st["code"]) {
				continue
			}
			sid, code := jsval.String(st["stageId"]), jsval.String(st["code"])
			if existing := res[sid].Code; existing != "" {
				code = existing
			}
			res[sid] = StageCodeInfo{Code: code, APCost: nonNegFloat(jsval.NumberOrZero(st["apCost"]))}
		}
	}
	return res
}

func (r *ResourceIndex) tileFilenamesLocked(tileDir string) []string {
	now := r.now()
	if r.tileNames != nil && r.tileNames.dir == tileDir && r.tileNames.exp.After(now) {
		return r.tileNames.names
	}
	names := []string{}
	if entries, err := os.ReadDir(tileDir); err == nil {
		for _, e := range entries {
			if !e.IsDir() {
				names = append(names, e.Name())
			}
		}
	}
	r.tileNames = &struct {
		dir   string
		exp   time.Time
		names []string
	}{tileDir, now.Add(stageMapCacheTTL), names}
	return names
}

func stageRecords(value any) []map[string]any {
	switch t := value.(type) {
	case []any:
		out := make([]map[string]any, 0, len(t))
		for _, raw := range t {
			if r := jsval.Record(raw); r != nil {
				out = append(out, r)
			}
		}
		return out
	case map[string]any:
		keys := make([]string, 0, len(t))
		for k := range t {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		out := make([]map[string]any, 0, len(keys))
		for _, k := range keys {
			if r := jsval.Record(t[k]); r != nil {
				out = append(out, r)
			}
		}
		return out
	}
	return nil
}

// --- Progress Tracker ---

type ProgressStatus string

const (
	ProgressPending ProgressStatus = "pending"
	ProgressRunning ProgressStatus = "running"
	ProgressSuccess ProgressStatus = "success"
	ProgressFailed  ProgressStatus = "failed"
	ProgressStopped ProgressStatus = "stopped"
	ProgressSkipped ProgressStatus = "skipped"
)

type ProgressEntryResult struct {
	Key       string         `json:"key"`
	ItemIndex int            `json:"itemIndex"`
	CopilotID int            `json:"copilotId"`
	Stage     string         `json:"stage"`
	Mode      string         `json:"mode"`
	Status    ProgressStatus `json:"status"`
	Error     string         `json:"error,omitempty"`
}

type ProgressTracker struct {
	order   []string
	results map[string]*ProgressEntryResult
}

func NewProgressTracker(entries []PlanEntry) *ProgressTracker {
	t := &ProgressTracker{results: map[string]*ProgressEntryResult{}}
	for _, e := range entries {
		k := progressEntryKey(e)
		if _, ok := t.results[k]; !ok {
			t.order = append(t.order, k)
		}
		t.results[k] = &ProgressEntryResult{Key: k, ItemIndex: e.ItemIndex, CopilotID: e.CopilotID, Stage: e.DisplayStage, Mode: e.Mode, Status: ProgressPending}
	}
	return t
}

func progressEntryKey(e PlanEntry) string {
	if e.Key != "" {
		return e.Key
	}
	return fmt.Sprintf("%d:%d:%s", e.ItemIndex, e.CopilotID, e.Mode)
}

func (t *ProgressTracker) Snapshot() []ProgressEntryResult {
	if t == nil {
		return nil
	}
	out := make([]ProgressEntryResult, 0, len(t.order))
	for _, k := range t.order {
		if it := t.results[k]; it != nil {
			out = append(out, *it)
		}
	}
	return out
}

func (t *ProgressTracker) MarkRunning(e PlanEntry) { t.MarkRunningKey(progressEntryKey(e)) }
func (t *ProgressTracker) MarkRunningKey(key string) {
	if t == nil {
		return
	}
	if idx := slices.Index(t.order, key); idx > 0 {
		for i := range idx {
			if it := t.results[t.order[i]]; it != nil && (it.Status == ProgressPending || it.Status == ProgressRunning) {
				it.Status = ProgressSuccess
			}
		}
	}
	t.settle(key, ProgressRunning, "")
}

func (t *ProgressTracker) MarkSettled(e PlanEntry, st ProgressStatus, msg string) {
	t.MarkSettledKey(progressEntryKey(e), st, msg)
}
func (t *ProgressTracker) MarkSettledKey(key string, st ProgressStatus, msg string) {
	if t != nil {
		t.settle(key, st, msg)
	}
}
func (t *ProgressTracker) settle(key string, st ProgressStatus, msg string) {
	if it := t.results[key]; it != nil {
		it.Status, it.Error = st, msg
	}
}
func (t *ProgressTracker) statusOf(key string) ProgressStatus {
	if t != nil && t.results[key] != nil {
		return t.results[key].Status
	}
	return ""
}
func (t *ProgressTracker) MarkGroupSuccess(entries []PlanEntry) {
	if t != nil {
		for _, e := range entries {
			t.settle(progressEntryKey(e), ProgressSuccess, "")
		}
	}
}
func (t *ProgressTracker) SettleRunning(st ProgressStatus, msg string) {
	if t == nil {
		return
	}
	for _, k := range t.order {
		if it := t.results[k]; it != nil && it.Status == ProgressRunning {
			it.Status = st
			if msg != "" {
				it.Error = msg
			}
		}
	}
}

// --- Content, Normalization & Log Parsing ---

func ParseCopilotContent(data any) Content {
	rec := jsval.Record(data)
	if rec == nil {
		return Content{}
	}
	var raw map[string]any
	switch c := rec["content"].(type) {
	case string:
		var parsed any
		if jsval.DecodeJSON([]byte(c), &parsed) == nil {
			raw, _ = parsed.(map[string]any)
		}
	case map[string]any:
		raw = c
	}
	if raw == nil {
		return Content{}
	}
	res := copyRecord(raw)
	if rawDoc, exists := raw["doc"]; exists {
		if doc, ok := rawDoc.(map[string]any); ok && doc != nil {
			nd := copyRecord(doc)
			if _, ok := doc["title"].(string); !ok {
				delete(nd, "title")
			}
			res["doc"] = nd
		} else {
			delete(res, "doc")
		}
	}
	if _, ok := raw["stage_name"].(string); !ok {
		delete(res, "stage_name")
	}
	if _, ok := raw["opers"].([]any); !ok {
		delete(res, "opers")
	}
	if _, ok := raw["groups"].([]any); !ok {
		delete(res, "groups")
	}
	return res
}

func ContentStageName(c Content) string { return jsval.StringOrEmpty(c["stage_name"]) }
func ContentOpers(c Content) []any      { return jsval.Array(c["opers"]) }
func ContentGroups(c Content) []any     { return jsval.Array(c["groups"]) }

func ContentDifficulty(c Content) int {
	if c == nil {
		return 0
	}
	v, ok := jsval.Integer(c["difficulty"])
	if !ok || v < 0 || v > 3 {
		return 0
	}
	return v
}

var (
	copilotBothCuePattern     = regexp.MustCompile(`普通\s*[+/&、，,·与和及]\s*突袭|突袭\s*[+/&、，,·与和及]\s*普通|普突|普通突袭|含突袭|兼容突袭|通吃`)
	copilotNoRaidCuePattern   = regexp.MustCompile(`仅普通|不含突袭|不适用突袭|非突袭|无突袭|不支持突袭`)
	copilotRaidOnlyCuePattern = regexp.MustCompile(`仅突袭|突袭专用|只打突袭`)
)

func ResolveCopilotDifficulty(c Content, presetFormation bool) (int, string) {
	if presetFormation {
		return 1, "normal"
	}
	diff := ContentDifficulty(c)
	switch diff {
	case 1:
		return 1, "normal"
	case 2:
		return 2, "raid"
	case 3:
		return 3, "both"
	}
	doc := jsval.Record(c["doc"])
	title := strings.TrimSpace(jsval.StringOrEmpty(doc["title"]))
	details := strings.TrimSpace(jsval.StringOrEmpty(doc["details"]))
	text := strings.TrimSpace(title + " " + details)
	if text == "" {
		return 0, "unknown"
	}
	if copilotBothCuePattern.MatchString(text) {
		return 0, "both"
	}
	if copilotNoRaidCuePattern.MatchString(text) {
		return 0, "normal"
	}
	if copilotRaidOnlyCuePattern.MatchString(text) {
		return 0, "raid"
	}
	if strings.Contains(title, "突袭") {
		if strings.Contains(title, "普通") {
			return 0, "both"
		}
		return 0, "raid"
	}
	return 0, "unknown"
}

func IsPresetFormationCopilot(c Content) bool {
	return c != nil && len(ContentOpers(c)) == 0 && len(ContentGroups(c)) == 0 && presetFormationPattern.MatchString(ContentStageName(c))
}

func GetNavigationStage(c Content) string {
	if c == nil {
		return ""
	}
	title := ""
	if doc := jsval.Record(c["doc"]); doc != nil && doc["title"] != nil {
		title = strings.TrimSpace(jsval.String(doc["title"]))
	}
	if m := navigationStagePattern.FindString(title); m != "" {
		return m
	}
	if title != "" {
		return title
	}
	return ContentStageName(c)
}

func NormalizeCopilotContentForMAA(c Content) Content {
	if c == nil {
		return c
	}
	norm := func(entries []any) {
		for _, raw := range entries {
			op := jsval.Record(raw)
			req := jsval.Record(op["requirements"])
			declared, ok := jsval.Integer(req["elite"])
			if !ok {
				continue
			}
			if needed := derivedEliteRequirement(op, req); needed > declared {
				req["elite"] = needed
			}
		}
	}
	norm(ContentOpers(c))
	for _, g := range ContentGroups(c) {
		norm(jsval.Array(jsval.Record(g)["opers"]))
	}
	return c
}

func derivedEliteRequirement(op, req map[string]any) int {
	skill, ok := jsval.Integer(op["skill"])
	if !ok || skill < 1 {
		skill = 1
	}
	needed := max(skill-1, 0)
	if sl, ok := jsval.Integer(req["skill_level"]); ok {
		if sl > 7 {
			needed = max(needed, 2)
		} else if sl > 4 {
			needed = max(needed, 1)
		}
	}
	if mod, ok := jsval.Integer(req["module"]); ok && mod > 0 {
		needed = max(needed, 2)
	}
	return needed
}

type StageProgressItem struct {
	Filename, DisplayStage string
	Entry                  *PlanEntry
}

type StageProgress struct {
	Index        int    `json:"index"`
	DisplayStage string `json:"displayStage"`
}

func ExtractLoadedCopilotFiles(logText string) []string {
	matches := loadedCopilotFilePattern.FindAllStringSubmatch(logText, -1)
	out := make([]string, 0, len(matches))
	for _, m := range matches {
		if len(m) > 1 {
			out = append(out, m[1])
		}
	}
	return out
}

func ParseBattleProgress(logText string) *BattleProgress {
	matches := battleProgressPattern.FindAllStringSubmatch(logText, -1)
	if len(matches) == 0 {
		return nil
	}
	last := matches[len(matches)-1]
	kills, err1 := strconv.Atoi(last[1])
	total, err2 := strconv.Atoi(last[2])
	if err1 != nil || err2 != nil || total <= 0 || total > 500 || kills < 0 || kills > total {
		return nil
	}
	return &BattleProgress{Kills: kills, Total: total}
}

func FindCopilotStageProgress(items []StageProgressItem, logText string) *StageProgress {
	files := ExtractLoadedCopilotFiles(logText)
	if len(files) == 0 {
		return nil
	}
	cur := files[len(files)-1]
	for i, it := range items {
		if cur == it.Filename || strings.HasSuffix(cur, it.Filename) {
			return &StageProgress{Index: i, DisplayStage: it.DisplayStage}
		}
	}
	return nil
}

func copyRecord(source map[string]any) map[string]any {
	if source == nil {
		return map[string]any{}
	}
	return maps.Clone(source)
}

func nonNegFloat(v float64) float64 {
	if v < 0 || math.IsNaN(v) {
		return 0
	}
	return v
}
