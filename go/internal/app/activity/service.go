package activity

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"maps"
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
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
	prtsinfra "github.com/mps233/la-pluma/go/internal/infra/prts"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

const (
	defaultResourceRefreshInterval = 6 * time.Hour
	activityCacheTTL               = 24 * 60 * 60 * 1000
	resourceCollectionCacheWindow  = 60 * time.Second
	resourceCacheTTL               = 5 * time.Minute
	stageZoneCacheTTL              = 5 * time.Minute
	defaultPenguinBaseURL          = "https://penguin-stats.io/PenguinStats/api/v2"
	defaultFallbackTTL             = 30 * time.Minute
	defaultFallbackTimeout         = 5 * time.Second
	defaultPRTSTimeout             = 12 * time.Second
	defaultPRTSMaxAttempts         = 3
)

var (
	stagePrefixPattern        = regexp.MustCompile(`(?i)^([A-Z]{1,8})-`)
	sideStoryReopenPattern    = regexp.MustCompile(`(?i)^SSReopen-`)
	penguinStagePrefixPattern = regexp.MustCompile(`(?i)^([A-Z]{2,5})-`)
	activityStagePattern      = regexp.MustCompile(`-(\d+)$`)
	autoNavigableStagePattern = regexp.MustCompile(`^[A-Z0-9]+-\d+$`)
	activityNamePattern       = regexp.MustCompile(`「([^」]+)」`)
	activityCodePatterns      = []*regexp.Regexp{
		regexp.MustCompile(`(?i)\(([A-Z]{2,3})-\d+`),
		regexp.MustCompile(`(?i)([A-Z]{2,3})-\d+`),
		regexp.MustCompile(`(?i)SideStory[:\s]+.*?([A-Z]{2,3})-\d+`),
		regexp.MustCompile(`(?i)\b([A-Z]{2,3})-\d+\b`),
	}
	clientServers = map[string]string{"Official": "CN", "Bilibili": "CN", "YostarEN": "US", "YostarJP": "JP", "YostarKR": "KR"}
)

type Options struct {
	Paths                   config.Paths
	Logger                  *slog.Logger
	Now                     func() time.Time
	HTTPClient              HTTPClient
	PRTSBaseURL             string
	PenguinBaseURL          string
	PRTSTimeout             time.Duration
	PRTSMaxAttempts         int
	PRTSSleep               func(ctx context.Context, duration time.Duration) error
	FallbackTTL             time.Duration
	FallbackTimeout         time.Duration
	ConfigLoader            ConfigLoader
	OperBoxLoader           OperBoxLoader
	ActivityCache           ActivityCacheStore
	StageResolver           StageResolver
	ResourceDir             ResourceDirProvider
	NavigationLog           NavigationLog
	Executor                Executor
	PlanProvider            PlanProvider
	PlanExecutor            PlanExecutor
	LeaseRunner             LeaseRunner
	ResourceUpdater         ResourceUpdater
	CurrentMapPreparer      CurrentMapPreparer
	ActivityProvider        ActivityProvider
	ResourceRefreshInterval time.Duration
	StageActivityPath       string
}

type Service struct {
	paths                   config.Paths
	logger                  *slog.Logger
	now                     func() time.Time
	http                    HTTPClient
	stageActivityPath       string
	fallback                *FallbackService
	resource                *ResourceIndex
	prts                    *prtsClient
	configLoader            ConfigLoader
	operBoxLoader           OperBoxLoader
	activityCache           ActivityCacheStore
	stageResolver           StageResolver
	resourceDir             ResourceDirProvider
	navigationLog           NavigationLog
	currentSource           ActivityProvider
	executor                Executor
	planProvider            PlanProvider
	planExecutor            PlanExecutor
	lease                   LeaseRunner
	resourceUpdater         ResourceUpdater
	currentMapPreparer      CurrentMapPreparer
	refreshInterval         time.Duration
	cacheMu                 sync.Mutex
	memoryCache             map[string]Info
	resourceCollectionMu    sync.Mutex
	resourceCollectionCache map[string]struct {
		val      bool
		cachedAt int64
	}
	refreshMu               sync.Mutex
	resourceRefreshAttempts map[string]time.Time
	zoneMu                  sync.Mutex
	zoneCache               *struct {
		exp    time.Time
		byCode map[string]string
	}
}

