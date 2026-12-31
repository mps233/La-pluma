package maintenance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

const (
	defaultNewsHost      = "https://ak.hypergryph.com"
	defaultPositiveTTL   = 3 * time.Hour
	defaultNegativeTTL   = 30 * time.Minute
	upcomingHorizon      = 48 * time.Hour
	maxResponseBodyBytes = 2 << 20
	settingsFileName     = "maintenance-settings.json"
)

var (
	shanghaiLoc = func() *time.Location {
		loc, err := time.LoadLocation("Asia/Shanghai")
		if err != nil {
			return time.FixedZone("CST", 8*3600)
		}
		return loc
	}()
	timeWindowPattern = regexp.MustCompile(
		`(?:\D|^)(?:(\d{4})年)?\s*(\d{1,2})月\s*(\d{1,2})日\s*(\d{1,2}):(\d{2})\s*[~至－–—\-]\s*(\d{1,2}):(\d{2})`,
	)
	htmlTagPattern         = regexp.MustCompile(`<[^>]+>`)
	htmlScriptStylePattern = regexp.MustCompile(`(?is)<(script|style)[^>]*>.*?</(script|style)>`)
	whitespacePattern      = regexp.MustCompile(`\s+`)

	maintenanceMarkers = []string{"停机维护", "闪断更新", "停服维护"}
	majorUpdateMarkers = []string{
		"强制更新",
		"重新下载和安装",
		"新版本预下载",
		"客户端进行版本更新",
		"客户端版本更新",
		"客户端版本强制更新",
	}
	noPackageMarkers = []string{
		"无需更新客户端",
		"无需重新下载",
		"不需要更新客户端",
	}
)

type Window struct {
	ID         string    `json:"id"`
	Title      string    `json:"title"`
	URL        string    `json:"url,omitempty"`
	UpdateType string    `json:"updateType"` // major | hot
	StartAt    string    `json:"startAt"`
	EndAt      string    `json:"endAt"`
	StartTime  time.Time `json:"-"`
	EndTime    time.Time `json:"-"`
}

func (w Window) ActiveAt(now time.Time) bool {
	return !now.Before(w.StartTime) && now.Before(w.EndTime)
}

func (w Window) UpcomingAt(now time.Time) bool {
	return now.Before(w.StartTime) && w.StartTime.Sub(now) <= upcomingHorizon
}

type Settings struct {
	DeferEnabled bool `json:"deferEnabled"`
}

type Status struct {
	Supported    bool    `json:"supported"`
	Active       bool    `json:"active"`
	Upcoming     bool    `json:"upcoming"`
	DeferEnabled bool    `json:"deferEnabled"`
	ClientType   string  `json:"clientType"`
	Current      *Window `json:"current,omitempty"`
	CheckedAt    string  `json:"checkedAt,omitempty"`
	Source       string  `json:"source,omitempty"`
	Error        string  `json:"error,omitempty"`
}

type Options struct {
	Paths       config.Paths
	Logger      *slog.Logger
	HTTP        *http.Client
	NewsHost    string
	Now         func() time.Time
	PositiveTTL time.Duration
	NegativeTTL time.Duration
}

type Service struct {
	paths       config.Paths
	logger      *slog.Logger
	http        *http.Client
	newsHost    string
	now         func() time.Time
	positiveTTL time.Duration
	negativeTTL time.Duration

	mu        sync.Mutex
	settings  Settings
	cached    *Window
	checkedAt time.Time
	lastErr   string
	hasCache  bool
}

