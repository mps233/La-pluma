package drops

import (
	"fmt"
	"math"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"time"
	_ "time/tzdata"

	"github.com/mps233/la-pluma/go/internal/config"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

const (
	MaxDays         = 365
	defaultStatsTTL = 30 * time.Second
	defaultTimeZone = "Asia/Shanghai"
)

type DropRecordItem map[string]any

func (i DropRecordItem) Name() string   { s, _ := i["name"].(string); return s }
func (i DropRecordItem) Count() float64 { return jsval.FiniteNumberOrZero(i["count"]) }

type DropRecordEntry struct {
	Timestamp string           `json:"timestamp"`
	Stage     string           `json:"stage"`
	Times     float64          `json:"times"`
	Sanity    float64          `json:"sanity"`
	Medicine  float64          `json:"medicine"`
	Stone     float64          `json:"stone"`
	Items     []DropRecordItem `json:"items"`
	Source    string           `json:"source"`
	Mode      string           `json:"mode"`
}
type DropSummary struct {
	TotalSanity   float64            `json:"totalSanity"`
	TotalMedicine float64            `json:"totalMedicine"`
	TotalStone    float64            `json:"totalStone"`
	TotalBattles  float64            `json:"totalBattles"`
	ItemsSummary  map[string]float64 `json:"itemsSummary"`
}
type DropRecordFile struct {
	Date    string            `json:"date"`
	Records []DropRecordEntry `json:"records"`
	Summary DropSummary       `json:"summary"`
}
type DropStatisticItem struct {
	Count  float64            `json:"count"`
	Stages map[string]float64 `json:"stages"`
	IconID any                `json:"iconId"`
	Rarity any                `json:"rarity"`
}
type DropStatisticStage struct {
	Battles float64            `json:"battles"`
	Sanity  float64            `json:"sanity"`
	Items   map[string]float64 `json:"items"`
}
type DailyDropTrend struct {
	Date     string             `json:"date"`
	Sanity   float64            `json:"sanity"`
	Medicine float64            `json:"medicine"`
	Stone    float64            `json:"stone"`
	Battles  float64            `json:"battles"`
	Items    map[string]float64 `json:"items"`
}
type DropDateRange struct {
	Start *string `json:"start"`
	End   *string `json:"end"`
	Days  int     `json:"days"`
}
type DropTotals struct {
	Sanity   float64 `json:"sanity"`
	Medicine float64 `json:"medicine"`
	Stone    float64 `json:"stone"`
	Battles  float64 `json:"battles"`
}
type DropStatistics struct {
	DateRange  DropDateRange                  `json:"dateRange"`
	Total      DropTotals                     `json:"total"`
	Items      map[string]*DropStatisticItem  `json:"items"`
	Stages     map[string]*DropStatisticStage `json:"stages"`
	DailyTrend []DailyDropTrend               `json:"dailyTrend"`
}
type MaterialInfo struct {
	Name   string
	IconID any
	Rarity any
}
type Options struct {
	TimeZone  string
	StatsTTL  time.Duration
	Now       func() time.Time
	Materials func() (map[string]MaterialInfo, error)
}
type statsCacheEntry struct {
	expiresAt time.Time
	value     DropStatistics
}
type Service struct {
	recordsDir string
	timeZone   string
	statsTTL   time.Duration
	now        func() time.Time
	materials  func() (map[string]MaterialInfo, error)
	mutateMu   sync.Mutex
	statsMu    sync.Mutex
	statsCache map[int]statsCacheEntry
}

func NewWithOptions(paths config.Paths, o Options) *Service {
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.StatsTTL == 0 {
		o.StatsTTL = defaultStatsTTL
	}
	return &Service{
		recordsDir: filepath.Join(paths.DataDir, "drop-records"), timeZone: o.TimeZone, statsTTL: o.StatsTTL,
		now: o.Now, materials: o.Materials, statsCache: make(map[int]statsCacheEntry),
	}
}

func NormalizeDropDays(value any, fallback int) int {
	parsed, ok := jsval.FiniteNumber(value)
	if value == nil || !ok {
		return fallback
	}
	days := int(math.Trunc(parsed))
	if days < 1 {
		return 1
	}
	if days > MaxDays {
		return MaxDays
	}
	return days
}

func loadLocation(tz string) (*time.Location, error) {
	if tz = strings.TrimSpace(tz); tz == "" {
		tz = defaultTimeZone
	}
	if cached, ok := locationCache.Load(tz); ok {
		return cached.(*time.Location), nil
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		return nil, fmt.Errorf("invalid time zone %q: %w", tz, err)
	}
	locationCache.Store(tz, loc)
	return loc, nil
}

func GetLocalDateString(at time.Time, timeZone string) (string, error) {
	loc, err := loadLocation(timeZone)
	if err != nil {
		return "", err
	}
	return at.In(loc).Format(timefmt.DateLayout), nil
}

func createEmptyRecord(date string) DropRecordFile {
	return DropRecordFile{Date: date, Records: []DropRecordEntry{}, Summary: DropSummary{ItemsSummary: map[string]float64{}}}
}

func (s *Service) recordPath(date string) string { return filepath.Join(s.recordsDir, date+".json") }

func (s *Service) RecordDrops(dropData any) (DropRecordFile, error) {
	date, err := GetLocalDateString(s.now(), s.timeZone)
	if err == nil {
		err = jsonstore.EnsureDir(s.recordsDir)
	}
	if err != nil {
		return DropRecordFile{}, dropError("DROP_RECORD_SAVE_FAILED", "记录掉落失败", err)
	}
	s.mutateMu.Lock()
	defer s.mutateMu.Unlock()
	path := s.recordPath(date)
	rec, err := readRecordFile(path)
	if err != nil {
		return DropRecordFile{}, dropError("DROP_RECORD_SAVE_FAILED", "记录掉落失败", err)
	}
	if rec == nil {
		empty := createEmptyRecord(date)
		rec = &empty
	}
	normalizeRecord(rec)

	input := jsval.Record(dropData)
	entry := DropRecordEntry{
		Timestamp: timefmt.FormatMillis(s.now()), Stage: jsval.StringOrNullish(input["stage"]),
		Times: jsval.FiniteNumberOrZero(input["times"]), Sanity: jsval.FiniteNumberOrZero(input["sanity"]),
		Medicine: jsval.FiniteNumberOrZero(input["medicine"]), Stone: jsval.FiniteNumberOrZero(input["stone"]),
		Items: normalizeDropItems(input["items"]), Source: "fight", Mode: "normal",
	}
	if entry.Times == 0 {
		entry.Times = 1
	}
	if v, ok := input["source"].(string); ok && v != "" {
		entry.Source = v
	}
	if v, ok := input["mode"].(string); ok && v != "" {
		entry.Mode = v
	}
	rec.Records = append(rec.Records, entry)
	rec.Summary.TotalSanity += entry.Sanity
	rec.Summary.TotalMedicine += entry.Medicine
	rec.Summary.TotalStone += entry.Stone
	rec.Summary.TotalBattles += entry.Times
	for _, item := range entry.Items {
		rec.Summary.ItemsSummary[item.Name()] += item.Count()
	}
	if err := jsonstore.Write(path, rec, true); err != nil {
		return DropRecordFile{}, dropError("DROP_RECORD_SAVE_FAILED", "记录掉落失败", err)
	}
	s.statsMu.Lock()
	s.statsCache = make(map[int]statsCacheEntry)
	s.statsMu.Unlock()
	return *rec, nil
}

func (s *Service) GetTodayDrops() (DropRecordFile, error) {
	if err := jsonstore.EnsureDir(s.recordsDir); err != nil {
		return DropRecordFile{}, dropError("DROP_RECORD_TODAY_READ_FAILED", "获取今日记录失败", err)
	}
	date, err := GetLocalDateString(s.now(), s.timeZone)
	if err != nil {
		return DropRecordFile{}, dropError("DROP_RECORD_TODAY_READ_FAILED", "获取今日记录失败", err)
	}
	rec, err := readRecordFile(s.recordPath(date))
	if err != nil {
		return DropRecordFile{}, dropError("DROP_RECORD_TODAY_READ_FAILED", "获取今日记录失败", err)
	}
	if rec == nil {
		return createEmptyRecord(date), nil
	}
	normalizeRecord(rec)
	s.enrichRecordItems(rec)
	return *rec, nil
}

func (s *Service) enrichRecordItems(rec *DropRecordFile) {
	if s.materials == nil || rec == nil || len(rec.Records) == 0 {
		return
	}
	mats, err := s.materials()
	if err != nil || len(mats) == 0 {
		return
	}
	for i := range rec.Records {
		for j := range rec.Records[i].Items {
			item := rec.Records[i].Items[j]
			m, ok := mats[item.Name()]
			if !ok {
				continue
			}
			if !jsval.Truthy(item["iconId"]) && jsval.Truthy(m.IconID) {
				item["iconId"] = m.IconID
			}
			if !jsval.Truthy(item["rarity"]) && jsval.Truthy(m.Rarity) {
				item["rarity"] = m.Rarity
			}
		}
	}
}

func (s *Service) GetRecentDrops(days int) ([]DropRecordFile, error) {
	if err := jsonstore.EnsureDir(s.recordsDir); err != nil {
		return nil, dropError("DROP_RECORD_RECENT_READ_FAILED", "获取历史记录失败", err)
	}
	loc, err := loadLocation(s.timeZone)
	if err != nil {
		return nil, dropError("DROP_RECORD_RECENT_READ_FAILED", "获取历史记录失败", err)
	}
	n := NormalizeDropDays(days, 7)
	now := s.now().In(loc)
	base := time.Date(now.Year(), now.Month(), now.Day(), 12, 0, 0, 0, loc)
	recs := make([]DropRecordFile, 0, n)
	for i := 0; i < n; i++ {
		rec, err := readRecordFile(s.recordPath(base.AddDate(0, 0, -i).Format(timefmt.DateLayout)))
		if err != nil {
			return nil, dropError("DROP_RECORD_RECENT_READ_FAILED", "获取历史记录失败", err)
		}
		if rec != nil {
			normalizeRecord(rec)
			recs = append(recs, *rec)
		}
	}
	return recs, nil
}

func (s *Service) GetDropStatistics(days int) (DropStatistics, error) {
	n := NormalizeDropDays(days, 7)
	s.statsMu.Lock()
	if cached, ok := s.statsCache[n]; ok && s.now().Before(cached.expiresAt) {
		s.statsMu.Unlock()
		return cached.value, nil
	}
	s.statsMu.Unlock()

	recs, err := s.GetRecentDrops(n)
	if err != nil {
		return DropStatistics{}, err
	}
	stats := DropStatistics{
		DateRange: DropDateRange{Days: len(recs)}, Items: map[string]*DropStatisticItem{},
		Stages: map[string]*DropStatisticStage{}, DailyTrend: make([]DailyDropTrend, 0, len(recs)),
	}
	if len(recs) > 0 {
		start, end := recs[len(recs)-1].Date, recs[0].Date
		stats.DateRange.Start, stats.DateRange.End = &start, &end
	}
	var mats map[string]MaterialInfo
	if s.materials != nil {
		mats, _ = s.materials()
	}
	for _, day := range recs {
		stats.DailyTrend = append(stats.DailyTrend, DailyDropTrend{
			Date: day.Date, Sanity: day.Summary.TotalSanity, Medicine: day.Summary.TotalMedicine,
			Stone: day.Summary.TotalStone, Battles: day.Summary.TotalBattles, Items: day.Summary.ItemsSummary,
		})
		stats.Total.Sanity += day.Summary.TotalSanity
		stats.Total.Medicine += day.Summary.TotalMedicine
		stats.Total.Stone += day.Summary.TotalStone
		stats.Total.Battles += day.Summary.TotalBattles
		for _, r := range day.Records {
			st, ok := stats.Stages[r.Stage]
			if !ok {
				st = &DropStatisticStage{Items: map[string]float64{}}
				stats.Stages[r.Stage] = st
			}
			st.Battles += r.Times
			st.Sanity += r.Sanity
			for _, item := range r.Items {
				name, cnt := item.Name(), item.Count()
				it, ok := stats.Items[name]
				if !ok {
					it = &DropStatisticItem{Stages: map[string]float64{}}
					if m, found := mats[name]; found {
						if jsval.Truthy(m.IconID) {
							it.IconID = m.IconID
						}
						if jsval.Truthy(m.Rarity) {
							it.Rarity = m.Rarity
						}
					}
					stats.Items[name] = it
				}
				it.Count += cnt
				it.Stages[r.Stage] += cnt
				st.Items[name] += cnt
			}
		}
	}
	for l, r := 0, len(stats.DailyTrend)-1; l < r; l, r = l+1, r-1 {
		stats.DailyTrend[l], stats.DailyTrend[r] = stats.DailyTrend[r], stats.DailyTrend[l]
	}
	if s.statsTTL > 0 {
		s.statsMu.Lock()
		s.statsCache[n] = statsCacheEntry{expiresAt: s.now().Add(s.statsTTL), value: stats}
		s.statsMu.Unlock()
	}
	return stats, nil
}

var (
	materialsCache jsonstore.FileCache[map[string]MaterialInfo]
	locationCache  sync.Map
)

func LoadMaterials(resourceDir string) (map[string]MaterialInfo, error) {
	indexPath := filepath.Join(resourceDir, "item_index.json")
	tablePath := filepath.Join(resourceDir, "gamedata", "excel", "item_table.json")
	return materialsCache.Get(resourceDir, []string{indexPath, tablePath}, func() (map[string]MaterialInfo, error) {
		idxVal, err := jsonstore.Read(indexPath, map[string]any{})
		if err != nil {
			return nil, err
		}
		tblVal, _ := jsonstore.Read(tablePath, map[string]any{})
		tableItems := jsval.Record(jsval.Record(tblVal)["items"])
		res := map[string]MaterialInfo{}
		for id, raw := range jsval.Record(idxVal) {
			item, ti := jsval.Record(raw), jsval.Record(tableItems[id])
			name, _ := item["name"].(string)
			if name == "" {
				name, _ = ti["name"].(string)
			}
			if name == "" {
				name = "物品_" + id
			}
			iconID := ti["iconId"]
			if iconID == nil {
				iconID = id
			}
			rarity := item["rarity"]
			if rarity == nil {
				rarity = ti["rarity"]
			}
			if rarity == nil {
				rarity = float64(0)
			}
			res[name] = MaterialInfo{Name: name, IconID: iconID, Rarity: rarity}
		}
		return res, nil
	})
}

func readRecordFile(path string) (*DropRecordFile, error) {
	return jsonstore.ReadTyped[*DropRecordFile](path, nil)
}

func normalizeRecord(rec *DropRecordFile) {
	if rec.Records == nil {
		rec.Records = []DropRecordEntry{}
	}
	if rec.Summary.ItemsSummary == nil {
		rec.Summary.ItemsSummary = map[string]float64{}
	}
	for i := range rec.Records {
		if rec.Records[i].Items == nil {
			rec.Records[i].Items = []DropRecordItem{}
		}
	}
}

func normalizeDropItems(value any) []DropRecordItem {
	var raw []any
	switch typed := value.(type) {
	case []any:
		raw = typed
	case []map[string]any:
		raw = make([]any, len(typed))
		for i, v := range typed {
			raw[i] = v
		}
	default:
		return []DropRecordItem{}
	}
	items := make([]DropRecordItem, 0, len(raw))
	for _, r := range raw {
		item := jsval.Record(r)
		if item == nil {
			continue
		}
		norm := make(DropRecordItem, len(item)+2)
		for k, v := range item {
			norm[k] = v
		}
		if name, ok := item["name"].(string); ok {
			norm["name"] = name
		} else {
			norm["name"] = jsval.StringOrNullish(item["name"])
		}
		norm["count"] = jsval.FiniteNumberOrZero(item["count"])
		items = append(items, norm)
	}
	return items
}

func dropError(code, msg string, cause error) error {
	details := map[string]any{}
	if cause != nil {
		details["error"] = cause.Error()
	}
	return apperrors.WithStatus(code, msg, http.StatusInternalServerError, true, details)
}