func NewWithOptions(o Options) *Service {
	now, logger, hc := o.Now, o.Logger, o.HTTPClient
	if now == nil {
		now = time.Now
	}
	if logger == nil {
		logger = slog.Default()
	}
	if hc == nil {
		hc = httpclient.Default()
	}
	saPath := o.StageActivityPath
	if saPath == "" {
		saPath = o.Paths.StageActivityPath()
	}
	res := NewResourceIndexWithNow(o.Paths, now)
	s := &Service{
		paths: o.Paths, logger: logger, now: now, http: hc, stageActivityPath: saPath, resource: res,
		fallback:     NewFallbackService(FallbackOptions{BaseURL: o.PenguinBaseURL, HTTPClient: hc, Timeout: o.FallbackTimeout, CacheTTL: o.FallbackTTL, Now: now, Logger: logger}),
		prts:         NewPRTSClient(PRTSOptions{BaseURL: o.PRTSBaseURL, HTTPClient: hc, Timeout: o.PRTSTimeout, MaxAttempts: o.PRTSMaxAttempts, Sleep: o.PRTSSleep}),
		configLoader: o.ConfigLoader, operBoxLoader: o.OperBoxLoader, activityCache: o.ActivityCache,
		stageResolver: o.StageResolver, resourceDir: o.ResourceDir, navigationLog: o.NavigationLog, currentSource: o.ActivityProvider,
		executor: o.Executor, planProvider: o.PlanProvider, planExecutor: o.PlanExecutor, lease: o.LeaseRunner,
		resourceUpdater: o.ResourceUpdater, currentMapPreparer: o.CurrentMapPreparer, refreshInterval: o.ResourceRefreshInterval,
		memoryCache: map[string]Info{}, resourceRefreshAttempts: map[string]time.Time{},
		resourceCollectionCache: make(map[string]struct {
			val      bool
			cachedAt int64
		}),
	}
	if s.configLoader == nil {
		s.configLoader = &fileConfigLoader{dir: o.Paths.UserConfigDir()}
	}
	if s.operBoxLoader == nil {
		s.operBoxLoader = &fileOperBoxLoader{path: o.Paths.OperBoxPath()}
	}
	if s.activityCache == nil {
		s.activityCache = &fileActivityCacheStore{path: o.Paths.UserConfigPath("activity-cache.json")}
	}
	if s.stageResolver == nil {
		s.stageResolver = res
	}
	if s.refreshInterval <= 0 {
		s.refreshInterval = defaultResourceRefreshInterval
	}
	if s.navigationLog == nil {
		s.navigationLog = &defaultNavigationLog{executor: o.Executor}
	}
	return s
}

func (s *Service) Now() time.Time {
	if s == nil || s.now == nil {
		return time.Now()
	}
	return s.now()
}

func (s *Service) ProgressPath() string {
	return filepath.Join(s.paths.DataDir, "activity-copilot-progress.json")
}

func (s *Service) ClearResourceCache() {
	s.cacheMu.Lock()
	s.memoryCache = map[string]Info{}
	s.cacheMu.Unlock()
	s.resourceCollectionMu.Lock()
	s.resourceCollectionCache = make(map[string]struct {
		val      bool
		cachedAt int64
	})
	s.resourceCollectionMu.Unlock()
	s.zoneMu.Lock()
	s.zoneCache = nil
	s.zoneMu.Unlock()
}

type fileConfigLoader struct{ dir string }

func (l *fileConfigLoader) Load(configType string) (map[string]any, error) {
	v, err := jsonstore.Read(filepath.Join(l.dir, configType+".json"), nil)
	if err != nil {
		return nil, err
	}
	rec, _ := v.(map[string]any)
	return rec, nil
}

type fileOperBoxLoader struct{ path string }

func (l *fileOperBoxLoader) LoadOperBox(_ context.Context) (any, error) {
	return jsonstore.Read(l.path, map[string]any{})
}

type fileActivityCacheStore struct{ path string }

func (s *fileActivityCacheStore) Load(_ context.Context) (map[string]any, error) {
	v, err := jsonstore.Read(s.path, map[string]any{})
	if err != nil {
		return map[string]any{}, err
	}
	if rec, ok := v.(map[string]any); ok {
		return rec, nil
	}
	return map[string]any{}, nil
}
func (s *fileActivityCacheStore) Save(_ context.Context, value map[string]any) error {
	return jsonstore.Write(s.path, value, true)
}

// --- Current Activity Detection ---