func New(o Options) *Service {
	if o.Logger == nil {
		o.Logger = slog.Default()
	}
	if o.HTTP == nil {
		o.HTTP = httpclient.New(15 * time.Second)
	}
	host := strings.TrimRight(strings.TrimSpace(o.NewsHost), "/")
	if host == "" {
		host = defaultNewsHost
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	posTTL := o.PositiveTTL
	if posTTL <= 0 {
		posTTL = defaultPositiveTTL
	}
	negTTL := o.NegativeTTL
	if negTTL <= 0 {
		negTTL = defaultNegativeTTL
	}
	svc := &Service{
		paths:       o.Paths,
		logger:      o.Logger,
		http:        o.HTTP,
		newsHost:    host,
		now:         o.Now,
		positiveTTL: posTTL,
		negativeTTL: negTTL,
		settings:    Settings{DeferEnabled: true},
	}
	svc.loadSettings()
	return svc
}

func IsCNClientType(clientType string) bool {
	ct := strings.ToLower(strings.TrimSpace(clientType))
	return ct == "" || ct == "official" || ct == "bilibili"
}

func (s *Service) settingsPath() string {
	if strings.TrimSpace(s.paths.DataDir) == "" {
		return ""
	}
	return s.paths.UserConfigPath(settingsFileName)
}

func (s *Service) loadSettings() {
	path := s.settingsPath()
	if path == "" {
		return
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var loaded Settings
	if json.Unmarshal(raw, &loaded) == nil {
		s.settings = loaded
	}
}

func (s *Service) Settings() Settings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.settings
}

func (s *Service) UpdateSettings(next Settings) (Settings, error) {
	s.mu.Lock()
	s.settings = next
	s.mu.Unlock()
	if path := s.settingsPath(); path != "" {
		if err := jsonstore.Write(path, next, true); err != nil {
			return next, err
		}
	}
	return next, nil
}

// ActiveWindow returns the currently active maintenance window when deferral is
// enabled and the target client is a CN server (Official/Bilibili).
func (s *Service) ActiveWindow(ctx context.Context, clientType string) (*Window, bool) {
	if s == nil || !IsCNClientType(clientType) {
		return nil, false
	}
	if !s.Settings().DeferEnabled {
		return nil, false
	}
	win, _, _ := s.resolveWindow(ctx, false)
	if win == nil {
		return nil, false
	}
	if win.ActiveAt(s.now()) {
		cp := *win
		return &cp, true
	}
	return nil, false
}

// Status returns the current or upcoming maintenance notice status.
func (s *Service) Status(ctx context.Context, clientType string, forceRefresh bool) Status {
	if strings.TrimSpace(clientType) == "" {
		clientType = "Official"
	}
	settings := s.Settings()
	if !IsCNClientType(clientType) {
		return Status{
			Supported:    false,
			DeferEnabled: settings.DeferEnabled,
			ClientType:   clientType,
			Source:       "unsupported_server",
		}
	}

	win, checkedAt, errMsg := s.resolveWindow(ctx, forceRefresh)
	now := s.now()
	st := Status{
		Supported:    true,
		DeferEnabled: settings.DeferEnabled,
		ClientType:   clientType,
		Source:       "hypergryph_news",
		Error:        errMsg,
	}
	if !checkedAt.IsZero() {
		st.CheckedAt = checkedAt.UTC().Format(time.RFC3339)
	}
	if win != nil && now.Before(win.EndTime) {
		cp := *win
		st.Current = &cp
		st.Active = cp.ActiveAt(now)
		st.Upcoming = cp.UpcomingAt(now)
	}
	return st
}

func (s *Service) resolveWindow(ctx context.Context, forceRefresh bool) (*Window, time.Time, string) {
	now := s.now()

	s.mu.Lock()
	if !forceRefresh && s.hasCache {
		ttl := s.negativeTTL
		if s.cached != nil {
			ttl = s.positiveTTL
		}
		if now.Sub(s.checkedAt) < ttl {
			cached := s.cached
			checkedAt := s.checkedAt
			lastErr := s.lastErr
			s.mu.Unlock()
			if cached != nil && !now.Before(cached.EndTime) {
				return nil, checkedAt, lastErr
			}
			return cached, checkedAt, lastErr
		}
	}
	s.mu.Unlock()

	win, err := s.fetchLatestWindow(ctx, now)
	checkedAt := s.now()

	s.mu.Lock()
	defer s.mu.Unlock()
	if err != nil {
		s.lastErr = err.Error()
		s.checkedAt = checkedAt
		s.hasCache = true
		s.logger.Debug("获取官网停服维护公告失败", "error", err)
		return s.cached, s.checkedAt, s.lastErr
	}
	s.cached = win
	s.lastErr = ""
	s.checkedAt = checkedAt
	s.hasCache = true
	return s.cached, s.checkedAt, ""
}

type newsItem struct {
	CID   string `json:"cid"`
	Title string `json:"title"`
	Brief string `json:"brief"`
}

func (s *Service) fetchLatestWindow(ctx context.Context, now time.Time) (*Window, error) {
	items, err := s.fetchAnnouncements(ctx)
	if err != nil {
		return nil, err
	}
	nowCN := now.In(shanghaiLoc)
	var best *Window

	for _, item := range items {
		combinedHead := item.Title + " " + item.Brief
		if !containsAny(combinedHead, maintenanceMarkers) {
			continue
		}
		detailText := ""
		if item.CID != "" {
			if fetched, dErr := s.fetchDetailText(ctx, item.CID); dErr == nil {
				detailText = fetched
			}
		}
		win, ok := ParseMaintenanceText(item.CID, item.Title, item.Brief, detailText, s.newsHost, nowCN)
		if !ok || !now.Before(win.EndTime) {
			continue
		}
		if best == nil || win.StartTime.Before(best.StartTime) {
			cp := win
			best = &cp
		}
	}
	return best, nil
}

func (s *Service) fetchAnnouncements(ctx context.Context) ([]newsItem, error) {
	out := make([]newsItem, 0, 18)
	for page := 1; page <= 3; page++ {
		q := url.Values{}
		q.Set("category", "ANNOUNCEMENT")
		q.Set("page", strconv.Itoa(page))
		endpoint := s.newsHost + "/api/news?" + q.Encode()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return nil, err
		}
		resp, err := s.http.Do(req)
		if err != nil {
			return nil, err
		}
		var payload struct {
			Code int `json:"code"`
			Data struct {
				List []newsItem `json:"list"`
				End  bool       `json:"end"`
			} `json:"data"`
		}
		decodeErr := json.NewDecoder(io.LimitReader(resp.Body, maxResponseBodyBytes)).Decode(&payload)
		_ = resp.Body.Close()
		if resp.StatusCode >= 400 {
			return nil, fmt.Errorf("官网公告接口返回 HTTP %d", resp.StatusCode)
		}
		if decodeErr != nil {
			return nil, fmt.Errorf("解析官网公告列表失败: %w", decodeErr)
		}
		if payload.Code != 0 {
			return nil, fmt.Errorf("官网公告接口返回异常状态码 %d", payload.Code)
		}
		out = append(out, payload.Data.List...)
		if len(payload.Data.List) == 0 || payload.Data.End {
			break
		}
	}
	return out, nil
}

