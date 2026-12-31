package skland

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/md5"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

const (
	defaultBaseURL          = "https://zonai.skland.com"
	hypergryphBaseURL       = "https://as.hypergryph.com"
	sklandAppCode           = "4ca99fa6b56cc2ba"
	sklandUserAgent         = "Skland/1.53.0 (com.hypergryph.skland; build:105300018; Android 31; ) Okhttp/4.11.0"
	defaultAutoSyncInterval = 5 * time.Minute
	defaultAutoSyncStaleAge = 3 * time.Minute
	defaultOnDemandStaleAge = 2 * time.Minute
	defaultOnDemandCooldown = 90 * time.Second
)

type Credentials struct {
	Cred      string           `json:"cred"`
	Token     string           `json:"token"`
	UID       string           `json:"uid"`
	Channel   string           `json:"channel,omitempty"`
	Nickname  string           `json:"nickname,omitempty"`
	Bindings  []BindingAccount `json:"bindings,omitempty"`
	UpdatedAt string           `json:"updatedAt"`
	Account   string           `json:"account,omitempty"`
	Password  string           `json:"password,omitempty"`
}

type Skill struct {
	ID    string `json:"id"`
	Level int    `json:"level"`
}

type Equip struct {
	ID       string `json:"id"`
	Name     string `json:"name,omitempty"`
	TypeIcon string `json:"typeIcon,omitempty"`
	Level    int    `json:"level"`
	Locked   bool   `json:"locked,omitempty"`
}

type Character struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	Rarity         int     `json:"rarity,omitempty"`
	Profession     string  `json:"profession,omitempty"`
	EvolvePhase    int     `json:"evolvePhase"`
	Level          int     `json:"level"`
	PotentialRank  int     `json:"potentialRank,omitempty"`
	FavorPercent   int     `json:"favorPercent,omitempty"`
	MainSkillLevel int     `json:"mainSkillLevel,omitempty"`
	SkinID         string  `json:"skinId,omitempty"`
	DefaultEquipID string  `json:"defaultEquipId,omitempty"`
	Skills         []Skill `json:"skills"`
	Equips         []Equip `json:"equips,omitempty"`
}

type DepotItem struct {
	ID    string `json:"id"`
	Count int    `json:"count"`
}

type Profile struct {
	Level             int    `json:"level,omitempty"`
	AvatarType        string `json:"avatarType,omitempty"`
	AvatarID          string `json:"avatarId,omitempty"`
	SecretaryCharID   string `json:"secretaryCharId,omitempty"`
	SecretarySkinID   string `json:"secretarySkinId,omitempty"`
	Resume            string `json:"resume,omitempty"`
	RegisterTs        int64  `json:"registerTs,omitempty"`
	LastOnlineTs      int64  `json:"lastOnlineTs,omitempty"`
	MainStageProgress string `json:"mainStageProgress,omitempty"`
	CharCount         int    `json:"charCount,omitempty"`
	SkinCount         int    `json:"skinCount,omitempty"`
	FurnitureCount    int    `json:"furnitureCount,omitempty"`
}

type Routine struct {
	DailyCurrent  int `json:"dailyCurrent"`
	DailyTotal    int `json:"dailyTotal"`
	WeeklyCurrent int `json:"weeklyCurrent"`
	WeeklyTotal   int `json:"weeklyTotal"`
}

type Campaign struct {
	Current int `json:"current"`
	Total   int `json:"total"`
}

type BuildingSummary struct {
	LaborCurrent     int  `json:"laborCurrent"`
	LaborMax         int  `json:"laborMax"`
	TiredCount       int  `json:"tiredCount"`
	RecruitReady     int  `json:"recruitReady"`
	RecruitTotal     int  `json:"recruitTotal"`
	ClueBoardCount   int  `json:"clueBoardCount"`
	ClueSharing      bool `json:"clueSharing,omitempty"`
	HireRefreshCount int  `json:"hireRefreshCount"`
}

type Training struct {
	TraineeID          string            `json:"traineeId,omitempty"`
	TraineeName        string            `json:"traineeName,omitempty"`
	TargetSkill        int               `json:"targetSkill"`
	TrainerID          string            `json:"trainerId,omitempty"`
	TrainerName        string            `json:"trainerName,omitempty"`
	RemainSecs         int               `json:"remainSecs"`
	SlotState          int               `json:"slotState"`
	StationedOperators map[string]string `json:"-"`
	StationedKnown     bool              `json:"-"`
}

type Sanity struct {
	Current              int    `json:"current"`
	Max                  int    `json:"max"`
	ReportAt             string `json:"reportAt"`
	CompleteRecoveryTime int64  `json:"completeRecoveryTime,omitempty"`
}

type Snapshot struct {
	FetchedAt  string           `json:"fetchedAt"`
	UID        string           `json:"uid"`
	Nickname   string           `json:"nickname,omitempty"`
	Characters []Character      `json:"characters"`
	Items      []DepotItem      `json:"items,omitempty"`
	Profile    *Profile         `json:"profile,omitempty"`
	Routine    *Routine         `json:"routine,omitempty"`
	Campaign   *Campaign        `json:"campaign,omitempty"`
	Building   *BuildingSummary `json:"building,omitempty"`
	Training   *Training        `json:"training,omitempty"`
	Sanity     *Sanity          `json:"sanity,omitempty"`
}