func (s *Service) CurrentActivity(ctx context.Context, clientType string) (*Info, error) {
	if strings.TrimSpace(clientType) == "" {
		clientType = DefaultClientType
	}
	now := s.now()
	s.cacheMu.Lock()
	entry, exists := s.memoryCache[clientType]
	s.cacheMu.Unlock()
	var staleCandidate *Info
	if exists && entry.Code != nil && *entry.Code != "" && !activityHasEnded(entry, now) {
		cp := entry
		staleCandidate = &cp
	}
	if exists {
		if cached, ok := validCachedActivity(entry, now); ok {
			full := s.withFullActivityStages(activeActivity(cached, entry.Timestamp, entry.Timestamp))
			return &full, nil
		}
		s.cacheMu.Lock()
		delete(s.memoryCache, clientType)
		s.cacheMu.Unlock()
	}

	persisted, _ := s.activityCache.Load(ctx)
	hadPersistedEntry := false
	if pe := jsval.Record(persisted[clientType]); pe != nil {
		hadPersistedEntry = true
		info, ts, ttl := infoFromPersisted(pe)
		info.Timestamp, info.TTL = &ts, &ttl
		if cached, ok := validCachedActivity(info, now); ok {
			s.cacheMu.Lock()
			s.memoryCache[clientType] = info
			s.cacheMu.Unlock()
			upd := &ts
			if ts == 0 {
				v := now.UnixMilli()
				upd = &v
			}
			full := s.withFullActivityStages(activeActivity(cached, upd, upd))
			return &full, nil
		}
		if code, ok := pe["code"].(string); ok && code != "" && staleCandidate == nil && !activityHasEnded(info, now) {
			staleCandidate = &info
		}
	}

	nowPtr := func() *int64 { v := now.UnixMilli(); return &v }
	finish := func(info Info) (*Info, error) {
		cached := s.cacheActivity(ctx, clientType, info)
		full := s.withFullActivityStages(activeActivity(cached, nowPtr(), nowPtr()))
		return &full, nil
	}

	failMsg := ""
	sourceSucceeded := false
	if sa, err := s.GetStageActivityInfo(ctx, clientType, now); err != nil {
		failMsg = err.Error()
	} else {
		sourceSucceeded = true
		if sa != nil && sa.Code != "" {
			info := infoFromWindow(sa.Code, sa.Name, sa.Source, sa.StartTime, sa.EndTime, sa.Stages)
			info.StageDetails = slices.Clone(sa.StageDetails)
			return finish(info)
		}
	}
	if s.executor != nil {
		if run, err := runQueryCommand(ctx, s.executor, "activity", clientType); err != nil {
			failMsg = err.Error()
		} else {
			sourceSucceeded = true
			if name, code := parseMAAActivityOutput(commandStdout(run)); code != "" {
				return finish(Info{Code: &code, Name: name, Source: stringPtr("maa"), Stages: []string{}})
			}
		}
	}
	if fb, err := s.fallback.GetFallbackActivity(ctx, clientType); err != nil {
		failMsg = err.Error()
	} else {
		sourceSucceeded = true
		if fb != nil && fb.Code != "" {
			return finish(infoFromWindow(fb.Code, fb.Name, fb.Source, fb.StartTime, fb.EndTime, fb.Stages))
		}
	}
	if sourceSucceeded {
		if hadPersistedEntry {
			delete(persisted, clientType)
			_ = s.activityCache.Save(ctx, persisted)
		}
		return &Info{Stages: []string{}, Status: "none"}, nil
	}
	if staleCandidate != nil {
		st := *staleCandidate
		st.Status, st.Failure, st.DataUpdatedAt, st.LastSuccessAt = "stale", nil, st.Timestamp, st.Timestamp
		if failMsg != "" {
			st.Failure = &Failure{Source: "maa", Message: failMsg}
		}
		full := s.withFullActivityStages(st)
		return &full, nil
	}
	status := "none"
	var failure *Failure
	if failMsg != "" {
		status, failure = "unavailable", &Failure{Source: "maa", Message: failMsg}
	}
	return &Info{Stages: []string{}, Status: status, Failure: failure}, nil
}

func activityHasEnded(entry Info, now time.Time) bool {
	end, ok := timeValueMillis(entry.EndTime)
	return ok && end > 0 && now.UnixMilli() >= end
}

func runQueryCommand(ctx context.Context, executor Executor, command string, args ...string) (domainrun.DTO, error) {
	if u, ok := executor.(UntrackedExecutor); ok {
		return u.RunCommandUntracked(ctx, command, args)
	}
	return executor.RunCommand(ctx, command, args, "", "", true)
}

func validCachedActivity(entry Info, now time.Time) (Info, bool) {
	if entry.Code == nil || *entry.Code == "" || entry.Timestamp == nil || *entry.Timestamp == 0 {
		return Info{}, false
	}
	ttl := int64(activityCacheTTL)
	if entry.TTL != nil && *entry.TTL != 0 {
		ttl = *entry.TTL
	}
	exp := *entry.Timestamp + ttl
	if end, ok := timeValueMillis(entry.EndTime); ok && end > 0 && end < exp {
		exp = end
	}
	if now.UnixMilli() >= exp {
		return Info{}, false
	}
	entry.Timestamp, entry.TTL, entry.Status, entry.DataUpdatedAt, entry.LastSuccessAt, entry.Failure = nil, nil, "", nil, nil, nil
	return entry, true
}

func activeActivity(info Info, upd, last *int64) Info {
	info.Status, info.Failure, info.DataUpdatedAt, info.LastSuccessAt = "active", nil, upd, last
	return info
}

func (s *Service) withFullActivityStages(info Info) Info {
	if info.Code != nil && *info.Code != "" {
		if stages, err := s.resource.ListActivityStageCodes(*info.Code); err == nil && len(stages) > 0 {
			info.Stages = stages
		}
	}
	if info.Stages == nil {
		info.Stages = []string{}
	}
	return info
}

func (s *Service) cacheActivity(ctx context.Context, clientType string, info Info) Info {
	nowMS, ttl := s.now().UnixMilli(), int64(activityCacheTTL)
	cached := info
	cached.Timestamp, cached.TTL, cached.Status, cached.DataUpdatedAt, cached.LastSuccessAt, cached.Failure = &nowMS, &ttl, "", nil, nil, nil
	s.cacheMu.Lock()
	s.memoryCache[clientType] = cached
	s.cacheMu.Unlock()
	_ = s.activityCache.Save(ctx, map[string]any{clientType: cached})
	return info
}

func infoFromWindow(code, name, source string, start int64, end *int64, stages []string) Info {
	info := Info{Code: stringPtr(code), Name: stringPtr(name), Source: stringPtr(source), Stages: slices.Clone(stages)}
	if info.Stages == nil {
		info.Stages = []string{}
	}
	if start != 0 {
		info.StartTime = start
	}
	if end != nil {
		info.EndTime = *end
	}
	return info
}