func (s *Service) fetchDetailText(ctx context.Context, cid string) (string, error) {
	if !isSafeCID(cid) {
		return "", errors.New("invalid announcement cid")
	}
	endpoint := s.newsHost + "/news/" + url.PathEscape(cid)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return "", err
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return "", err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("announcement detail status %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBodyBytes))
	if err != nil {
		return "", err
	}
	return stripHTML(string(raw)), nil
}

// ParseMaintenanceText extracts a CN maintenance time window from an announcement's
// title, brief, and stripped detail text. Pure function safe for unit & fuzz tests.
func ParseMaintenanceText(cid, title, brief, detail, host string, nowCN time.Time) (Window, bool) {
	text := strings.TrimSpace(strings.Join([]string{title, brief, detail}, " "))
	if text == "" || !containsAny(text, maintenanceMarkers) {
		return Window{}, false
	}
	m := timeWindowPattern.FindStringSubmatch(text)
	if len(m) != 8 {
		return Window{}, false
	}
	year := nowCN.Year()
	if m[1] != "" {
		parsedYear, err := strconv.Atoi(m[1])
		if err != nil || parsedYear < 2019 || parsedYear > 2100 {
			return Window{}, false
		}
		year = parsedYear
	}
	month, err1 := strconv.Atoi(m[2])
	day, err2 := strconv.Atoi(m[3])
	startHour, err3 := strconv.Atoi(m[4])
	startMin, err4 := strconv.Atoi(m[5])
	endHour, err5 := strconv.Atoi(m[6])
	endMin, err6 := strconv.Atoi(m[7])
	if err1 != nil || err2 != nil || err3 != nil || err4 != nil || err5 != nil || err6 != nil {
		return Window{}, false
	}
	if month < 1 || month > 12 || day < 1 || day > 31 || startHour > 23 || startMin > 59 || endHour > 24 || endMin > 59 || (endHour == 24 && endMin > 0) {
		return Window{}, false
	}
	// Handle Dec -> Jan announcement when year was omitted.
	if m[1] == "" && nowCN.Month() == time.December && month == 1 {
		year++
	} else if m[1] == "" && nowCN.Month() == time.January && month == 12 {
		year--
	}

	start := time.Date(year, time.Month(month), day, startHour, startMin, 0, 0, shanghaiLoc)
	if int(start.Month()) != month || start.Day() != day {
		return Window{}, false
	}
	var end time.Time
	if endHour == 24 {
		end = time.Date(year, time.Month(month), day, 0, 0, 0, 0, shanghaiLoc).AddDate(0, 0, 1)
	} else {
		end = time.Date(year, time.Month(month), day, endHour, endMin, 0, 0, shanghaiLoc)
		if !end.After(start) {
			end = end.AddDate(0, 0, 1)
		}
	}

	requiresPackage := !containsAny(text, noPackageMarkers) && containsAny(text, majorUpdateMarkers)
	updateType := "hot"
	if requiresPackage {
		updateType = "major"
	}
	link := ""
	if cid != "" && host != "" {
		link = strings.TrimRight(host, "/") + "/news/" + url.PathEscape(cid)
	}
	return Window{
		ID:         cid,
		Title:      strings.TrimSpace(title),
		URL:        link,
		UpdateType: updateType,
		StartAt:    start.Format(time.RFC3339),
		EndAt:      end.Format(time.RFC3339),
		StartTime:  start,
		EndTime:    end,
	}, true
}

func stripHTML(raw string) string {
	cleaned := htmlScriptStylePattern.ReplaceAllString(raw, " ")
	cleaned = htmlTagPattern.ReplaceAllString(cleaned, " ")
	return strings.TrimSpace(whitespacePattern.ReplaceAllString(cleaned, " "))
}

func containsAny(text string, markers []string) bool {
	for _, m := range markers {
		if strings.Contains(text, m) {
			return true
		}
	}
	return false
}

func isSafeCID(cid string) bool {
	if cid == "" || len(cid) > 64 {
		return false
	}
	for _, r := range cid {
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || r == '-' || r == '_') {
			return false
		}
	}
	return true
}