type AccountSummary struct {
	ID              string           `json:"id"`
	UID             string           `json:"uid"`
	Channel         string           `json:"channel,omitempty"`
	Nickname        string           `json:"nickname,omitempty"`
	AvatarType      string           `json:"avatarType,omitempty"`
	AvatarID        string           `json:"avatarId,omitempty"`
	SecretaryCharID string           `json:"secretaryCharId,omitempty"`
	Level           int              `json:"level,omitempty"`
	Sanity          *Sanity          `json:"sanity,omitempty"`
	AutoRefresh     bool             `json:"autoRefresh"`
	UpdatedAt       string           `json:"updatedAt,omitempty"`
	LastSyncedAt    string           `json:"lastSyncedAt,omitempty"`
	CharacterCount  int              `json:"characterCount"`
	Bindings        []BindingAccount `json:"bindings,omitempty"`
	Active          bool             `json:"active"`
}

type Status struct {
	Configured      bool             `json:"configured"`
	ActiveAccountID string           `json:"activeAccountId,omitempty"`
	Accounts        []AccountSummary `json:"accounts,omitempty"`
	UID             string           `json:"uid,omitempty"`
	Channel         string           `json:"channel,omitempty"`
	Nickname        string           `json:"nickname,omitempty"`
	Bindings        []BindingAccount `json:"bindings,omitempty"`
	UpdatedAt       string           `json:"updatedAt,omitempty"`
	LastSyncedAt    string           `json:"lastSyncedAt,omitempty"`
	CharacterCount  int              `json:"characterCount"`
	ItemCount       int              `json:"itemCount,omitempty"`
	Profile         *Profile         `json:"profile,omitempty"`
	Routine         *Routine         `json:"routine,omitempty"`
	Campaign        *Campaign        `json:"campaign,omitempty"`
	Building        *BuildingSummary `json:"building,omitempty"`
	Training        *Training        `json:"training,omitempty"`
	Sanity          *Sanity          `json:"sanity,omitempty"`
	AutoRefresh     bool             `json:"autoRefresh"`
	SignIn          *SignInSummary   `json:"signIn,omitempty"`
}

type BindingAccount struct {
	UID         string `json:"uid"`
	ChannelName string `json:"channelName"`
	Nickname    string `json:"nickname"`
	IsOfficial  bool   `json:"isOfficial"`
	IsDefault   bool   `json:"isDefault,omitempty"`
}