func infoFromPersisted(e map[string]any) (Info, int64, int64) {
	ttl, ts := int64(activityCacheTTL), int64(0)
	if n, ok := jsval.Number(e["ttl"]); ok && n != 0 {
		ttl = int64(n)
	}
	if n, ok := jsval.Number(e["timestamp"]); ok {
		ts = int64(n)
	}
	info := Info{Stages: []string{}, StartTime: e["startTime"], EndTime: e["endTime"]}
	if v, ok := e["code"].(string); ok {
		info.Code = &v
	}
	if v, ok := e["name"].(string); ok {
		info.Name = &v
	}
	if v, ok := e["source"].(string); ok {
		info.Source = &v
	}
	if stages := strictStringSlice(e["stages"]); len(stages) > 0 {
		info.Stages = stages
	}
	if rawDetails := jsval.Array(e["stageDetails"]); len(rawDetails) > 0 {
		details := make([]StageDetail, 0, len(rawDetails))
		for _, item := range rawDetails {
			rec := jsval.Record(item)
			if val := strings.TrimSpace(jsval.StringOrEmpty(rec["value"])); val != "" {
				details = append(details, StageDetail{
					Value:             val,
					Display:           strings.TrimSpace(jsval.StringOrEmpty(rec["display"])),
					Drop:              strings.TrimSpace(jsval.StringOrEmpty(rec["drop"])),
					OrundumEfficiency: strings.TrimSpace(jsval.StringOrEmpty(rec["orundumEfficiency"])),
				})
			}
		}
		if len(details) > 0 {
			info.StageDetails = details
		}
	}
	return info, ts, ttl
}

func parseMAAActivityOutput(output string) (*string, string) {
	var name *string
	if m := activityNamePattern.FindStringSubmatch(output); m != nil && m[1] != "" {
		name = stringPtr(m[1])
	}
	for _, pat := range activityCodePatterns {
		if m := pat.FindStringSubmatch(output); m != nil {
			if code := strings.ToUpper(m[1]); code != "" {
				return name, code
			}
		}
	}
	return name, ""
}

func timeValueMillis(v any) (int64, bool) {
	switch t := v.(type) {
	case nil:
		return 0, false
	case string:
		s := strings.TrimSpace(t)
		if s == "" {
			return 0, false
		}
		if n, err := strconv.ParseInt(s, 10, 64); err == nil {
			return n, true
		}
		for _, l := range []string{time.RFC3339Nano, time.RFC3339, "2006-01-02T15:04:05", "2006-01-02 15:04:05", timefmt.DateLayout} {
			if parsed, err := time.Parse(l, s); err == nil {
				return parsed.UnixMilli(), true
			}
		}
		return 0, false
	default:
		if n, ok := jsval.Number(v); ok {
			return int64(n), true
		}
		return 0, false
	}
}

// --- StageActivityV2 & Resource Collection ---

func NormalizeClientType(ct string) string {
	switch strings.ToLower(strings.TrimSpace(ct)) {
	case "txwy":
		return "txwy"
	case "yostaren":
		return "YostarEN"
	case "yostarjp":
		return "YostarJP"
	case "yostarkr":
		return "YostarKR"
	default:
		return "Official"
	}
}

func ParseStageActivityTime(value, tz any) (int64, bool) {
	text, ok := value.(string)
	if !ok {
		return 0, false
	}
	t, err := time.Parse("2006/01/02 15:04:05", text)
	if err != nil {
		return 0, false
	}
	offset := 8.0
	if n, ok := jsval.Number(tz); ok {
		offset = n
	}
	return t.UTC().UnixMilli() - int64(offset*60*60*1000), true
}

func activityClientRecord(data any, clientType string) map[string]any {
	root := jsval.Record(data)
	raw := root[NormalizeClientType(clientType)]
	if !jsval.Truthy(raw) {
		raw = root["Official"]
	}
	return jsval.Record(raw)
}

func SelectCurrentStageActivity(data any, clientType string, now time.Time) *StageActivity {
	sideStory := jsval.Record(activityClientRecord(data, clientType)["sideStoryStage"])
	if sideStory == nil {
		return nil
	}
	nowMS := now.UnixMilli()
	type cand struct {
		act *StageActivity
		key string
	}
	var active []cand
	for key, rawVal := range sideStory {
		raw := jsval.Record(rawVal)
		act, stages := jsval.Record(raw["Activity"]), jsval.Array(raw["Stages"])
		if act == nil || len(stages) == 0 {
			continue
		}
		start, ok := ParseStageActivityTime(act["UtcStartTime"], act["TimeZone"])
		if !ok || start > nowMS {
			continue
		}
		var endPtr *int64
		if end, ok := ParseStageActivityTime(act["UtcExpireTime"], act["TimeZone"]); ok {
			if end <= nowMS {
				continue
			}
			endPtr = &end
		}
		var stageVals []string
		var stageDetails []StageDetail
		counts, order := map[string]int{}, []string{}
		for _, rs := range stages {
			rec := jsval.Record(rs)
			v := strings.TrimSpace(jsval.StringOrEmpty(rec["Value"]))
			if v == "" {
				continue
			}
			stageVals = append(stageVals, v)
			detail := StageDetail{
				Value:             v,
				Display:           strings.TrimSpace(jsval.StringOrEmpty(rec["Display"])),
				Drop:              strings.TrimSpace(jsval.StringOrEmpty(rec["Drop"])),
				OrundumEfficiency: strings.TrimSpace(jsval.StringOrNullish(rec["OrundumEfficiency"])),
			}
			stageDetails = append(stageDetails, detail)
			if !sideStoryReopenPattern.MatchString(v) {
				if m := stagePrefixPattern.FindStringSubmatch(v); m != nil {
					p := strings.ToUpper(m[1])
					if counts[p] == 0 {
						order = append(order, p)
					}
					counts[p]++
				}
			}
		}
		if len(stageVals) == 0 {
			continue
		}
		sort.SliceStable(order, func(i, j int) bool { return counts[order[i]] > counts[order[j]] })
		code := "SSReopen"
		if len(order) > 0 {
			code = order[0]
		}
		name := key
		if sn, ok := act["StageName"].(string); ok && sn != "" {
			name = sn
		} else if tip, ok := act["Tip"].(string); ok && tip != "" {
			name = tip
		}
		minReq := raw["MinimumRequired"]
		if !jsval.Truthy(minReq) {
			minReq = nil
		}
		active = append(active, cand{&StageActivity{Code: code, Name: name, Source: "stage-activity", StartTime: start, EndTime: endPtr, Stages: stageVals, StageDetails: stageDetails, MinimumRequired: minReq}, key})
	}
	sort.SliceStable(active, func(i, j int) bool {
		if active[i].act.StartTime != active[j].act.StartTime {
			return active[i].act.StartTime > active[j].act.StartTime
		}
		return active[i].key < active[j].key
	})
	if len(active) == 0 {
		return nil
	}
	return active[0].act
}

