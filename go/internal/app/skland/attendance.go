package skland

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

const (
	arknightsAttendancePath = "/api/v1/game/attendance"
	endfieldAttendancePath  = "/web/v1/game/endfield/attendance"

	SignInStatusSigned        = "signed"
	SignInStatusAlreadySigned = "already_signed"
	SignInStatusFailed        = "failed"
)

var shanghaiLoc = func() *time.Location {
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		return time.FixedZone("CST", 8*3600)
	}
	return loc
}()

// SignInNotifier sends optional attendance notifications when enabled by the user.
type SignInNotifier interface {
	Notify(ctx context.Context, title, content, level string) error
}

type SignInConfig struct {
	AutoSignIn     bool `json:"autoSignIn"`
	Arknights      bool `json:"arknights"`
	Endfield       bool `json:"endfield"`
	NotifyOnSignIn bool `json:"notifyOnSignIn"`
}

func defaultSignInConfig() SignInConfig {
	return SignInConfig{
		AutoSignIn:     false,
		Arknights:      true,
		Endfield:       true,
		NotifyOnSignIn: false,
	}
}

type SignInReward struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

type SignInGameResult struct {
	Game        string         `json:"game"` // arknights | endfield
	GameName    string         `json:"gameName"`
	AccountID   string         `json:"accountId,omitempty"`
	UID         string         `json:"uid,omitempty"`
	RoleID      string         `json:"roleId,omitempty"`
	ServerID    string         `json:"serverId,omitempty"`
	Nickname    string         `json:"nickname,omitempty"`
	ChannelName string         `json:"channelName,omitempty"`
	Status      string         `json:"status"` // signed | already_signed | failed
	Rewards     []SignInReward `json:"rewards,omitempty"`
	Message     string         `json:"message,omitempty"`
}

type SignInRecord struct {
	Date       string             `json:"date"`
	ExecutedAt string             `json:"executedAt"`
	Success    bool               `json:"success"`
	Results    []SignInGameResult `json:"results"`
}

type SignInSummary struct {
	Config      SignInConfig  `json:"config"`
	Today       string        `json:"today"`
	SignedToday bool          `json:"signedToday"`
	LastRecord  *SignInRecord `json:"lastRecord,omitempty"`
}

type signInStoreFile struct {
	Config     *SignInConfig `json:"config,omitempty"`
	LastRecord *SignInRecord `json:"lastRecord,omitempty"`
}

type GameBinding struct {
	AppCode     string
	GameID      int
	UID         string
	ChannelName string
	Nickname    string
	Roles       []EndfieldRoleBinding
}

type EndfieldRoleBinding struct {
	RoleID   string
	ServerID string
	Nickname string
}

func (s *Store) signInPath() string {
	if s.userScope == "" {
		return s.paths.UserConfigPath("skland-signin.json")
	}
	return s.paths.UserConfigPath(filepath.Join("skland-users", s.userScope, "signin.json"))
}

func (s *Store) LoadSignInState() (signInStoreFile, error) {
	raw, err := os.ReadFile(s.signInPath())
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			if s.userScope != "" && s.inheritLegacy {
				raw, err = os.ReadFile(s.paths.UserConfigPath("skland-signin.json"))
				if err != nil {
					if errors.Is(err, os.ErrNotExist) {
						return signInStoreFile{}, nil
					}
					return signInStoreFile{}, err
				}
			} else {
				return signInStoreFile{}, nil
			}
		} else {
			return signInStoreFile{}, err
		}
	}
	var st signInStoreFile
	if err := json.Unmarshal(raw, &st); err != nil {
		return signInStoreFile{}, err
	}
	return st, nil
}

func (s *Store) SaveSignInState(st signInStoreFile) error {
	return jsonstore.Write(s.signInPath(), st, true)
}

func (c *Client) postSigned(ctx context.Context, path string, body any, extraHeaders map[string]string) (int, string, json.RawMessage, error) {
	rawBody, err := json.Marshal(body)
	if err != nil {
		return 0, "", nil, err
	}
	ts := time.Now().Unix() - 2
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+path, bytes.NewReader(rawBody))
	if err != nil {
		return 0, "", nil, err
	}
	headers := map[string]string{
		"Content-Type": "application/json",
		"cred":         c.Cred,
		"sign":         signRequest(c.Token, path, string(rawBody), ts),
		"platform":     "",
		"timestamp":    strconv.FormatInt(ts, 10),
		"dId":          "",
		"vName":        "",
		"User-Agent":   sklandUserAgent,
		"Connection":   "close",
	}
	for k, v := range extraHeaders {
		headers[k] = v
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return 0, "", nil, apperrors.WithStatus("AGENT_SKLAND_REQUEST_FAILED", "森空岛签到请求失败："+err.Error(), http.StatusBadGateway, true, nil)
	}
	defer resp.Body.Close()

	var env struct {
		Code    int             `json:"code"`
		Message string          `json:"message"`
		Data    json.RawMessage `json:"data"`
	}
	if json.NewDecoder(resp.Body).Decode(&env) != nil {
		return 0, "", nil, apperrors.WithStatus("AGENT_SKLAND_RESPONSE_INVALID", "森空岛签到返回内容无法解析", http.StatusBadGateway, true, nil)
	}
	if resp.StatusCode == http.StatusUnauthorized || env.Code == 10000 || env.Code == 10002 {
		return env.Code, env.Message, env.Data, apperrors.WithStatus("AGENT_SKLAND_AUTH_INVALID", "森空岛凭证已失效，请重新获取 cred/token", http.StatusUnauthorized, false, map[string]any{"code": env.Code})
	}
	return env.Code, strings.TrimSpace(env.Message), env.Data, nil
}