func (b *BindingAccount) UnmarshalJSON(data []byte) error {
	var raw struct {
		UID         string `json:"uid"`
		ChannelName string `json:"channelName"`
		Nickname    string `json:"nickname"`
		NickName    string `json:"nickName"`
		IsOfficial  bool   `json:"isOfficial"`
		IsDefault   bool   `json:"isDefault"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	name := strings.TrimSpace(raw.Nickname)
	if name == "" {
		name = strings.TrimSpace(raw.NickName)
	}
	*b = BindingAccount{
		UID:         strings.TrimSpace(raw.UID),
		ChannelName: strings.TrimSpace(raw.ChannelName),
		Nickname:    name,
		IsOfficial:  raw.IsOfficial,
		IsDefault:   raw.IsDefault,
	}
	return nil
}

// --- Client & Login ---

type Client struct {
	HTTP    *http.Client
	BaseURL string
	Cred    string
	Token   string
}

func NewClient(baseURL, cred, token string, httpClient *http.Client) *Client {
	if strings.TrimSpace(baseURL) == "" {
		baseURL = defaultBaseURL
	}
	if httpClient == nil {
		httpClient = httpclient.New(20 * time.Second)
	}
	return &Client{HTTP: httpClient, BaseURL: strings.TrimRight(baseURL, "/"), Cred: cred, Token: token}
}

func signRequest(token, path, query string, timestamp int64) string {
	ts := strconv.FormatInt(timestamp, 10)
	payload := path + query + ts + `{"platform":"","timestamp":"` + ts + `","dId":"","vName":""}`
	mac := hmac.New(sha256.New, []byte(token))
	mac.Write([]byte(payload))
	sum := md5.Sum([]byte(hex.EncodeToString(mac.Sum(nil))))
	return hex.EncodeToString(sum[:])
}

func (c *Client) get(ctx context.Context, path string, query url.Values, out any) error {
	encoded, ts := query.Encode(), time.Now().Unix()-2
	target := c.BaseURL + path
	if encoded != "" {
		target += "?" + encoded
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return err
	}
	for k, v := range map[string]string{
		"cred": c.Cred, "sign": signRequest(c.Token, path, encoded, ts), "platform": "",
		"timestamp": strconv.FormatInt(ts, 10), "dId": "", "vName": "", "User-Agent": sklandUserAgent, "Connection": "close",
	} {
		req.Header.Set(k, v)
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return apperrors.WithStatus("AGENT_SKLAND_REQUEST_FAILED", "森空岛请求失败："+err.Error(), http.StatusBadGateway, true, nil)
	}
	defer resp.Body.Close()
	var body struct {
		Code    int             `json:"code"`
		Message string          `json:"message"`
		Data    json.RawMessage `json:"data"`
	}
	if json.NewDecoder(resp.Body).Decode(&body) != nil {
		return apperrors.WithStatus("AGENT_SKLAND_RESPONSE_INVALID", "森空岛返回内容无法解析", http.StatusBadGateway, true, nil)
	}
	if resp.StatusCode == http.StatusUnauthorized || body.Code == 10000 || body.Code == 10002 {
		return apperrors.WithStatus("AGENT_SKLAND_AUTH_INVALID", "森空岛凭证已失效，请重新获取 cred/token", http.StatusUnauthorized, false, map[string]any{"code": body.Code})
	}
	if body.Code != 0 {
		msg := strings.TrimSpace(body.Message)
		if msg == "" {
			msg = "森空岛请求被拒绝"
		}
		return apperrors.WithStatus("AGENT_SKLAND_REQUEST_REJECTED", msg, http.StatusBadGateway, false, map[string]any{"code": body.Code})
	}
	if out != nil && json.Unmarshal(body.Data, out) != nil {
		return apperrors.WithStatus("AGENT_SKLAND_RESPONSE_INVALID", "森空岛返回数据结构不符合预期", http.StatusBadGateway, true, nil)
	}
	return nil
}

func (c *Client) Binding(ctx context.Context) ([]BindingAccount, error) {
	var payload struct {
		List []struct {
			AppCode     string           `json:"appCode"`
			DefaultUID  string           `json:"defaultUid"`
			BindingList []BindingAccount `json:"bindingList"`
		} `json:"list"`
	}
	if err := c.get(ctx, "/api/v1/game/player/binding", nil, &payload); err != nil {
		return nil, err
	}
	accounts := make([]BindingAccount, 0)
	for _, app := range payload.List {
		if app.AppCode == "arknights" {
			for _, b := range app.BindingList {
				if !b.IsDefault && app.DefaultUID != "" && b.UID == app.DefaultUID {
					b.IsDefault = true
				}
				accounts = append(accounts, b)
			}
		}
	}
	if len(accounts) == 0 {
		return nil, apperrors.WithStatus("AGENT_SKLAND_BINDING_MISSING", "该森空岛账号没有绑定明日方舟角色", http.StatusUnprocessableEntity, false, nil)
	}
	return accounts, nil
}

func (c *Client) getUIDRaw(ctx context.Context, path, uid string) (json.RawMessage, error) {
	q := url.Values{}
	q.Set("uid", uid)
	var out json.RawMessage
	err := c.get(ctx, path, q, &out)
	return out, err
}

func (c *Client) Cultivate(ctx context.Context, uid string) (json.RawMessage, error) {
	return c.getUIDRaw(ctx, "/api/v1/game/cultivate/player", uid)
}

func (c *Client) PlayerInfo(ctx context.Context, uid string) (json.RawMessage, error) {
	return c.getUIDRaw(ctx, "/api/v1/game/player/info", uid)
}

func (c *Client) postJSON(ctx context.Context, target string, body any, deviceID string, out any) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", sklandUserAgent)
	req.Header.Set("dId", deviceID)
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return apperrors.WithStatus("AGENT_SKLAND_LOGIN_FAILED", "森空岛登录请求失败："+err.Error(), http.StatusBadGateway, true, nil)
	}
	defer resp.Body.Close()
	if json.NewDecoder(resp.Body).Decode(out) != nil {
		return apperrors.WithStatus("AGENT_SKLAND_LOGIN_FAILED", "森空岛登录返回无法解析", http.StatusBadGateway, true, nil)
	}
	return nil
}

func (c *Client) postHypergryph(ctx context.Context, target string, body any, deviceID string, out any) error {
	var env struct {
		Status  int             `json:"status"`
		Message string          `json:"msg"`
		Data    json.RawMessage `json:"data"`
	}
	if err := c.postJSON(ctx, target, body, deviceID, &env); err != nil {
		return err
	}
	if env.Status != 0 {
		msg := strings.TrimSpace(env.Message)
		if msg == "" {
			msg = "森空岛登录被拒绝"
		}
		return apperrors.WithStatus("AGENT_SKLAND_LOGIN_FAILED", msg, http.StatusUnauthorized, false, map[string]any{"status": env.Status})
	}
	if out != nil {
		if err := json.Unmarshal(env.Data, out); err != nil {
			return fmt.Errorf("decode login payload: %w", err)
		}
	}
	return nil
}

func (c *Client) Login(ctx context.Context, account, password string) (Credentials, error) {
	deviceID, err := sensebotDeviceID(ctx, c.HTTP)
	if err != nil {
		return Credentials{}, apperrors.WithStatus("AGENT_SKLAND_DEVICE_ID_FAILED", "获取森空岛设备标识失败："+err.Error(), http.StatusBadGateway, true, nil)
	}
	var tok struct {
		Token string `json:"token"`
	}
	if err := c.postHypergryph(ctx, hypergryphBaseURL+"/user/auth/v1/token_by_phone_password", map[string]any{"phone": strings.TrimSpace(account), "password": password}, deviceID, &tok); err != nil {
		return Credentials{}, err
	}
	if tok.Token == "" {
		return Credentials{}, apperrors.WithStatus("AGENT_SKLAND_LOGIN_FAILED", "森空岛登录未返回 token，请检查账号密码或人机验证", http.StatusUnauthorized, false, nil)
	}
	var grant struct {
		Code string `json:"code"`
	}
	if err := c.postHypergryph(ctx, hypergryphBaseURL+"/user/oauth2/v2/grant", map[string]any{"appCode": sklandAppCode, "token": tok.Token, "type": 0}, deviceID, &grant); err != nil {
		return Credentials{}, err
	}
	if grant.Code == "" {
		return Credentials{}, apperrors.WithStatus("AGENT_SKLAND_LOGIN_FAILED", "森空岛授权未返回 code", http.StatusBadGateway, true, nil)
	}
	var res struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
		Data    struct {
			Cred  string `json:"cred"`
			Token string `json:"token"`
		} `json:"data"`
	}
	if err := c.postJSON(ctx, c.BaseURL+"/web/v1/user/auth/generate_cred_by_code", map[string]any{"code": grant.Code, "kind": 1}, deviceID, &res); err != nil {
		return Credentials{}, err
	}
	if res.Code != 0 {
		msg := strings.TrimSpace(res.Message)
		if msg == "" {
			msg = "森空岛拒绝登录"
		}
		return Credentials{}, apperrors.WithStatus("AGENT_SKLAND_LOGIN_FAILED", msg, http.StatusUnauthorized, false, map[string]any{"code": res.Code})
	}
	if res.Data.Cred == "" || res.Data.Token == "" {
		return Credentials{}, apperrors.WithStatus("AGENT_SKLAND_LOGIN_FAILED", "森空岛登录未返回有效凭证", http.StatusBadGateway, true, nil)
	}
	return Credentials{Cred: res.Data.Cred, Token: res.Data.Token, UpdatedAt: timefmt.FormatMillis(time.Now())}, nil
}

// --- Service ---

type Options struct {
	Paths            config.Paths
	Logger           *slog.Logger
	BaseURL          string
	HTTP             *http.Client
	Now              func() time.Time
	OnSync           func(Snapshot)
	Notifier         SignInNotifier
	DefaultUserID    func() string
	AutoSyncInterval time.Duration
	AutoSyncStaleAge time.Duration
}

type Service struct {
	store            *Store
	logger           *slog.Logger
	baseURL          string
	http             *http.Client
	now              func() time.Time
	onSync           func(Snapshot)
	notifier         SignInNotifier
	defaultUserIDFn  func() string
	autoSyncInterval time.Duration
	autoSyncStaleAge time.Duration

	syncMu     sync.Mutex
	signInMu   sync.Mutex
	trainingMu sync.Mutex
	trainingAt time.Time
	training   Training
	trainingOK bool

	autoMu     sync.Mutex
	autoCancel context.CancelFunc
	autoDone   chan struct{}

	bgRefreshMu sync.Mutex
	bgRefreshAt map[string]time.Time
	bgWG        sync.WaitGroup
}

func NewService(o Options) *Service {
	if o.Logger == nil {
		o.Logger = slog.Default()
	}
	if o.Now == nil {
		o.Now = func() time.Time { return time.Now().UTC() }
	}
	interval := o.AutoSyncInterval
	if interval <= 0 {
		interval = defaultAutoSyncInterval
	}
	staleAge := o.AutoSyncStaleAge
	if staleAge <= 0 {
		staleAge = defaultAutoSyncStaleAge
	}
	return &Service{
		store:            NewStore(o.Paths),
		logger:           o.Logger,
		baseURL:          o.BaseURL,
		http:             o.HTTP,
		now:              o.Now,
		onSync:           o.OnSync,
		notifier:         o.Notifier,
		defaultUserIDFn:  o.DefaultUserID,
		autoSyncInterval: interval,
		autoSyncStaleAge: staleAge,
		bgRefreshAt:      make(map[string]time.Time),
	}
}

func (s *Service) defaultUserID() string {
	if s.defaultUserIDFn == nil {
		return ""
	}
	return strings.TrimSpace(s.defaultUserIDFn())
}

func (s *Service) storeFor(userID string) *Store {
	uid := strings.TrimSpace(userID)
	def := s.defaultUserID()
	if uid == "" {
		uid = def
	}
	if uid == "" {
		return s.store
	}
	inheritLegacy := def == "" || uid == def
	return s.store.ForUser(uid, inheritLegacy)
}

func (s *Service) client(c Credentials) *Client { return NewClient(s.baseURL, c.Cred, c.Token, s.http) }

func (s *Service) StartAutoSync(ctx context.Context) {
	s.autoMu.Lock()
	if s.autoCancel != nil {
		s.autoMu.Unlock()
		return
	}
	runCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	s.autoCancel = cancel
	s.autoDone = done
	interval := s.autoSyncInterval
	s.autoMu.Unlock()

	go func() {
		defer close(done)
		// Initial delayed sync so startup stays fast and responsive.
		initialDelay := 5 * time.Second
		if interval < initialDelay {
			initialDelay = interval
		}
		timer := time.NewTimer(initialDelay)
		defer timer.Stop()
		select {
		case <-runCtx.Done():
			return
		case <-timer.C:
			s.syncIfStale(runCtx)
		}

		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-runCtx.Done():
				return
			case <-ticker.C:
				s.syncIfStale(runCtx)
			}
		}
	}()
}

func (s *Service) StopAutoSync() {
	s.autoMu.Lock()
	cancel, done := s.autoCancel, s.autoDone
	s.autoCancel, s.autoDone = nil, nil
	s.autoMu.Unlock()
	if cancel != nil {
		cancel()
	}
	if done != nil {
		<-done
	}
}

func (s *Service) needsRefresh(snap Snapshot, hasSnap bool, staleAge time.Duration) bool {
	if !hasSnap || strings.TrimSpace(snap.FetchedAt) == "" {
		return true
	}
	ts, err := time.Parse(time.RFC3339Nano, snap.FetchedAt)
	if err != nil {
		ts, err = time.Parse(time.RFC3339, snap.FetchedAt)
		if err != nil {
			return true
		}
	}
	now := s.now()
	age := now.Sub(ts)
	if age >= staleAge {
		return true
	}
	// If the cached snapshot says sanity should have already recovered to full,
	// re-verify with Skland more aggressively so in-game spending doesn't stay stuck at "已满".
	if snap.Sanity != nil && snap.Sanity.Max > 0 && snap.Sanity.CompleteRecoveryTime > 0 &&
		now.Unix() >= snap.Sanity.CompleteRecoveryTime && age >= time.Minute {
		return true
	}
	return false
}

func (s *Service) syncUserIfStale(ctx context.Context, userID string, staleAge time.Duration) {
	st := s.storeFor(userID)
	vault, err := st.LoadVault()
	if err != nil {
		return
	}
	active, configured := vault.Active()
	if !configured {
		return
	}
	snap, hasSnap, snapErr := st.LoadAccountSnapshot(active.ID, active.Credentials.UID)
	if snapErr == nil && !s.needsRefresh(snap, hasSnap, staleAge) {
		return
	}
	syncCtx, cancel := context.WithTimeout(ctx, 40*time.Second)
	defer cancel()
	if _, err := s.SyncForUser(syncCtx, userID); err != nil {
		s.logger.Debug("森空岛后台自动同步跳过或失败", "userScope", st.userScope, "error", err)
	}
}

func (s *Service) syncIfStale(ctx context.Context) {
	candidates := make([]string, 0, 1+len(s.store.ListUserScopes()))
	candidates = append(candidates, "")
	candidates = append(candidates, s.store.ListUserScopes()...)

	seenScopes := make(map[string]struct{}, len(candidates))
	for _, uid := range candidates {
		if ctx.Err() != nil {
			return
		}
		scopeKey := s.storeFor(uid).userScope
		if _, dup := seenScopes[scopeKey]; dup {
			continue
		}
		seenScopes[scopeKey] = struct{}{}
		s.syncUserIfStale(ctx, uid, s.autoSyncStaleAge)
		s.autoSignInUserIfDue(ctx, uid)
	}
}

// TriggerRefreshIfStaleForUser schedules a non-blocking background Skland sync
// for the given user scope when its cached snapshot is stale or its cached
// full-recovery timestamp has passed. Calls are throttled per user scope.
func (s *Service) TriggerRefreshIfStaleForUser(userID string) bool {
	st := s.storeFor(userID)
	vault, err := st.LoadVault()
	if err != nil {
		return false
	}
	active, configured := vault.Active()
	if !configured {
		return false
	}
	snap, hasSnap, snapErr := st.LoadAccountSnapshot(active.ID, active.Credentials.UID)
	if snapErr == nil && !s.needsRefresh(snap, hasSnap, defaultOnDemandStaleAge) {
		return false
	}

	now := s.now()
	scopeKey := st.userScope
	s.bgRefreshMu.Lock()
	if s.bgRefreshAt == nil {
		s.bgRefreshAt = make(map[string]time.Time)
	}
	if last, ok := s.bgRefreshAt[scopeKey]; ok && now.Sub(last) < defaultOnDemandCooldown {
		s.bgRefreshMu.Unlock()
		return false
	}
	s.bgRefreshAt[scopeKey] = now
	s.bgRefreshMu.Unlock()

	s.bgWG.Add(1)
	go func(uid string) {
		defer s.bgWG.Done()
		syncCtx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
		defer cancel()
		if _, err := s.SyncForUser(syncCtx, uid); err != nil {
			s.logger.Debug("森空岛按需后台刷新跳过或失败", "userScope", scopeKey, "error", err)
		}
	}(userID)
	return true
}

func (s *Service) Status() (Status, error) {
	return s.StatusForUser("")
}

func (s *Service) StatusForUser(userID string) (Status, error) {
	stStore := s.storeFor(userID)
	vault, err := stStore.LoadVault()
	if err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛凭证读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	active, configured := vault.Active()
	if !configured {
		return Status{Configured: false}, nil
	}
	st := Status{
		Configured:      true,
		ActiveAccountID: active.ID,
		Accounts:        make([]AccountSummary, 0, len(vault.Accounts)),
	}
	for _, rec := range vault.Accounts {
		snap, hasSnap, snapErr := stStore.LoadAccountSnapshot(rec.ID, rec.Credentials.UID)
		if snapErr != nil {
			return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛快照读取失败："+snapErr.Error(), http.StatusInternalServerError, false, nil)
		}
		isActive := rec.ID == active.ID
		summary := AccountSummary{
			ID:          rec.ID,
			UID:         rec.Credentials.UID,
			Channel:     rec.Credentials.Channel,
			Nickname:    rec.Credentials.Nickname,
			AutoRefresh: rec.Credentials.Account != "" && rec.Credentials.Password != "",
			UpdatedAt:   rec.Credentials.UpdatedAt,
			Bindings:    rec.Credentials.Bindings,
			Active:      isActive,
		}
		if hasSnap {
			summary.LastSyncedAt = snap.FetchedAt
			summary.CharacterCount = len(snap.Characters)
			summary.Sanity = snap.Sanity
			if summary.Nickname == "" {
				summary.Nickname = snap.Nickname
			}
			if snap.Profile != nil {
				summary.AvatarType = snap.Profile.AvatarType
				summary.AvatarID = snap.Profile.AvatarID
				summary.SecretaryCharID = snap.Profile.SecretaryCharID
				summary.Level = snap.Profile.Level
			}
		}
		st.Accounts = append(st.Accounts, summary)
		if isActive {
			st.UID = rec.Credentials.UID
			st.Channel = rec.Credentials.Channel
			st.Nickname = rec.Credentials.Nickname
			st.UpdatedAt = rec.Credentials.UpdatedAt
			st.Bindings = rec.Credentials.Bindings
			st.AutoRefresh = summary.AutoRefresh
			if hasSnap {
				st.LastSyncedAt = snap.FetchedAt
				st.CharacterCount = len(snap.Characters)
				st.ItemCount = len(snap.Items)
				st.Profile = snap.Profile
				st.Routine = snap.Routine
				st.Campaign = snap.Campaign
				st.Building = snap.Building
				st.Training = snap.Training
				st.Sanity = snap.Sanity
				if st.Nickname == "" {
					st.Nickname = snap.Nickname
				}
			}
		}
	}
	if signInSummary, sErr := s.SignInStatusForUser(userID); sErr == nil {
		st.SignIn = &signInSummary
	}
	return st, nil
}

func (s *Service) bindAndSave(ctx context.Context, userID string, creds Credentials, uid, targetAccountID string) (Status, error) {
	stStore := s.storeFor(userID)
	accounts, err := s.client(creds).Binding(ctx)
	if err != nil {
		return Status{}, err
	}
	chosen := accounts[0]
	for _, a := range accounts {
		if a.IsDefault {
			chosen = a
			break
		}
	}
	if uid = strings.TrimSpace(uid); uid != "" {
		found := false
		for _, a := range accounts {
			if a.UID == uid {
				chosen, found = a, true
				break
			}
		}
		if !found {
			return Status{}, apperrors.WithStatus("AGENT_SKLAND_BINDING_MISSING", "指定的角色 uid 不在绑定列表中", http.StatusNotFound, false, map[string]any{"uid": uid})
		}
	}
	creds.UID, creds.Channel, creds.Nickname = chosen.UID, chosen.ChannelName, chosen.Nickname
	creds.Bindings = accounts
	creds.UpdatedAt = timefmt.FormatMillis(s.now())

	vault, err := stStore.LoadVault()
	if err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛凭证读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	targetID := strings.TrimSpace(targetAccountID)
	matchedIdx := -1
	if targetID != "" {
		for i, rec := range vault.Accounts {
			if rec.ID == targetID {
				matchedIdx = i
				break
			}
		}
	}
	if matchedIdx < 0 && creds.Account != "" {
		for i, rec := range vault.Accounts {
			if rec.Credentials.Account != "" && strings.EqualFold(rec.Credentials.Account, creds.Account) {
				matchedIdx = i
				break
			}
		}
	}
	if matchedIdx < 0 {
		for i, rec := range vault.Accounts {
			if (creds.Cred != "" && rec.Credentials.Cred == creds.Cred) || (creds.UID != "" && rec.Credentials.UID == creds.UID) {
				matchedIdx = i
				break
			}
		}
	}

	if matchedIdx >= 0 {
		vault.Accounts[matchedIdx].Credentials = creds
		vault.ActiveID = vault.Accounts[matchedIdx].ID
	} else {
		id := targetID
		if id == "" {
			id = newAccountID()
		}
		vault.Accounts = append(vault.Accounts, AccountRecord{ID: id, Credentials: creds})
		vault.ActiveID = id
	}

	if err := stStore.SaveVault(vault); err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_FAILED", "森空岛凭证保存失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	s.invalidateTraining()
	return s.StatusForUser(userID)
}

func (s *Service) SaveCredentials(ctx context.Context, cred, token, uid string) (Status, error) {
	return s.SaveAccountCredentialsForUser(ctx, "", cred, token, uid, "")
}

func (s *Service) SaveAccountCredentialsForUser(ctx context.Context, userID, cred, token, uid, accountID string) (Status, error) {
	cred, token = strings.TrimSpace(cred), strings.TrimSpace(token)
	if cred == "" || token == "" {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_CREDENTIALS_INVALID", "cred 和 token 都必须填写", http.StatusBadRequest, false, nil)
	}
	return s.bindAndSave(ctx, userID, Credentials{Cred: cred, Token: token}, uid, accountID)
}

func (s *Service) Login(ctx context.Context, account, password, uid string) (Status, error) {
	return s.LoginAccountForUser(ctx, "", account, password, uid, "")
}

func (s *Service) LoginAccountForUser(ctx context.Context, userID, account, password, uid, accountID string) (Status, error) {
	account = strings.TrimSpace(account)
	if account == "" || password == "" {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_CREDENTIALS_INVALID", "账号和密码都必须填写", http.StatusBadRequest, false, nil)
	}
	creds, err := s.client(Credentials{}).Login(ctx, account, password)
	if err != nil {
		return Status{}, err
	}
	creds.Account, creds.Password = account, password
	return s.bindAndSave(ctx, userID, creds, uid, accountID)
}

func (s *Service) SwitchAccount(ctx context.Context, accountID string) (Status, error) {
	return s.SwitchAccountForUser(ctx, "", accountID)
}

func (s *Service) SwitchAccountForUser(ctx context.Context, userID, accountID string) (Status, error) {
	accountID = strings.TrimSpace(accountID)
	if accountID == "" {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_ACCOUNT_INVALID", "请指定要切换的森空岛账号", http.StatusBadRequest, false, nil)
	}
	stStore := s.storeFor(userID)
	vault, err := stStore.LoadVault()
	if err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛凭证读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	var target AccountRecord
	found := false
	for _, rec := range vault.Accounts {
		if rec.ID == accountID {
			target, found = rec, true
			break
		}
	}
	if !found {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_ACCOUNT_NOT_FOUND", "指定的森空岛账号不存在", http.StatusNotFound, false, map[string]any{"accountId": accountID})
	}
	vault.ActiveID = target.ID
	if err := stStore.SaveVault(vault); err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_FAILED", "切换森空岛账号失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	s.invalidateTraining()

	snap, hasSnap, snapErr := stStore.LoadAccountSnapshot(target.ID, target.Credentials.UID)
	if snapErr == nil && hasSnap {
		if s.onSync != nil {
			s.onSync(snap)
		}
		return s.StatusForUser(userID)
	}
	return s.SyncForUser(ctx, userID)
}

func (s *Service) RemoveAccount(accountID string) (Status, error) {
	return s.RemoveAccountForUser("", accountID)
}

func (s *Service) RemoveAccountForUser(userID, accountID string) (Status, error) {
	accountID = strings.TrimSpace(accountID)
	if accountID == "" {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_ACCOUNT_INVALID", "请指定要解绑的森空岛账号", http.StatusBadRequest, false, nil)
	}
	stStore := s.storeFor(userID)
	vault, err := stStore.LoadVault()
	if err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛凭证读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	next := make([]AccountRecord, 0, len(vault.Accounts))
	found := false
	for _, rec := range vault.Accounts {
		if rec.ID == accountID {
			found = true
			continue
		}
		next = append(next, rec)
	}
	if !found {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_ACCOUNT_NOT_FOUND", "指定的森空岛账号不存在", http.StatusNotFound, false, map[string]any{"accountId": accountID})
	}
	wasActive := vault.ActiveID == accountID
	vault.Accounts = next
	if wasActive {
		vault.ActiveID = ""
	}
	vault.Normalize()
	stStore.RemoveAccountSnapshot(accountID)
	if err := stStore.SaveVault(vault); err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_FAILED", "解绑森空岛账号失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	s.invalidateTraining()
	if wasActive {
		if active, ok := vault.Active(); ok {
			if snap, hasSnap, _ := stStore.LoadAccountSnapshot(active.ID, active.Credentials.UID); hasSnap && s.onSync != nil {
				s.onSync(snap)
			}
		}
	}
	return s.StatusForUser(userID)
}

func (s *Service) SwitchBinding(ctx context.Context, uid string) (Status, error) {
	return s.SwitchBindingForUser(ctx, "", uid)
}

func (s *Service) SwitchBindingForUser(ctx context.Context, userID, uid string) (Status, error) {
	uid = strings.TrimSpace(uid)
	if uid == "" {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_BINDING_INVALID", "请指定要切换的角色 UID", http.StatusBadRequest, false, nil)
	}
	stStore := s.storeFor(userID)
	vault, err := stStore.LoadVault()
	if err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛凭证读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	active, configured := vault.Active()
	if !configured {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_NOT_CONFIGURED", "尚未配置森空岛凭证", http.StatusConflict, false, nil)
	}
	creds := active.Credentials
	if _, err := s.bindAndSave(ctx, userID, creds, uid, active.ID); err != nil {
		if isAuthInvalid(err) {
			if refreshed, ok, rErr := s.refreshCredentials(ctx, userID, active.ID, creds); rErr == nil && ok {
				if _, err = s.bindAndSave(ctx, userID, refreshed, uid, active.ID); err != nil {
					return Status{}, err
				}
			} else {
				return Status{}, err
			}
		} else {
			return Status{}, err
		}
	}
	return s.SyncForUser(ctx, userID)
}

func (s *Service) Training(ctx context.Context) (Training, bool, error) {
	stStore := s.storeFor("")
	vault, err := stStore.LoadVault()
	if err != nil {
		return Training{}, false, nil
	}
	active, configured := vault.Active()
	if !configured {
		return Training{}, false, nil
	}
	creds := active.Credentials
	s.trainingMu.Lock()
	if !s.trainingAt.IsZero() && time.Since(s.trainingAt) < 30*time.Second {
		st, ok := s.training, s.trainingOK
		s.trainingMu.Unlock()
		return st, ok, nil
	}
	s.trainingMu.Unlock()

	raw, err := s.client(creds).PlayerInfo(ctx, creds.UID)
	if err != nil && isAuthInvalid(err) {
		if refreshed, ok, rErr := s.refreshCredentials(ctx, "", active.ID, creds); rErr == nil && ok {
			creds = refreshed
			raw, err = s.client(creds).PlayerInfo(ctx, creds.UID)
		}
	}
	if err != nil {
		return Training{}, false, err
	}
	var player playerPayload
	if err := json.Unmarshal(raw, &player); err != nil {
		return Training{}, false, err
	}
	var state Training
	stationed, stationedKnown := extractStationedOperators(&player)
	state.StationedOperators = stationed
	state.StationedKnown = stationedKnown
	ok := stationedKnown
	if tr := player.Building.Training; tr != nil && tr.Trainee != nil {
		state.TraineeID = tr.Trainee.CharID
		state.TargetSkill = tr.Trainee.TargetSkill
		state.RemainSecs = tr.RemainSecs
		state.SlotState = tr.SlotState
		if tr.Trainer != nil {
			state.TrainerID = tr.Trainer.CharID
		}
		if snap, has, _ := stStore.LoadAccountSnapshot(active.ID, creds.UID); has {
			for _, ch := range snap.Characters {
				if ch.ID == state.TraineeID {
					state.TraineeName = ch.Name
					break
				}
			}
		}
		ok = true
	}
	s.trainingMu.Lock()
	s.trainingAt, s.training, s.trainingOK = time.Now(), state, ok
	s.trainingMu.Unlock()
	return state, ok, nil
}

func (s *Service) invalidateTraining() {
	s.trainingMu.Lock()
	s.trainingAt, s.trainingOK = time.Time{}, false
	s.trainingMu.Unlock()
}

func (s *Service) ClearCredentials() error {
	return s.ClearCredentialsForUser("")
}

func (s *Service) ClearCredentialsForUser(userID string) error {
	s.invalidateTraining()
	if err := s.storeFor(userID).ClearCredentials(); err != nil {
		return apperrors.WithStatus("AGENT_SKLAND_STORE_FAILED", "森空岛凭证清除失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	return nil
}

func isAuthInvalid(err error) bool {
	appErr, ok := apperrors.As(err)
	return ok && appErr.Code == "AGENT_SKLAND_AUTH_INVALID"
}

func (s *Service) refreshCredentials(ctx context.Context, userID, accountID string, creds Credentials) (Credentials, bool, error) {
	if creds.Account == "" || creds.Password == "" {
		return creds, false, nil
	}
	if _, err := s.LoginAccountForUser(ctx, userID, creds.Account, creds.Password, creds.UID, accountID); err != nil {
		return creds, false, err
	}
	vault, err := s.storeFor(userID).LoadVault()
	if err != nil {
		return creds, false, err
	}
	for _, rec := range vault.Accounts {
		if rec.ID == accountID {
			return rec.Credentials, true, nil
		}
	}
	if active, ok := vault.Active(); ok {
		return active.Credentials, true, nil
	}
	return creds, false, nil
}

func (s *Service) Sync(ctx context.Context) (Status, error) {
	return s.SyncForUser(ctx, "")
}

func (s *Service) SyncForUser(ctx context.Context, userID string) (Status, error) {
	s.syncMu.Lock()
	defer s.syncMu.Unlock()

	stStore := s.storeFor(userID)
	vault, err := stStore.LoadVault()
	if err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛凭证读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	active, configured := vault.Active()
	if !configured {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_NOT_CONFIGURED", "尚未配置森空岛凭证", http.StatusConflict, false, nil)
	}
	creds := active.Credentials
	snap, err := s.fetchSnapshot(ctx, creds)
	if err != nil && isAuthInvalid(err) {
		refreshed, ok, rErr := s.refreshCredentials(ctx, userID, active.ID, creds)
		if rErr != nil {
			return Status{}, apperrors.WithStatus("AGENT_SKLAND_AUTH_INVALID", "森空岛凭证已失效，自动续期失败："+rErr.Error(), http.StatusUnauthorized, false, nil)
		}
		if ok {
			creds = refreshed
			snap, err = s.fetchSnapshot(ctx, refreshed)
		}
	}
	if err != nil {
		return Status{}, err
	}
	if err := stStore.SaveAccountSnapshot(active.ID, snap); err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_FAILED", "森空岛快照保存失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	s.invalidateTraining()
	if s.onSync != nil {
		s.onSync(snap)
	}
	return s.StatusForUser(userID)
}

func (s *Service) fetchSnapshot(ctx context.Context, creds Credentials) (Snapshot, error) {
	c := s.client(creds)
	cultivate, err := c.Cultivate(ctx, creds.UID)
	if err != nil {
		return Snapshot{}, err
	}
	playerInfo, err := c.PlayerInfo(ctx, creds.UID)
	if err != nil {
		return Snapshot{}, err
	}
	snap, err := buildSnapshot(cultivate, playerInfo)
	if err != nil {
		return Snapshot{}, err
	}
	snap.UID, snap.FetchedAt = creds.UID, timefmt.FormatMillis(s.now())
	if snap.Nickname == "" {
		snap.Nickname = creds.Nickname
	}
	return snap, nil
}

func (s *Service) Snapshot() (Snapshot, bool, error) {
	return s.SnapshotForUser("")
}

func (s *Service) SnapshotForUser(userID string) (Snapshot, bool, error) {
	stStore := s.storeFor(userID)
	vault, err := stStore.LoadVault()
	if err != nil {
		return Snapshot{}, false, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛快照读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	active, ok := vault.Active()
	if !ok {
		return Snapshot{}, false, nil
	}
	snap, has, err := stStore.LoadAccountSnapshot(active.ID, active.Credentials.UID)
	if err != nil {
		return Snapshot{}, false, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛快照读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	return snap, has, nil
}