func (s *Service) GetStageActivityInfo(_ context.Context, clientType string, now time.Time) (*StageActivity, error) {
	v, err := readJSONFile(s.stageActivityPath)
	if err != nil {
		return nil, err
	}
	return SelectCurrentStageActivity(v, clientType, now), nil
}

func IsResourceCollectionOpen(data any, clientType string, now time.Time) bool {
	res := jsval.Record(activityClientRecord(data, clientType)["resourceCollection"])
	if res == nil || res["IsResourceCollection"] != true {
		return false
	}
	start, ok := ParseStageActivityTime(res["UtcStartTime"], res["TimeZone"])
	if !ok || start > now.UnixMilli() {
		return false
	}
	if end, ok := ParseStageActivityTime(res["UtcExpireTime"], res["TimeZone"]); ok && end <= now.UnixMilli() {
		return false
	}
	return true
}

func (s *Service) IsResourceCollectionOpenNow(_ context.Context, clientType string, now time.Time) bool {
	key, nowMS := NormalizeClientType(clientType), now.UnixMilli()
	s.resourceCollectionMu.Lock()
	c, ok := s.resourceCollectionCache[key]
	s.resourceCollectionMu.Unlock()
	if ok && absInt64(nowMS-c.cachedAt) < resourceCollectionCacheWindow.Milliseconds() {
		return c.val
	}
	v, err := readJSONFile(s.stageActivityPath)
	if err != nil {
		return false
	}
	open := IsResourceCollectionOpen(v, key, now)
	s.resourceCollectionMu.Lock()
	s.resourceCollectionCache[key] = struct {
		val      bool
		cachedAt int64
	}{open, nowMS}
	s.resourceCollectionMu.Unlock()
	return open
}

// --- Penguin Fallback ---

type FallbackOptions struct {
	BaseURL           string
	HTTPClient        HTTPClient
	Timeout, CacheTTL time.Duration
	Now               func() time.Time
	Logger            *slog.Logger
}

type fallbackCall struct {
	done  chan struct{}
	value *PenguinActivity
	err   error
}

type FallbackService struct {
	baseURL           string
	httpClient        HTTPClient
	timeout, cacheTTL time.Duration
	now               func() time.Time
	logger            *slog.Logger
	mu                sync.Mutex
	cache             map[string]struct {
		ts  time.Time
		val *PenguinActivity
	}
	inFlight map[string]*fallbackCall
}