// AllGameBindings fetches all bound games (Arknights and Endfield) for attendance.
func (c *Client) AllGameBindings(ctx context.Context) ([]GameBinding, error) {
	var payload struct {
		List []struct {
			AppCode     string `json:"appCode"`
			BindingList []struct {
				UID         string `json:"uid"`
				GameID      int    `json:"gameId"`
				ChannelName string `json:"channelName"`
				Nickname    string `json:"nickname"`
				NickName    string `json:"nickName"`
				Roles       []struct {
					RoleID   string `json:"roleId"`
					ServerID string `json:"serverId"`
					Nickname string `json:"nickname"`
					NickName string `json:"nickName"`
				} `json:"roles"`
			} `json:"bindingList"`
		} `json:"list"`
	}
	if err := c.get(ctx, "/api/v1/game/player/binding", nil, &payload); err != nil {
		return nil, err
	}
	out := make([]GameBinding, 0)
	for _, app := range payload.List {
		code := strings.ToLower(strings.TrimSpace(app.AppCode))
		for _, b := range app.BindingList {
			name := strings.TrimSpace(b.Nickname)
			if name == "" {
				name = strings.TrimSpace(b.NickName)
			}
			gameID := b.GameID
			if gameID == 0 {
				switch code {
				case "arknights":
					gameID = 1
				case "endfield":
					gameID = 3
				}
			}
			roles := make([]EndfieldRoleBinding, 0, len(b.Roles))
			for _, r := range b.Roles {
				if strings.TrimSpace(r.RoleID) == "" {
					continue
				}
				rName := strings.TrimSpace(r.Nickname)
				if rName == "" {
					rName = strings.TrimSpace(r.NickName)
				}
				roles = append(roles, EndfieldRoleBinding{
					RoleID:   strings.TrimSpace(r.RoleID),
					ServerID: strings.TrimSpace(r.ServerID),
					Nickname: rName,
				})
			}
			out = append(out, GameBinding{
				AppCode:     code,
				GameID:      gameID,
				UID:         strings.TrimSpace(b.UID),
				ChannelName: strings.TrimSpace(b.ChannelName),
				Nickname:    name,
				Roles:       roles,
			})
		}
	}
	return out, nil
}

func isAlreadySigned(code int, msg string) bool {
	if code == 10001 {
		return true
	}
	return strings.Contains(msg, "请勿重复") || strings.Contains(msg, "已签到") || strings.Contains(msg, "已经签到")
}

func (c *Client) SignInArknights(ctx context.Context, uid, nickname, channelName string) (SignInGameResult, error) {
	res := SignInGameResult{
		Game:        "arknights",
		GameName:    "明日方舟",
		UID:         uid,
		Nickname:    nickname,
		ChannelName: channelName,
	}
	code, msg, data, err := c.postSigned(ctx, arknightsAttendancePath, map[string]any{"gameId": 1, "uid": uid}, nil)
	if err != nil {
		res.Status = SignInStatusFailed
		res.Message = err.Error()
		return res, err
	}
	if code != 0 {
		if isAlreadySigned(code, msg) {
			res.Status = SignInStatusAlreadySigned
			res.Message = firstNonEmptyStr(msg, "今日已签到")
			return res, nil
		}
		res.Status = SignInStatusFailed
		res.Message = firstNonEmptyStr(msg, fmt.Sprintf("签到失败（code=%d）", code))
		return res, nil
	}
	var payload struct {
		Awards []struct {
			Count    int `json:"count"`
			Resource struct {
				Name string `json:"name"`
			} `json:"resource"`
		} `json:"awards"`
	}
	if json.Unmarshal(data, &payload) == nil {
		for _, a := range payload.Awards {
			name := strings.TrimSpace(a.Resource.Name)
			if name == "" {
				continue
			}
			cnt := a.Count
			if cnt <= 0 {
				cnt = 1
			}
			res.Rewards = append(res.Rewards, SignInReward{Name: name, Count: cnt})
		}
	}
	res.Status = SignInStatusSigned
	res.Message = formatRewardsMessage("签到成功", res.Rewards)
	return res, nil
}

