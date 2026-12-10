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
	defaultBaseURL    = "https://zonai.skland.com"
	hypergryphBaseURL = "https://as.hypergryph.com"
	sklandAppCode     = "4ca99fa6b56cc2ba"
	sklandUserAgent   = "Skland/1.53.0 (com.hypergryph.skland; build:105300018; Android 31; ) Okhttp/4.11.0"
)

type Credentials struct {
	Cred      string `json:"cred"`
	Token     string `json:"token"`
	UID       string `json:"uid"`
	Channel   string `json:"channel,omitempty"`
	Nickname  string `json:"nickname,omitempty"`
	UpdatedAt string `json:"updatedAt"`
	Account   string `json:"account,omitempty"`
	Password  string `json:"password,omitempty"`
}
type Skill struct {
	ID    string `json:"id"`
	Level int    `json:"level"`
}
type Character struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	EvolvePhase int     `json:"evolvePhase"`
	Level       int     `json:"level"`
	Skills      []Skill `json:"skills"`
}
type Training struct {
	TraineeID   string `json:"traineeId,omitempty"`
	TraineeName string `json:"traineeName,omitempty"`
	TargetSkill int    `json:"targetSkill"`
	TrainerID   string `json:"trainerId,omitempty"`
	TrainerName string `json:"trainerName,omitempty"`
	RemainSecs  int    `json:"remainSecs"`
	SlotState   int    `json:"slotState"`
}
type Sanity struct {
	Current              int    `json:"current"`
	Max                  int    `json:"max"`
	ReportAt             string `json:"reportAt"`
	CompleteRecoveryTime int64  `json:"completeRecoveryTime,omitempty"`
}
type Snapshot struct {
	FetchedAt  string      `json:"fetchedAt"`
	UID        string      `json:"uid"`
	Nickname   string      `json:"nickname,omitempty"`
	Characters []Character `json:"characters"`
	Training   *Training   `json:"training,omitempty"`
	Sanity     *Sanity     `json:"sanity,omitempty"`
}
type Status struct {
	Configured     bool      `json:"configured"`
	UID            string    `json:"uid,omitempty"`
	Channel        string    `json:"channel,omitempty"`
	Nickname       string    `json:"nickname,omitempty"`
	UpdatedAt      string    `json:"updatedAt,omitempty"`
	LastSyncedAt   string    `json:"lastSyncedAt,omitempty"`
	CharacterCount int       `json:"characterCount"`
	Training       *Training `json:"training,omitempty"`
	Sanity         *Sanity   `json:"sanity,omitempty"`
	AutoRefresh    bool      `json:"autoRefresh"`
}
type BindingAccount struct {
	UID         string `json:"uid"`
	ChannelName string `json:"channelName"`
	Nickname    string `json:"nickname"`
	IsOfficial  bool   `json:"isOfficial"`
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
			BindingList []BindingAccount `json:"bindingList"`
		} `json:"list"`
	}
	if err := c.get(ctx, "/api/v1/game/player/binding", nil, &payload); err != nil {
		return nil, err
	}
	accounts := make([]BindingAccount, 0)
	for _, app := range payload.List {
		if app.AppCode == "arknights" {
			accounts = append(accounts, app.BindingList...)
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
	Paths   config.Paths
	Logger  *slog.Logger
	BaseURL string
	HTTP    *http.Client
	Now     func() time.Time
}

type Service struct {
	store      *Store
	logger     *slog.Logger
	baseURL    string
	http       *http.Client
	now        func() time.Time
	trainingMu sync.Mutex
	trainingAt time.Time
	training   Training
	trainingOK bool
}

func NewService(o Options) *Service {
	if o.Logger == nil {
		o.Logger = slog.Default()
	}
	if o.Now == nil {
		o.Now = func() time.Time { return time.Now().UTC() }
	}
	return &Service{store: NewStore(o.Paths), logger: o.Logger, baseURL: o.BaseURL, http: o.HTTP, now: o.Now}
}

func (s *Service) client(c Credentials) *Client { return NewClient(s.baseURL, c.Cred, c.Token, s.http) }

func (s *Service) Status() (Status, error) {
	creds, configured, err := s.store.LoadCredentials()
	if err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛凭证读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	snap, hasSnap, err := s.store.LoadSnapshot()
	if err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛快照读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	st := Status{Configured: configured}
	if configured {
		st.UID, st.Channel, st.Nickname, st.UpdatedAt = creds.UID, creds.Channel, creds.Nickname, creds.UpdatedAt
		st.AutoRefresh = creds.Account != "" && creds.Password != ""
	}
	if hasSnap {
		st.LastSyncedAt, st.CharacterCount, st.Training, st.Sanity = snap.FetchedAt, len(snap.Characters), snap.Training, snap.Sanity
		if st.Nickname == "" {
			st.Nickname = snap.Nickname
		}
	}
	return st, nil
}

func (s *Service) bindAndSave(ctx context.Context, creds Credentials, uid string) (Status, error) {
	accounts, err := s.client(creds).Binding(ctx)
	if err != nil {
		return Status{}, err
	}
	chosen := accounts[0]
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
	if creds.UpdatedAt == "" {
		creds.UpdatedAt = timefmt.FormatMillis(s.now())
	}
	if err := s.store.SaveCredentials(creds); err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_FAILED", "森空岛凭证保存失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	s.invalidateTraining()
	return s.Status()
}

func (s *Service) SaveCredentials(ctx context.Context, cred, token, uid string) (Status, error) {
	cred, token = strings.TrimSpace(cred), strings.TrimSpace(token)
	if cred == "" || token == "" {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_CREDENTIALS_INVALID", "cred 和 token 都必须填写", http.StatusBadRequest, false, nil)
	}
	return s.bindAndSave(ctx, Credentials{Cred: cred, Token: token}, uid)
}

func (s *Service) Login(ctx context.Context, account, password, uid string) (Status, error) {
	account = strings.TrimSpace(account)
	if account == "" || password == "" {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_CREDENTIALS_INVALID", "账号和密码都必须填写", http.StatusBadRequest, false, nil)
	}
	creds, err := s.client(Credentials{}).Login(ctx, account, password)
	if err != nil {
		return Status{}, err
	}
	creds.Account, creds.Password = account, password
	return s.bindAndSave(ctx, creds, uid)
}

func (s *Service) Training(ctx context.Context) (Training, bool, error) {
	creds, configured, err := s.store.LoadCredentials()
	if err != nil || !configured {
		return Training{}, false, nil
	}
	s.trainingMu.Lock()
	if !s.trainingAt.IsZero() && time.Since(s.trainingAt) < 30*time.Second {
		st, ok := s.training, s.trainingOK
		s.trainingMu.Unlock()
		return st, ok, nil
	}
	s.trainingMu.Unlock()

	raw, err := s.client(creds).PlayerInfo(ctx, creds.UID)
	if err != nil && isAuthInvalid(err) {
		if refreshed, ok, rErr := s.refreshCredentials(ctx, creds); rErr == nil && ok {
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
	ok := false
	if tr := player.Building.Training; tr != nil && tr.Trainee != nil {
		state = Training{TraineeID: tr.Trainee.CharID, TargetSkill: tr.Trainee.TargetSkill, RemainSecs: tr.RemainSecs, SlotState: tr.SlotState}
		if snap, has, _ := s.store.LoadSnapshot(); has {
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
	s.invalidateTraining()
	if err := s.store.ClearCredentials(); err != nil {
		return apperrors.WithStatus("AGENT_SKLAND_STORE_FAILED", "森空岛凭证清除失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	return nil
}

func isAuthInvalid(err error) bool {
	appErr, ok := apperrors.As(err)
	return ok && appErr.Code == "AGENT_SKLAND_AUTH_INVALID"
}

func (s *Service) refreshCredentials(ctx context.Context, creds Credentials) (Credentials, bool, error) {
	if creds.Account == "" || creds.Password == "" {
		return creds, false, nil
	}
	if _, err := s.Login(ctx, creds.Account, creds.Password, creds.UID); err != nil {
		return creds, false, err
	}
	refreshed, ok, err := s.store.LoadCredentials()
	if err != nil || !ok {
		return creds, false, err
	}
	return refreshed, true, nil
}

func (s *Service) Sync(ctx context.Context) (Status, error) {
	creds, configured, err := s.store.LoadCredentials()
	if err != nil || !configured {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_NOT_CONFIGURED", "尚未配置森空岛凭证", http.StatusConflict, false, nil)
	}
	snap, err := s.fetchSnapshot(ctx, creds)
	if err != nil && isAuthInvalid(err) {
		refreshed, ok, rErr := s.refreshCredentials(ctx, creds)
		if rErr != nil {
			return Status{}, apperrors.WithStatus("AGENT_SKLAND_AUTH_INVALID", "森空岛凭证已失效，自动续期失败："+rErr.Error(), http.StatusUnauthorized, false, nil)
		}
		if ok {
			snap, err = s.fetchSnapshot(ctx, refreshed)
		}
	}
	if err != nil {
		return Status{}, err
	}
	if err := s.store.SaveSnapshot(snap); err != nil {
		return Status{}, apperrors.WithStatus("AGENT_SKLAND_STORE_FAILED", "森空岛快照保存失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	s.invalidateTraining()
	return s.Status()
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
	snap, ok, err := s.store.LoadSnapshot()
	if err != nil {
		return Snapshot{}, false, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛快照读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	return snap, ok, nil
}

type playerPayload struct {
	Status struct {
		Name string `json:"name"`
		AP   struct {
			Current              *int   `json:"current"`
			Max                  *int   `json:"max"`
			CompleteRecoveryTime *int64 `json:"completeRecoveryTime"`
		} `json:"ap"`
	} `json:"status"`
	Building struct {
		Training *struct {
			Trainee *struct {
				CharID      string `json:"charId"`
				TargetSkill int    `json:"targetSkill"`
			} `json:"trainee"`
			Trainer *struct {
				CharID string `json:"charId"`
			} `json:"trainer"`
			RemainSecs int `json:"remainSecs"`
			SlotState  int `json:"slotState"`
		} `json:"training"`
	} `json:"building"`
}

func buildSanity(currentPtr, maxPtr *int, completePtr *int64) *Sanity {
	var current, maxVal int
	var complete int64
	if currentPtr != nil {
		current = *currentPtr
	}
	if maxPtr != nil {
		maxVal = *maxPtr
	}
	if completePtr != nil {
		complete = *completePtr
	}
	if complete > 10_000_000_000 {
		complete /= 1000
	}
	if complete > 0 {
		if rem := int(time.Until(time.Unix(complete, 0).UTC()).Seconds()); rem > 0 {
			missing := (rem + 359) / 360
			if maxVal == 0 && currentPtr != nil {
				maxVal = current + missing
			}
			if maxVal > 0 {
				computed := maxVal - missing
				if computed < 0 {
					computed = 0
				}
				delta := current - computed
				if delta < 0 {
					delta = -delta
				}
				if currentPtr == nil || delta > 1 {
					current = computed
				}
			}
		} else {
			if maxVal == 0 && currentPtr != nil {
				maxVal = current
			}
			if maxVal > 0 {
				current = maxVal
			}
		}
	}
	if maxVal == 0 {
		maxVal = current
	}
	if current < 0 {
		current = 0
	}
	if maxVal < current {
		maxVal = current
	}
	if maxVal == 0 {
		return nil
	}
	return &Sanity{Current: current, Max: maxVal, ReportAt: timefmt.FormatMillis(time.Now()), CompleteRecoveryTime: complete}
}

func buildSnapshot(cultivateRaw, playerRaw json.RawMessage) (Snapshot, error) {
	var cultivate struct {
		Characters []Character `json:"characters"`
	}
	if json.Unmarshal(cultivateRaw, &cultivate) != nil {
		return Snapshot{}, apperrors.WithStatus("AGENT_SKLAND_RESPONSE_INVALID", "森空岛养成数据无法解析", http.StatusBadGateway, true, nil)
	}
	var player playerPayload
	if json.Unmarshal(playerRaw, &player) != nil {
		return Snapshot{}, apperrors.WithStatus("AGENT_SKLAND_RESPONSE_INVALID", "森空岛实时数据无法解析", http.StatusBadGateway, true, nil)
	}
	names := make(map[string]string, len(cultivate.Characters))
	for i := range cultivate.Characters {
		if cultivate.Characters[i].Skills == nil {
			cultivate.Characters[i].Skills = []Skill{}
		}
		names[cultivate.Characters[i].ID] = cultivate.Characters[i].Name
	}
	if cultivate.Characters == nil {
		cultivate.Characters = []Character{}
	}
	snap := Snapshot{
		Nickname: player.Status.Name, Characters: cultivate.Characters,
		Sanity: buildSanity(player.Status.AP.Current, player.Status.AP.Max, player.Status.AP.CompleteRecoveryTime),
	}
	if tr := player.Building.Training; tr != nil && tr.Trainee != nil {
		entry := &Training{
			TraineeID: tr.Trainee.CharID, TraineeName: names[tr.Trainee.CharID],
			TargetSkill: tr.Trainee.TargetSkill, RemainSecs: tr.RemainSecs, SlotState: tr.SlotState,
		}
		if tr.Trainer != nil {
			entry.TrainerID, entry.TrainerName = tr.Trainer.CharID, names[tr.Trainer.CharID]
		}
		snap.Training = entry
	}
	return snap, nil
}