func NewFallbackService(o FallbackOptions) *FallbackService {
	base := strings.TrimRight(strings.TrimSpace(o.BaseURL), "/")
	if base == "" {
		base = defaultPenguinBaseURL
	}
	if o.Timeout <= 0 {
		o.Timeout = defaultFallbackTimeout
	}
	if o.CacheTTL <= 0 {
		o.CacheTTL = defaultFallbackTTL
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.Logger == nil {
		o.Logger = slog.Default()
	}
	if o.HTTPClient == nil {
		o.HTTPClient = httpclient.Default()
	}
	return &FallbackService{
		baseURL: base, httpClient: o.HTTPClient, timeout: o.Timeout, cacheTTL: o.CacheTTL, now: o.Now, logger: o.Logger,
		cache: make(map[string]struct {
			ts  time.Time
			val *PenguinActivity
		}), inFlight: map[string]*fallbackCall{},
	}
}

func activeExistence(item any, server string, now int64) (int64, *int64, bool) {
	ex := jsval.Record(jsval.Record(jsval.Record(item)["existence"])[server])
	if ex == nil || !jsval.Truthy(ex["exist"]) {
		return 0, nil, false
	}
	open, ok := jsval.Number(ex["openTime"])
	if !ok || open > float64(now) {
		return 0, nil, false
	}
	var closePtr *int64
	if cl, ok := jsval.Number(ex["closeTime"]); ok {
		if cl <= float64(now) {
			return 0, nil, false
		}
		v := int64(cl)
		closePtr = &v
	}
	return int64(open), closePtr, true
}

func SelectCurrentPenguinActivity(zones, stages any, server string, now int64) *PenguinActivity {
	zoneList, stageList := jsval.Array(zones), jsval.Array(stages)
	if zoneList == nil || stageList == nil {
		return nil
	}
	type az struct {
		zone  map[string]any
		open  int64
		close *int64
	}
	var active []az
	for _, rz := range zoneList {
		z := jsval.Record(rz)
		if z != nil && z["type"] == "ACTIVITY" {
			if op, cl, ok := activeExistence(z, server, now); ok {
				active = append(active, az{z, op, cl})
			}
		}
	}
	sort.SliceStable(active, func(i, j int) bool { return active[i].open > active[j].open })
	for _, c := range active {
		var codes []string
		counts, order := map[string]int{}, []string{}
		for _, rs := range stageList {
			st := jsval.Record(rs)
			if st == nil || !equalJSONScalar(st["zoneId"], c.zone["zoneId"]) {
				continue
			}
			if _, _, ok := activeExistence(st, server, now); !ok {
				continue
			}
			if code := strings.TrimSpace(jsval.StringOrEmpty(st["code"])); code != "" {
				codes = append(codes, code)
				if m := penguinStagePrefixPattern.FindStringSubmatch(code); m != nil {
					p := strings.ToUpper(m[1])
					if counts[p] == 0 {
						order = append(order, p)
					}
					counts[p]++
				}
			}
		}
		sort.SliceStable(codes, func(i, j int) bool { return naturalCompare(codes[i], codes[j]) < 0 })
		sort.SliceStable(order, func(i, j int) bool { return counts[order[i]] > counts[order[j]] })
		if len(order) == 0 {
			continue
		}
		code := order[0]
		name := code
		if zn, ok := c.zone["zoneName"].(string); ok && zn != "" {
			name = zn
		} else if zh, ok := jsval.Record(c.zone["zoneName_i18n"])["zh"].(string); ok && zh != "" {
			name = zh
		}
		return &PenguinActivity{Code: code, Name: name, Source: "penguin", StartTime: c.open, EndTime: c.close, Stages: codes}
	}
	return nil
}

func (s *FallbackService) GetFallbackActivity(ctx context.Context, clientType string) (*PenguinActivity, error) {
	server, ok := clientServers[clientType]
	if !ok {
		return nil, nil
	}
	s.mu.Lock()
	if c, ok := s.cache[server]; ok && s.now().Sub(c.ts) < s.cacheTTL {
		s.mu.Unlock()
		return c.val, nil
	}
	if call, ok := s.inFlight[server]; ok {
		s.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-call.done:
			return call.value, call.err
		}
	}
	call := &fallbackCall{done: make(chan struct{})}
	s.inFlight[server] = call
	s.mu.Unlock()

	go func() {
		rCtx, cancel := context.WithTimeout(context.Background(), s.timeout)
		defer cancel()
		type res struct {
			v   any
			err error
		}
		zCh, sCh := make(chan res, 1), make(chan res, 1)
		go func() {
			v, e := s.fetchJSON(rCtx, fmt.Sprintf("%s/zones?server=%s", s.baseURL, url.QueryEscape(server)))
			zCh <- res{v, e}
		}()
		go func() {
			v, e := s.fetchJSON(rCtx, fmt.Sprintf("%s/stages?server=%s", s.baseURL, url.QueryEscape(server)))
			sCh <- res{v, e}
		}()
		z, st := <-zCh, <-sCh
		err := z.err
		if err == nil {
			err = st.err
		}
		var val *PenguinActivity
		if err == nil {
			val = SelectCurrentPenguinActivity(z.v, st.v, server, s.now().UnixMilli())
		}
		call.value, call.err = val, err
		s.mu.Lock()
		if err == nil {
			s.cache[server] = struct {
				ts  time.Time
				val *PenguinActivity
			}{s.now(), val}
		}
		delete(s.inFlight, server)
		s.mu.Unlock()
		close(call.done)
	}()

	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-call.done:
		return call.value, call.err
	}
}

func (s *FallbackService) fetchJSON(ctx context.Context, ep string) (any, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, ep, nil)
	if err != nil {
		return nil, err
	}
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, resp.Body)
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	var val any
	dec := json.NewDecoder(resp.Body)
	dec.UseNumber()
	if err := dec.Decode(&val); err != nil {
		return nil, err
	}
	return val, nil
}

// --- Resource Index, Zones & PRTS Client ---

type ResourceIndex struct {
	resourceDir string
	now         func() time.Time
	mu          sync.Mutex
	cache       *struct {
		exp    time.Time
		stages []map[string]any
		byCode map[string]map[string]any
	}
}

func NewResourceIndexWithNow(paths config.Paths, now func() time.Time) *ResourceIndex {
	if now == nil {
		now = time.Now
	}
	return &ResourceIndex{resourceDir: paths.MaaResourceDir(), now: now}
}

func (r *ResourceIndex) ResourceDir() string { return r.resourceDir }