func (c *Client) SignInEndfield(ctx context.Context, roleID, serverID, nickname, channelName string) (SignInGameResult, error) {
	res := SignInGameResult{
		Game:        "endfield",
		GameName:    "明日方舟：终末地",
		RoleID:      roleID,
		ServerID:    serverID,
		Nickname:    nickname,
		ChannelName: channelName,
	}
	extra := map[string]string{
		"sk-game-role": fmt.Sprintf("3_%s_%s", roleID, serverID),
		"referer":      "https://game.skland.com/",
		"origin":       "https://game.skland.com/",
	}
	code, msg, data, err := c.postSigned(ctx, endfieldAttendancePath, map[string]any{
		"gameId":   3,
		"roleId":   roleID,
		"serverId": serverID,
	}, extra)
	if err != nil {
		res.Status = SignInStatusFailed
		res.Message = err.Error()
		return res, err
	}
	if code != 0 {
		if isAlreadySigned(code, msg) {
			res.Status = SignInStatusAlreadySigned
			res.Message = firstNonEmptyStr(msg, "今日已签到")
			return res, nil
		}
		res.Status = SignInStatusFailed
		res.Message = firstNonEmptyStr(msg, fmt.Sprintf("签到失败（code=%d）", code))
		return res, nil
	}
	var payload struct {
		AwardIDs []struct {
			ID string `json:"id"`
		} `json:"awardIds"`
		ResourceInfoMap map[string]struct {
			Name  string `json:"name"`
			Count int    `json:"count"`
		} `json:"resourceInfoMap"`
	}
	if json.Unmarshal(data, &payload) == nil {
		for _, a := range payload.AwardIDs {
			info, ok := payload.ResourceInfoMap[a.ID]
			if !ok || strings.TrimSpace(info.Name) == "" {
				continue
			}
			cnt := info.Count
			if cnt <= 0 {
				cnt = 1
			}
			res.Rewards = append(res.Rewards, SignInReward{Name: strings.TrimSpace(info.Name), Count: cnt})
		}
	}
	res.Status = SignInStatusSigned
	res.Message = formatRewardsMessage("签到成功", res.Rewards)
	return res, nil
}

func formatRewardsMessage(prefix string, rewards []SignInReward) string {
	if len(rewards) == 0 {
		return prefix
	}
	parts := make([]string, 0, len(rewards))
	for _, r := range rewards {
		parts = append(parts, fmt.Sprintf("%s×%d", r.Name, r.Count))
	}
	return prefix + "：" + strings.Join(parts, "、")
}