func (r *ResourceIndex) load() ([]map[string]any, map[string]map[string]any, error) {
	r.mu.Lock()
	if c := r.cache; c != nil && c.exp.After(r.now()) {
		r.mu.Unlock()
		return c.stages, c.byCode, nil
	}
	r.mu.Unlock()
	v, err := jsonstore.Read(filepath.Join(r.resourceDir, "stages.json"), nil)
	if err != nil {
		return nil, nil, err
	}
	var stages []map[string]any
	switch t := v.(type) {
	case []any:
		for _, raw := range t {
			if rec := jsval.Record(raw); rec != nil {
				stages = append(stages, rec)
			}
		}
	case map[string]any:
		keys := make([]string, 0, len(t))
		for k := range t {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			if rec := jsval.Record(t[k]); rec != nil {
				stages = append(stages, rec)
			}
		}
	}
	byCode := make(map[string]map[string]any, len(stages))
	for _, rec := range stages {
		if code := jsval.Text(rec["code"]); code != "" {
			byCode[strings.ToUpper(code)] = rec
		}
	}
	r.mu.Lock()
	r.cache = &struct {
		exp    time.Time
		stages []map[string]any
		byCode map[string]map[string]any
	}{r.now().Add(resourceCacheTTL), stages, byCode}
	r.mu.Unlock()
	return stages, byCode, nil
}

func (r *ResourceIndex) StageID(_ context.Context, code string) (string, bool) {
	_, byCode, err := r.load()
	if err != nil {
		return "", false
	}
	if sid, ok := byCode[strings.ToUpper(strings.TrimSpace(code))]["stageId"].(string); ok && sid != "" {
		return sid, true
	}
	return "", false
}

func (r *ResourceIndex) ListActivityStageCodes(activityCode string) ([]string, error) {
	stages, _, err := r.load()
	if err != nil {
		return nil, err
	}
	prefix := strings.ToUpper(strings.TrimSpace(activityCode)) + "-"
	if prefix == "-" {
		return []string{}, nil
	}
	type entry struct {
		code string
		num  int
	}
	seen, list := map[string]bool{}, []entry{}
	for _, st := range stages {
		code := strings.ToUpper(strings.TrimSpace(jsval.Text(st["code"])))
		if !strings.HasPrefix(code, prefix) || seen[code] {
			continue
		}
		if num, err := strconv.Atoi(strings.TrimPrefix(code, prefix)); err == nil && num >= 0 {
			seen[code] = true
			list = append(list, entry{code, num})
		}
	}
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].num != list[j].num {
			return list[i].num < list[j].num
		}
		return list[i].code < list[j].code
	})
	out := make([]string, len(list))
	for i, e := range list {
		out[i] = e.code
	}
	return out, nil
}

func (s *Service) StageZoneName(code string) string {
	code = strings.ToUpper(strings.TrimSpace(code))
	if code == "" {
		return ""
	}
	return s.loadStageZones()[code]
}

func (s *Service) supportsSpecialStageNavigation(activityCode string) bool {
	prefix := strings.ToUpper(strings.TrimSpace(activityCode)) + "-"
	if prefix == "-" {
		return false
	}
	for code, name := range s.loadStageZones() {
		if name != "" && strings.HasPrefix(code, prefix) && !autoNavigableStagePattern.MatchString(code) {
			return true
		}
	}
	return false
}

func (s *Service) loadStageZones() map[string]string {
	s.zoneMu.Lock()
	if c := s.zoneCache; c != nil && c.exp.After(s.now()) {
		s.zoneMu.Unlock()
		return c.byCode
	}
	s.zoneMu.Unlock()
	byCode := map[string]string{}
	if v, err := jsonstore.Read(filepath.Join(s.paths.DataDir, "stages.json"), nil); err == nil {
		switch t := v.(type) {
		case map[string]any:
			for code, raw := range t {
				if name := strings.TrimSpace(jsval.Text(jsval.Record(raw)["zoneName"])); name != "" {
					byCode[strings.ToUpper(code)] = name
				}
			}
		case []any:
			for _, raw := range t {
				r := jsval.Record(raw)
				code, name := strings.ToUpper(strings.TrimSpace(jsval.Text(r["code"]))), strings.TrimSpace(jsval.Text(r["zoneName"]))
				if code != "" && name != "" {
					byCode[code] = name
				}
			}
		}
	}
	s.zoneMu.Lock()
	s.zoneCache = &struct {
		exp    time.Time
		byCode map[string]string
	}{s.now().Add(stageZoneCacheTTL), byCode}
	s.zoneMu.Unlock()
	return byCode
}

type PRTSOptions struct {
	BaseURL     string
	HTTPClient  HTTPClient
	Timeout     time.Duration
	MaxAttempts int
	Sleep       func(ctx context.Context, duration time.Duration) error
}

type prtsClient struct {
	client   *prtsinfra.Client
	attempts int
}

func NewPRTSClient(o PRTSOptions) *prtsClient {
	if o.Timeout <= 0 {
		o.Timeout = defaultPRTSTimeout
	}
	if o.MaxAttempts <= 0 {
		o.MaxAttempts = defaultPRTSMaxAttempts
	}
	return &prtsClient{
		client:   prtsinfra.New(prtsinfra.Options{BaseURL: o.BaseURL, HTTPClient: o.HTTPClient, Timeout: o.Timeout, Sleep: o.Sleep}),
		attempts: o.MaxAttempts,
	}
}

func (c *prtsClient) BaseURL() string { return c.client.BaseURL() }
func (c *prtsClient) retryPolicy() prtsinfra.RetryPolicy {
	return prtsinfra.RetryPolicy{Attempts: c.attempts, Delay: func(a int) time.Duration { return time.Duration(500*(a+1)) * time.Millisecond }}
}

func unwrapRecord(v any) map[string]any {
	r := jsval.Record(v)
	if d := jsval.Record(r["data"]); d != nil {
		return d
	}
	if r != nil {
		return r
	}
	return map[string]any{}
}

func (c *prtsClient) GetCopilot(ctx context.Context, id int) (map[string]any, error) {
	v, err := c.client.Do(ctx, http.MethodGet, c.BaseURL()+"/copilot/get/"+url.PathEscape(strconv.Itoa(id)), nil)
	if err != nil {
		return nil, err
	}
	return unwrapRecord(v), nil
}

func (c *prtsClient) GetCopilotWithRetry(ctx context.Context, id int) (map[string]any, error) {
	v, err := c.client.DoWithRetry(ctx, http.MethodGet, c.BaseURL()+"/copilot/get/"+url.PathEscape(strconv.Itoa(id)), nil, c.retryPolicy())
	if err == nil {
		return unwrapRecord(v), nil
	}
	msg := errorMessage(err)
	if msg == "" {
		msg = "网络异常"
	}
	return nil, fmt.Errorf("作业读取失败: %s", msg)
}

func (c *prtsClient) QueryCopilots(ctx context.Context, keyword string, page, limit int, orderBy string) ([]any, error) {
	ep := fmt.Sprintf("%s/copilot/query?level_keyword=%s&page=%d&limit=%d&order_by=%s", c.BaseURL(), url.QueryEscape(keyword), page, limit, url.QueryEscape(orderBy))
	v, err := c.client.DoWithRetryFunc(ctx, func() (any, error) {
		val, err := c.client.Do(ctx, http.MethodGet, ep, nil)
		if err != nil {
			return nil, err
		}
		p := jsval.Record(val)
		if p == nil {
			return nil, fmt.Errorf("作业站查询失败: status_code -1")
		}
		if st := jsval.NumberOrZero(p["status_code"]); st != 200 {
			return nil, fmt.Errorf("作业站查询失败: status_code %v", st)
		}
		return val, nil
	}, c.retryPolicy())
	if err != nil {
		return nil, err
	}
	return jsval.Array(jsval.Record(jsval.Record(v)["data"])["data"]), nil
}

func (c *prtsClient) QuerySets(ctx context.Context, keyword string, page, limit int) ([]any, error) {
	v, err := c.client.Do(ctx, http.MethodPost, c.BaseURL()+"/set/query", map[string]any{"keyword": keyword, "page": page, "limit": limit})
	if err != nil {
		return nil, err
	}
	p := jsval.Record(v)
	if p == nil || jsval.NumberOrZero(p["status_code"]) != 200 {
		return []any{}, nil
	}
	return jsval.Array(jsval.Record(p["data"])["data"]), nil
}

// --- Shared Helpers ---

func readJSONFile(path string) (any, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if len(bytes.TrimSpace(data)) == 0 {
		return nil, fmt.Errorf("empty JSON file %s", path)
	}
	return jsval.ParseJSON(data)
}

func copyRecord(s map[string]any) map[string]any {
	if s == nil {
		return map[string]any{}
	}
	return maps.Clone(s)
}

func strictStringSlice(v any) []string {
	switch t := v.(type) {
	case []string:
		return t
	case []any:
		out := make([]string, len(t))
		for i, it := range t {
			out[i] = jsval.StringOrEmpty(it)
		}
		return out
	}
	return nil
}

func stringPtr(v string) *string             { return &v }
func commandStdout(run domainrun.DTO) string { return jsval.Text(jsval.Record(run.Result)["stdout"]) }
func errorMessage(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}
func absInt64(v int64) int64 {
	if v < 0 {
		return -v
	}
	return v
}
func activityStageNumber(stage string) *int {
	if m := activityStagePattern.FindStringSubmatch(stage); m != nil {
		if n, err := strconv.Atoi(m[1]); err == nil {
			return &n
		}
	}
	return nil
}

func equalJSONScalar(l, r any) bool {
	if l == nil || r == nil {
		return l == nil && r == nil
	}
	if ln, ok := jsval.Number(l); ok {
		rn, rok := jsval.Number(r)
		return rok && ln == rn
	}
	if ls, ok := l.(string); ok {
		rs, rok := r.(string)
		return rok && ls == rs
	}
	if lb, ok := l.(bool); ok {
		rb, rok := r.(bool)
		return rok && lb == rb
	}
	return false
}

func naturalCompare(left, right string) int {
	li, ri := 0, 0
	isDigit := func(b byte) bool { return b >= '0' && b <= '9' }
	for li < len(left) && ri < len(right) {
		if isDigit(left[li]) && isDigit(right[ri]) {
			le, re := li, ri
			for le < len(left) && isDigit(left[le]) {
				le++
			}
			for re < len(right) && isDigit(right[re]) {
				re++
			}
			ln, rn := strings.TrimLeft(left[li:le], "0"), strings.TrimLeft(right[ri:re], "0")
			if len(ln) != len(rn) {
				return len(ln) - len(rn)
			}
			if ln != rn {
				return strings.Compare(ln, rn)
			}
			li, ri = le, re
			continue
		}
		if left[li] != right[ri] {
			return strings.Compare(left[li:], right[ri:])
		}
		li++
		ri++
	}
	return (len(left) - li) - (len(right) - ri)
}