func firstNonEmptyStr(values ...string) string {
	for _, v := range values {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

func (s *Service) todayCST() string {
	return s.now().In(shanghaiLoc).Format("2006-01-02")
}

func (s *Service) SignInStatusForUser(userID string) (SignInSummary, error) {
	stStore := s.storeFor(userID)
	file, err := stStore.LoadSignInState()
	if err != nil {
		return SignInSummary{}, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛签到记录读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	cfg := defaultSignInConfig()
	if file.Config != nil {
		cfg = *file.Config
	}
	today := s.todayCST()
	signedToday := file.LastRecord != nil && file.LastRecord.Date == today && file.LastRecord.Success
	return SignInSummary{
		Config:      cfg,
		Today:       today,
		SignedToday: signedToday,
		LastRecord:  file.LastRecord,
	}, nil
}

func (s *Service) UpdateSignInConfigForUser(userID string, cfg SignInConfig) (SignInSummary, error) {
	stStore := s.storeFor(userID)
	file, err := stStore.LoadSignInState()
	if err != nil {
		file = signInStoreFile{}
	}
	cp := cfg
	file.Config = &cp
	if err := stStore.SaveSignInState(file); err != nil {
		return SignInSummary{}, apperrors.WithStatus("AGENT_SKLAND_STORE_FAILED", "森空岛签到配置保存失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	return s.SignInStatusForUser(userID)
}

// SignInForUser runs Skland attendance across all bound accounts for the user.
func (s *Service) SignInForUser(ctx context.Context, userID string) (SignInSummary, error) {
	s.signInMu.Lock()
	defer s.signInMu.Unlock()

	stStore := s.storeFor(userID)
	vault, err := stStore.LoadVault()
	if err != nil {
		return SignInSummary{}, apperrors.WithStatus("AGENT_SKLAND_STORE_INVALID", "森空岛凭证读取失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	if len(vault.Accounts) == 0 {
		return SignInSummary{}, apperrors.WithStatus("AGENT_SKLAND_NOT_CONFIGURED", "尚未配置森空岛凭证", http.StatusConflict, false, nil)
	}
	file, err := stStore.LoadSignInState()
	if err != nil {
		file = signInStoreFile{}
	}
	cfg := defaultSignInConfig()
	if file.Config != nil {
		cfg = *file.Config
	}
	if !cfg.Arknights && !cfg.Endfield {
		return SignInSummary{}, apperrors.Validation("AGENT_SKLAND_SIGNIN_DISABLED", "请至少启用一个签到游戏（明日方舟或终末地）", nil)
	}

	results := make([]SignInGameResult, 0)
	vaultDirty := false

	for idx := range vault.Accounts {
		rec := vault.Accounts[idx]
		creds := rec.Credentials
		client := s.client(creds)
		bindings, bindErr := client.AllGameBindings(ctx)
		if isAuthInvalid(bindErr) && creds.Account != "" && creds.Password != "" {
			if refreshed, loginErr := s.client(Credentials{}).Login(ctx, creds.Account, creds.Password); loginErr == nil {
				creds.Cred, creds.Token, creds.UpdatedAt = refreshed.Cred, refreshed.Token, refreshed.UpdatedAt
				vault.Accounts[idx].Credentials = creds
				vaultDirty = true
				client = s.client(creds)
				bindings, bindErr = client.AllGameBindings(ctx)
			}
		}
		if bindErr != nil {
			results = append(results, SignInGameResult{
				Game:      "arknights",
				GameName:  "森空岛账号",
				AccountID: rec.ID,
				UID:       creds.UID,
				Nickname:  creds.Nickname,
				Status:    SignInStatusFailed,
				Message:   bindErr.Error(),
			})
			continue
		}

		for _, b := range bindings {
			if cfg.Arknights && (b.GameID == 1 || b.AppCode == "arknights") && b.UID != "" {
				r, _ := client.SignInArknights(ctx, b.UID, b.Nickname, b.ChannelName)
				r.AccountID = rec.ID
				results = append(results, r)
			}
			if cfg.Endfield && (b.GameID == 3 || b.AppCode == "endfield") {
				for _, role := range b.Roles {
					r, _ := client.SignInEndfield(ctx, role.RoleID, role.ServerID, firstNonEmptyStr(role.Nickname, b.Nickname), b.ChannelName)
					r.AccountID = rec.ID
					results = append(results, r)
				}
			}
		}
	}

	if vaultDirty {
		_ = stStore.SaveVault(vault)
	}

	allOK := len(results) > 0
	for _, r := range results {
		if r.Status == SignInStatusFailed {
			allOK = false
			break
		}
	}
	now := s.now()
	record := SignInRecord{
		Date:       now.In(shanghaiLoc).Format("2006-01-02"),
		ExecutedAt: timefmt.FormatMillis(now),
		Success:    allOK,
		Results:    results,
	}
	file.LastRecord = &record
	if err := stStore.SaveSignInState(file); err != nil {
		s.logger.Warn("保存森空岛签到记录失败", "error", err)
	}

	if cfg.NotifyOnSignIn && s.notifier != nil && len(results) > 0 {
		lines := make([]string, 0, len(results))
		level := "success"
		for _, r := range results {
			label := r.GameName
			if r.Nickname != "" {
				label += " (" + r.Nickname + ")"
			}
			lines = append(lines, label+"："+r.Message)
			if r.Status == SignInStatusFailed {
				level = "warning"
			}
		}
		_ = s.notifier.Notify(ctx, "森空岛签到汇报", strings.Join(lines, "\n"), level)
	}

	return SignInSummary{
		Config:      cfg,
		Today:       record.Date,
		SignedToday: record.Success,
		LastRecord:  &record,
	}, nil
}

func (s *Service) autoSignInUserIfDue(ctx context.Context, userID string) {
	summary, err := s.SignInStatusForUser(userID)
	if err != nil || !summary.Config.AutoSignIn || summary.SignedToday {
		return
	}
	if !summary.Config.Arknights && !summary.Config.Endfield {
		return
	}
	stStore := s.storeFor(userID)
	vault, err := stStore.LoadVault()
	if err != nil || len(vault.Accounts) == 0 {
		return
	}
	// Avoid retrying repeatedly on the same day if a recent attempt failed within the last 30 minutes.
	if summary.LastRecord != nil && summary.LastRecord.Date == summary.Today {
		if ts, parseErr := time.Parse(time.RFC3339Nano, summary.LastRecord.ExecutedAt); parseErr == nil {
			if s.now().Sub(ts) < 30*time.Minute {
				return
			}
		}
	}
	signCtx, cancel := context.WithTimeout(ctx, 40*time.Second)
	defer cancel()
	if _, err := s.SignInForUser(signCtx, userID); err != nil {
		s.logger.Debug("森空岛自动签到跳过或失败", "userScope", stStore.userScope, "error", err)
	}
}
