package auth

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/mps233/la-pluma/go/internal/config"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

const (
	legacyAccountFileName = "auth-account.json"
	usersFileName         = "auth-users.json"
	sessionsFileName      = "auth-sessions.json"
	tokensFileName        = "auth-tokens.json"
	auditFileName         = "auth-audit.json"

	defaultIterations    = 210_000
	rememberSessionTTL   = 30 * 24 * time.Hour
	shortSessionTTL      = 24 * time.Hour
	maxSessionsPerUser   = 20
	maxPATsPerUser       = 25
	maxAuditEvents       = 200
	touchPersistInterval = 5 * time.Minute
	maxFailedAttempts    = 10
	lockoutDuration      = 60 * time.Second
	failureWindow        = 10 * time.Minute
)

type legacyAccount struct {
	Username     string `json:"username"`
	PasswordHash string `json:"passwordHash"`
	CreatedAt    string `json:"createdAt"`
	UpdatedAt    string `json:"updatedAt"`
}

type usersStoreFile struct {
	Users []User `json:"users"`
}

type storedSession struct {
	ID         string `json:"id"`
	UserID     string `json:"userId"`
	TokenHash  string `json:"tokenHash"`
	CSRFToken  string `json:"csrfToken"`
	RememberMe bool   `json:"rememberMe"`
	Device     string `json:"device,omitempty"`
	UserAgent  string `json:"userAgent,omitempty"`
	RemoteAddr string `json:"remoteAddr,omitempty"`
	CreatedAt  string `json:"createdAt"`
	LastUsedAt string `json:"lastUsedAt"`
	ExpiresAt  string `json:"expiresAt"`
}

type sessionStoreFile struct {
	Sessions []storedSession `json:"sessions"`
}

type storedPAT struct {
	ID         string `json:"id"`
	UserID     string `json:"userId"`
	Name       string `json:"name"`
	Prefix     string `json:"prefix"`
	TokenHash  string `json:"tokenHash"`
	CreatedAt  string `json:"createdAt"`
	LastUsedAt string `json:"lastUsedAt,omitempty"`
	ExpiresAt  string `json:"expiresAt,omitempty"`
}

type patStoreFile struct {
	Tokens []storedPAT `json:"tokens"`
}

type auditStoreFile struct {
	Events []AuditEvent `json:"events"`
}

type Options struct {
	Paths      config.Paths
	Iterations int
	SessionTTL time.Duration
	Now        func() time.Time
}

type failureBucket struct {
	count       int
	windowStart time.Time
	lockedUntil time.Time
}

type Service struct {
	paths      config.Paths
	iterations int
	sessionTTL time.Duration
	now        func() time.Time

	mu       sync.Mutex
	users    []User
	sessions []storedSession
	tokens   []storedPAT
	audit    []AuditEvent
	loaded   bool
	failures map[string]*failureBucket
}

func NewService(opts Options) *Service {
	iterations := opts.Iterations
	if iterations <= 0 {
		iterations = defaultIterations
	}
	ttl := opts.SessionTTL
	if ttl <= 0 {
		ttl = rememberSessionTTL
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	return &Service{
		paths:      opts.Paths,
		iterations: iterations,
		sessionTTL: ttl,
		now:        nowFn,
		failures:   make(map[string]*failureBucket),
	}
}

func (s *Service) usersPath() string         { return s.paths.UserConfigPath(usersFileName) }
func (s *Service) legacyAccountPath() string { return s.paths.UserConfigPath(legacyAccountFileName) }
func (s *Service) sessionsPath() string      { return s.paths.UserConfigPath(sessionsFileName) }
func (s *Service) tokensPath() string        { return s.paths.UserConfigPath(tokensFileName) }
func (s *Service) auditPath() string         { return s.paths.UserConfigPath(auditFileName) }

func (s *Service) ensureLoadedLocked() error {
	if s.loaded {
		return nil
	}
	if raw, err := os.ReadFile(s.usersPath()); err == nil {
		var file usersStoreFile
		if uErr := json.Unmarshal(raw, &file); uErr == nil {
			s.users = file.Users
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}

	// Transparent migration from single-account auth-account.json.
	if len(s.users) == 0 {
		if raw, err := os.ReadFile(s.legacyAccountPath()); err == nil {
			var legacy legacyAccount
			if uErr := json.Unmarshal(raw, &legacy); uErr == nil && legacy.Username != "" && legacy.PasswordHash != "" {
				uid, _ := randomPrefixedID("usr_", 6)
				s.users = []User{{
					ID:           uid,
					Username:     legacy.Username,
					DisplayName:  legacy.Username,
					Role:         RoleAdmin,
					PasswordHash: legacy.PasswordHash,
					CreatedAt:    legacy.CreatedAt,
					UpdatedAt:    legacy.UpdatedAt,
				}}
				_ = s.saveUsersLocked()
			}
		}
	}

	if raw, err := os.ReadFile(s.sessionsPath()); err == nil {
		var file sessionStoreFile
		if uErr := json.Unmarshal(raw, &file); uErr == nil {
			s.sessions = file.Sessions
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	// Backfill UserID on migrated v1 sessions.
	if len(s.users) == 1 {
		changed := false
		for i := range s.sessions {
			if s.sessions[i].UserID == "" {
				s.sessions[i].UserID = s.users[0].ID
				changed = true
			}
			if s.sessions[i].CSRFToken == "" {
				if tok, err := randomBase64URL(24); err == nil {
					s.sessions[i].CSRFToken = tok
					changed = true
				}
			}
		}
		if changed {
			_ = s.saveSessionsLocked()
		}
	}

	if raw, err := os.ReadFile(s.tokensPath()); err == nil {
		var file patStoreFile
		if uErr := json.Unmarshal(raw, &file); uErr == nil {
			s.tokens = file.Tokens
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}

	if raw, err := os.ReadFile(s.auditPath()); err == nil {
		var file auditStoreFile
		if uErr := json.Unmarshal(raw, &file); uErr == nil {
			s.audit = file.Events
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}

	s.pruneExpiredSessionsLocked()
	s.loaded = true
	return nil
}

func (s *Service) saveUsersLocked() error {
	return jsonstore.Write(s.usersPath(), usersStoreFile{Users: s.users}, true)
}

func (s *Service) saveSessionsLocked() error {
	return jsonstore.Write(s.sessionsPath(), sessionStoreFile{Sessions: s.sessions}, true)
}

func (s *Service) saveTokensLocked() error {
	return jsonstore.Write(s.tokensPath(), patStoreFile{Tokens: s.tokens}, true)
}

func (s *Service) saveAuditLocked() error {
	return jsonstore.Write(s.auditPath(), auditStoreFile{Events: s.audit}, true)
}

func (s *Service) appendAuditLocked(userID, username, action, ua, remoteAddr string, ok bool, detail string) {
	id, _ := randomPrefixedID("aud_", 6)
	ev := AuditEvent{
		ID:         id,
		UserID:     userID,
		Username:   username,
		Action:     action,
		Device:     describeDevice(ua),
		RemoteAddr: clientKey(remoteAddr),
		Success:    ok,
		Detail:     detail,
		Timestamp:  timefmt.FormatMillis(s.now()),
	}
	s.audit = append(s.audit, ev)
	if len(s.audit) > maxAuditEvents {
		s.audit = s.audit[len(s.audit)-maxAuditEvents:]
	}
	_ = s.saveAuditLocked()
}

func (s *Service) pruneExpiredSessionsLocked() bool {
	now := s.now()
	kept := s.sessions[:0]
	changed := false
	for _, item := range s.sessions {
		exp, err := time.Parse(time.RFC3339Nano, item.ExpiresAt)
		if err != nil || !now.Before(exp) {
			changed = true
			continue
		}
		kept = append(kept, item)
	}
	s.sessions = kept
	return changed
}

func (s *Service) findUserByIDLocked(userID string) (int, *User) {
	for i := range s.users {
		if s.users[i].ID == userID {
			return i, &s.users[i]
		}
	}
	return -1, nil
}

func (s *Service) findUserByUsernameLocked(username string) (int, *User) {
	target := strings.ToLower(strings.TrimSpace(username))
	for i := range s.users {
		if strings.ToLower(s.users[i].Username) == target {
			return i, &s.users[i]
		}
	}
	return -1, nil
}

func (s *Service) activeAdminCountLocked() int {
	n := 0
	for _, u := range s.users {
		if u.Role == RoleAdmin && !u.Disabled {
			n++
		}
	}
	return n
}

func (s *Service) sessionCountForUserLocked(userID string) int {
	n := 0
	for _, sess := range s.sessions {
		if sess.UserID == userID {
			n++
		}
	}
	return n
}

func (s *Service) toUserSummaryLocked(u User) UserSummary {
	display := u.DisplayName
	if strings.TrimSpace(display) == "" {
		display = u.Username
	}
	return UserSummary{
		ID:            u.ID,
		Username:      u.Username,
		DisplayName:   display,
		Role:          u.Role,
		Disabled:      u.Disabled,
		CreatedAt:     u.CreatedAt,
		UpdatedAt:     u.UpdatedAt,
		LastLoginAt:   u.LastLoginAt,
		ActiveSession: s.sessionCountForUserLocked(u.ID),
	}
}

func (s *Service) HasAccount() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return false
	}
	return len(s.users) > 0
}

// FirstAdminUserID returns the earliest admin's ID (used for legacy Skland vault migration).
func (s *Service) FirstAdminUserID() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return ""
	}
	for _, u := range s.users {
		if u.Role == RoleAdmin {
			return u.ID
		}
	}
	if len(s.users) > 0 {
		return s.users[0].ID
	}
	return ""
}

func (s *Service) Status(rawToken string) Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil || len(s.users) == 0 {
		return Status{Initialized: false, Authenticated: false}
	}
	st := Status{Initialized: true}
	if sess, user, ok := s.resolveSessionLocked(rawToken); ok {
		summary := s.toUserSummaryLocked(user)
		st.Authenticated = true
		st.User = &summary
		st.Username = summary.Username
		st.CurrentSessionID = sess.ID
		st.CSRFToken = sess.CSRFToken
		return st
	}
	if _, user, ok := s.resolvePATLocked(rawToken); ok {
		summary := s.toUserSummaryLocked(user)
		st.Authenticated = true
		st.User = &summary
		st.Username = summary.Username
	}
	return st
}

func (s *Service) Setup(username, displayName, password string, rememberMe bool, userAgent, remoteAddr string) (SessionIssued, error) {
	u, err := validateUsername(username)
	if err != nil {
		return SessionIssued{}, err
	}
	if err := validatePassword(password); err != nil {
		return SessionIssued{}, err
	}
	dn, err := validateDisplayName(displayName, u)
	if err != nil {
		return SessionIssued{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_STORE_FAILED", "账号存储读取失败", http.StatusInternalServerError, false, nil)
	}
	if len(s.users) > 0 {
		return SessionIssued{}, apperrors.WithStatus("AUTH_ALREADY_INITIALIZED", "管理员账号已创建，请直接登录", http.StatusConflict, false, nil)
	}
	hash, err := hashPassword(password, s.iterations)
	if err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_HASH_FAILED", "密码加密失败", http.StatusInternalServerError, false, nil)
	}
	uid, err := randomPrefixedID("usr_", 6)
	if err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_TOKEN_FAILED", "用户编号生成失败", http.StatusInternalServerError, false, nil)
	}
	nowStr := timefmt.FormatMillis(s.now())
	user := User{
		ID:           uid,
		Username:     u,
		DisplayName:  dn,
		Role:         RoleAdmin,
		PasswordHash: hash,
		CreatedAt:    nowStr,
		UpdatedAt:    nowStr,
		LastLoginAt:  nowStr,
	}
	s.users = []User{user}
	if err := s.saveUsersLocked(); err != nil {
		s.users = nil
		return SessionIssued{}, apperrors.WithStatus("AUTH_STORE_FAILED", "账号保存失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	s.appendAuditLocked(user.ID, user.Username, "setup", userAgent, remoteAddr, true, "初始化管理员账号")
	return s.issueSessionLocked(user, rememberMe, userAgent, remoteAddr)
}

func (s *Service) Login(username, password string, rememberMe bool, userAgent, remoteAddr string) (SessionIssued, error) {
	username = strings.TrimSpace(username)
	if username == "" || password == "" {
		return SessionIssued{}, apperrors.WithStatus("AUTH_INVALID_INPUT", "请输入用户名和密码", http.StatusBadRequest, false, nil)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_STORE_FAILED", "账号存储读取失败", http.StatusInternalServerError, false, nil)
	}
	if len(s.users) == 0 {
		return SessionIssued{}, apperrors.WithStatus("AUTH_NOT_INITIALIZED", "尚未创建管理员账号，请先完成初始化", http.StatusConflict, false, nil)
	}
	key := clientKey(remoteAddr)
	now := s.now()
	if bucket := s.failures[key]; bucket != nil && now.Before(bucket.lockedUntil) {
		waitSecs := max(1, int(bucket.lockedUntil.Sub(now).Seconds()))
		return SessionIssued{}, apperrors.WithStatus("AUTH_RATE_LIMITED", fmt.Sprintf("登录尝试过于频繁，请 %d 秒后重试", waitSecs), http.StatusTooManyRequests, true, map[string]any{"retryAfterSeconds": waitSecs})
	}

	idx, user := s.findUserByUsernameLocked(username)
	if user == nil || !verifyPassword(password, user.PasswordHash) {
		s.recordFailureLocked(key, now)
		uid := ""
		if user != nil {
			uid = user.ID
		}
		s.appendAuditLocked(uid, username, "login_failed", userAgent, remoteAddr, false, "用户名或密码错误")
		return SessionIssued{}, apperrors.WithStatus("AUTH_INVALID_CREDENTIALS", "用户名或密码错误", http.StatusUnauthorized, false, nil)
	}
	if user.Disabled {
		s.appendAuditLocked(user.ID, user.Username, "login_failed", userAgent, remoteAddr, false, "账号已被禁用")
		return SessionIssued{}, apperrors.WithStatus("AUTH_USER_DISABLED", "该账号已被管理员禁用", http.StatusForbidden, false, nil)
	}
	delete(s.failures, key)
	s.users[idx].LastLoginAt = timefmt.FormatMillis(now)
	_ = s.saveUsersLocked()
	s.appendAuditLocked(user.ID, user.Username, "login_success", userAgent, remoteAddr, true, "")
	return s.issueSessionLocked(s.users[idx], rememberMe, userAgent, remoteAddr)
}

func (s *Service) AuthenticateSession(rawToken string) (Principal, bool) {
	rawToken = strings.TrimSpace(rawToken)
	if rawToken == "" {
		return Principal{}, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil || len(s.users) == 0 {
		return Principal{}, false
	}
	idx := s.findSessionIndexLocked(rawToken)
	if idx < 0 {
		return Principal{}, false
	}
	sess := &s.sessions[idx]
	_, user := s.findUserByIDLocked(sess.UserID)
	if user == nil || user.Disabled {
		return Principal{}, false
	}
	now := s.now()
	lastUsed, parseErr := time.Parse(time.RFC3339Nano, sess.LastUsedAt)
	if parseErr != nil || now.Sub(lastUsed) >= touchPersistInterval {
		sess.LastUsedAt = timefmt.FormatMillis(now)
		if sess.RememberMe {
			sess.ExpiresAt = timefmt.FormatMillis(now.Add(s.sessionTTL))
		}
		_ = s.saveSessionsLocked()
	}
	return Principal{
		UserID:      user.ID,
		Username:    user.Username,
		DisplayName: displayNameOf(*user),
		Role:        user.Role,
		AuthMethod:  "session",
		SessionID:   sess.ID,
		CSRFToken:   sess.CSRFToken,
	}, true
}

func (s *Service) AuthenticatePAT(rawToken string) (Principal, bool) {
	rawToken = strings.TrimSpace(rawToken)
	if !strings.HasPrefix(rawToken, PATPrefix) {
		return Principal{}, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil || len(s.users) == 0 {
		return Principal{}, false
	}
	idx, user, ok := s.resolvePATLocked(rawToken)
	if !ok {
		return Principal{}, false
	}
	now := s.now()
	tok := &s.tokens[idx]
	lastUsed, parseErr := time.Parse(time.RFC3339Nano, tok.LastUsedAt)
	if parseErr != nil || now.Sub(lastUsed) >= touchPersistInterval {
		tok.LastUsedAt = timefmt.FormatMillis(now)
		_ = s.saveTokensLocked()
	}
	return Principal{
		UserID:      user.ID,
		Username:    user.Username,
		DisplayName: displayNameOf(user),
		Role:        user.Role,
		AuthMethod:  "pat",
	}, true
}

// ValidateSession preserves compatibility with existing callers/tests.
func (s *Service) ValidateSession(rawToken string) (SessionInfo, bool) {
	p, ok := s.AuthenticateSession(rawToken)
	if !ok {
		return SessionInfo{}, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if idx := s.findSessionIndexLocked(rawToken); idx >= 0 {
		return toSessionInfo(s.sessions[idx], p.Username, true), true
	}
	return SessionInfo{}, false
}

func (s *Service) Logout(rawToken, ua, remoteAddr string) error {
	rawToken = strings.TrimSpace(rawToken)
	if rawToken == "" {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return nil
	}
	idx := s.findSessionIndexLocked(rawToken)
	if idx < 0 {
		return nil
	}
	sess := s.sessions[idx]
	username := ""
	if _, u := s.findUserByIDLocked(sess.UserID); u != nil {
		username = u.Username
	}
	s.sessions = append(s.sessions[:idx], s.sessions[idx+1:]...)
	err := s.saveSessionsLocked()
	s.appendAuditLocked(sess.UserID, username, "logout", ua, remoteAddr, true, "")
	return err
}

func (s *Service) ListSessions(userID, currentSessionID string) ([]SessionInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return nil, apperrors.WithStatus("AUTH_STORE_FAILED", "会话列表读取失败", http.StatusInternalServerError, false, nil)
	}
	if s.pruneExpiredSessionsLocked() {
		_ = s.saveSessionsLocked()
	}
	_, user := s.findUserByIDLocked(userID)
	username := ""
	if user != nil {
		username = user.Username
	}
	out := make([]SessionInfo, 0)
	for _, sess := range s.sessions {
		if userID != "" && sess.UserID != userID {
			continue
		}
		isCurrent := currentSessionID != "" && sess.ID == currentSessionID
		out = append(out, toSessionInfo(sess, username, isCurrent))
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Current != out[j].Current {
			return out[i].Current
		}
		return out[i].LastUsedAt > out[j].LastUsedAt
	})
	return out, nil
}

func (s *Service) RevokeSession(userID, sessionID, ua, remoteAddr string) error {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return apperrors.WithStatus("AUTH_SESSION_INVALID", "请指定要注销的会话 ID", http.StatusBadRequest, false, nil)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return apperrors.WithStatus("AUTH_STORE_FAILED", "会话读取失败", http.StatusInternalServerError, false, nil)
	}
	for i, sess := range s.sessions {
		if sess.ID == sessionID && (userID == "" || sess.UserID == userID) {
			s.sessions = append(s.sessions[:i], s.sessions[i+1:]...)
			if err := s.saveSessionsLocked(); err != nil {
				return apperrors.WithStatus("AUTH_STORE_FAILED", "会话保存失败", http.StatusInternalServerError, false, nil)
			}
			username := ""
			if _, u := s.findUserByIDLocked(sess.UserID); u != nil {
				username = u.Username
			}
			s.appendAuditLocked(sess.UserID, username, "session_revoked", ua, remoteAddr, true, sess.Device)
			return nil
		}
	}
	return apperrors.WithStatus("AUTH_SESSION_NOT_FOUND", "会话不存在或已过期", http.StatusNotFound, false, nil)
}

func (s *Service) RevokeOtherSessions(userID, currentSessionID, ua, remoteAddr string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return 0, apperrors.WithStatus("AUTH_STORE_FAILED", "会话读取失败", http.StatusInternalServerError, false, nil)
	}
	kept := make([]storedSession, 0, len(s.sessions))
	removed := 0
	for _, sess := range s.sessions {
		if userID != "" && sess.UserID != userID {
			kept = append(kept, sess)
			continue
		}
		if currentSessionID != "" && sess.ID == currentSessionID {
			kept = append(kept, sess)
		} else {
			removed++
		}
	}
	s.sessions = kept
	if err := s.saveSessionsLocked(); err != nil {
		return 0, apperrors.WithStatus("AUTH_STORE_FAILED", "会话保存失败", http.StatusInternalServerError, false, nil)
	}
	if removed > 0 {
		username := ""
		if _, u := s.findUserByIDLocked(userID); u != nil {
			username = u.Username
		}
		s.appendAuditLocked(userID, username, "session_revoked", ua, remoteAddr, true, fmt.Sprintf("注销其他 %d 个设备", removed))
	}
	return removed, nil
}

func (s *Service) UpdateProfile(userID, newDisplayName, newUsername, ua, remoteAddr string) (UserSummary, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return UserSummary{}, apperrors.WithStatus("AUTH_STORE_FAILED", "账号存储读取失败", http.StatusInternalServerError, false, nil)
	}
	idx, user := s.findUserByIDLocked(userID)
	if user == nil {
		return UserSummary{}, apperrors.WithStatus("AUTH_USER_NOT_FOUND", "用户不存在", http.StatusNotFound, false, nil)
	}

	nextUsername := user.Username
	if trimmed := strings.TrimSpace(newUsername); trimmed != "" {
		valid, err := validateUsername(trimmed)
		if err != nil {
			return UserSummary{}, err
		}
		if existingIdx, existing := s.findUserByUsernameLocked(valid); existing != nil && existingIdx != idx {
			return UserSummary{}, apperrors.WithStatus("AUTH_USERNAME_TAKEN", "该用户名已被占用", http.StatusConflict, false, nil)
		}
		nextUsername = valid
	}
	nextDisplay := user.DisplayName
	if strings.TrimSpace(newDisplayName) != "" {
		valid, err := validateDisplayName(newDisplayName, nextUsername)
		if err != nil {
			return UserSummary{}, err
		}
		nextDisplay = valid
	}

	s.users[idx].Username = nextUsername
	s.users[idx].DisplayName = nextDisplay
	s.users[idx].UpdatedAt = timefmt.FormatMillis(s.now())
	if err := s.saveUsersLocked(); err != nil {
		return UserSummary{}, apperrors.WithStatus("AUTH_STORE_FAILED", "保存个人资料失败", http.StatusInternalServerError, false, nil)
	}
	s.appendAuditLocked(user.ID, nextUsername, "profile_updated", ua, remoteAddr, true, "")
	return s.toUserSummaryLocked(s.users[idx]), nil
}

func (s *Service) ChangePassword(userID, currentPassword, newPassword, currentSessionID, ua, remoteAddr string) error {
	if currentPassword == "" {
		return apperrors.WithStatus("AUTH_INVALID_INPUT", "请输入当前密码", http.StatusBadRequest, false, nil)
	}
	if err := validatePassword(newPassword); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return apperrors.WithStatus("AUTH_STORE_FAILED", "账号存储读取失败", http.StatusInternalServerError, false, nil)
	}
	idx, user := s.findUserByIDLocked(userID)
	if user == nil {
		return apperrors.WithStatus("AUTH_USER_NOT_FOUND", "用户不存在", http.StatusNotFound, false, nil)
	}
	if !verifyPassword(currentPassword, user.PasswordHash) {
		return apperrors.WithStatus("AUTH_INVALID_CREDENTIALS", "当前密码不正确", http.StatusUnauthorized, false, nil)
	}
	hashed, err := hashPassword(newPassword, s.iterations)
	if err != nil {
		return apperrors.WithStatus("AUTH_HASH_FAILED", "密码加密失败", http.StatusInternalServerError, false, nil)
	}
	s.users[idx].PasswordHash = hashed
	s.users[idx].UpdatedAt = timefmt.FormatMillis(s.now())
	if err := s.saveUsersLocked(); err != nil {
		return apperrors.WithStatus("AUTH_STORE_FAILED", "密码保存失败", http.StatusInternalServerError, false, nil)
	}
	// Revoke all other sessions for this user.
	kept := make([]storedSession, 0, len(s.sessions))
	for _, sess := range s.sessions {
		if sess.UserID != userID || (currentSessionID != "" && sess.ID == currentSessionID) {
			kept = append(kept, sess)
		}
	}
	s.sessions = kept
	_ = s.saveSessionsLocked()
	s.appendAuditLocked(user.ID, user.Username, "password_changed", ua, remoteAddr, true, "已自动注销其他设备")
	return nil
}

// --- Personal Access Tokens (PAT) ---

func (s *Service) ListPATs(userID string) ([]PATInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return nil, apperrors.WithStatus("AUTH_STORE_FAILED", "API 密钥读取失败", http.StatusInternalServerError, false, nil)
	}
	out := make([]PATInfo, 0)
	for _, tok := range s.tokens {
		if tok.UserID != userID {
			continue
		}
		out = append(out, PATInfo{
			ID:         tok.ID,
			Name:       tok.Name,
			Prefix:     tok.Prefix,
			CreatedAt:  tok.CreatedAt,
			LastUsedAt: tok.LastUsedAt,
			ExpiresAt:  tok.ExpiresAt,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
	return out, nil
}

func (s *Service) CreatePAT(userID, name string, expiresInDays int, ua, remoteAddr string) (PATIssued, error) {
	name = strings.TrimSpace(name)
	if utf8.RuneCountInString(name) < 1 || utf8.RuneCountInString(name) > 48 {
		return PATIssued{}, apperrors.WithStatus("AUTH_PAT_INVALID", "密钥名称需要 1–48 个字符", http.StatusBadRequest, false, nil)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return PATIssued{}, apperrors.WithStatus("AUTH_STORE_FAILED", "API 密钥读取失败", http.StatusInternalServerError, false, nil)
	}
	_, user := s.findUserByIDLocked(userID)
	if user == nil || user.Disabled {
		return PATIssued{}, apperrors.WithStatus("AUTH_USER_NOT_FOUND", "用户不存在或已禁用", http.StatusNotFound, false, nil)
	}
	count := 0
	for _, t := range s.tokens {
		if t.UserID == userID {
			count++
		}
	}
	if count >= maxPATsPerUser {
		return PATIssued{}, apperrors.WithStatus("AUTH_PAT_LIMIT", fmt.Sprintf("每个账号最多创建 %d 个 API 密钥", maxPATsPerUser), http.StatusConflict, false, nil)
	}
	rawSuffix, err := randomHex(24)
	if err != nil {
		return PATIssued{}, apperrors.WithStatus("AUTH_TOKEN_FAILED", "密钥生成失败", http.StatusInternalServerError, false, nil)
	}
	id, err := randomPrefixedID("pat_", 6)
	if err != nil {
		return PATIssued{}, apperrors.WithStatus("AUTH_TOKEN_FAILED", "密钥编号生成失败", http.StatusInternalServerError, false, nil)
	}
	rawToken := PATPrefix + rawSuffix
	prefix := rawToken[:11]
	now := s.now()
	expiresAt := ""
	if expiresInDays > 0 {
		if expiresInDays > 3650 {
			expiresInDays = 3650
		}
		expiresAt = timefmt.FormatMillis(now.Add(time.Duration(expiresInDays) * 24 * time.Hour))
	}
	rec := storedPAT{
		ID:        id,
		UserID:    userID,
		Name:      name,
		Prefix:    prefix,
		TokenHash: hashToken(rawToken),
		CreatedAt: timefmt.FormatMillis(now),
		ExpiresAt: expiresAt,
	}
	s.tokens = append(s.tokens, rec)
	if err := s.saveTokensLocked(); err != nil {
		return PATIssued{}, apperrors.WithStatus("AUTH_STORE_FAILED", "API 密钥保存失败", http.StatusInternalServerError, false, nil)
	}
	s.appendAuditLocked(user.ID, user.Username, "pat_created", ua, remoteAddr, true, name)
	return PATIssued{
		Token: rawToken,
		Info: PATInfo{
			ID:        rec.ID,
			Name:      rec.Name,
			Prefix:    rec.Prefix,
			CreatedAt: rec.CreatedAt,
			ExpiresAt: rec.ExpiresAt,
		},
	}, nil
}

func (s *Service) RevokePAT(userID, patID, ua, remoteAddr string) error {
	patID = strings.TrimSpace(patID)
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return apperrors.WithStatus("AUTH_STORE_FAILED", "API 密钥读取失败", http.StatusInternalServerError, false, nil)
	}
	for i, tok := range s.tokens {
		if tok.ID == patID && tok.UserID == userID {
			s.tokens = append(s.tokens[:i], s.tokens[i+1:]...)
			if err := s.saveTokensLocked(); err != nil {
				return apperrors.WithStatus("AUTH_STORE_FAILED", "API 密钥保存失败", http.StatusInternalServerError, false, nil)
			}
			username := ""
			if _, u := s.findUserByIDLocked(userID); u != nil {
				username = u.Username
			}
			s.appendAuditLocked(userID, username, "pat_revoked", ua, remoteAddr, true, tok.Name)
			return nil
		}
	}
	return apperrors.WithStatus("AUTH_PAT_NOT_FOUND", "API 密钥不存在", http.StatusNotFound, false, nil)
}

// --- Audit Logs ---

func (s *Service) ListAuditLogs(principal Principal, limit int) ([]AuditEvent, error) {
	if limit <= 0 || limit > maxAuditEvents {
		limit = 50
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return nil, apperrors.WithStatus("AUTH_STORE_FAILED", "审计日志读取失败", http.StatusInternalServerError, false, nil)
	}
	out := make([]AuditEvent, 0, min(limit, len(s.audit)))
	for i := len(s.audit) - 1; i >= 0 && len(out) < limit; i-- {
		ev := s.audit[i]
		if !principal.IsAdmin() && ev.UserID != principal.UserID {
			continue
		}
		out = append(out, ev)
	}
	return out, nil
}

// --- Admin User Management ---

func (s *Service) ListUsers() ([]UserSummary, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return nil, apperrors.WithStatus("AUTH_STORE_FAILED", "用户列表读取失败", http.StatusInternalServerError, false, nil)
	}
	s.pruneExpiredSessionsLocked()
	out := make([]UserSummary, 0, len(s.users))
	for _, u := range s.users {
		out = append(out, s.toUserSummaryLocked(u))
	}
	return out, nil
}

func (s *Service) CreateUser(actor Principal, username, displayName, password string, role Role, ua, remoteAddr string) (UserSummary, error) {
	if !actor.IsAdmin() {
		return UserSummary{}, apperrors.WithStatus("AUTH_FORBIDDEN", "仅管理员可创建用户", http.StatusForbidden, false, nil)
	}
	u, err := validateUsername(username)
	if err != nil {
		return UserSummary{}, err
	}
	if err := validatePassword(password); err != nil {
		return UserSummary{}, err
	}
	dn, err := validateDisplayName(displayName, u)
	if err != nil {
		return UserSummary{}, err
	}
	if role == "" {
		role = RoleMember
	}
	if role != RoleAdmin && role != RoleMember {
		return UserSummary{}, apperrors.WithStatus("AUTH_INVALID_ROLE", "无效的用户角色", http.StatusBadRequest, false, nil)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return UserSummary{}, apperrors.WithStatus("AUTH_STORE_FAILED", "用户存储读取失败", http.StatusInternalServerError, false, nil)
	}
	if _, exists := s.findUserByUsernameLocked(u); exists != nil {
		return UserSummary{}, apperrors.WithStatus("AUTH_USERNAME_TAKEN", "该用户名已存在", http.StatusConflict, false, nil)
	}
	hash, err := hashPassword(password, s.iterations)
	if err != nil {
		return UserSummary{}, apperrors.WithStatus("AUTH_HASH_FAILED", "密码加密失败", http.StatusInternalServerError, false, nil)
	}
	uid, err := randomPrefixedID("usr_", 6)
	if err != nil {
		return UserSummary{}, apperrors.WithStatus("AUTH_TOKEN_FAILED", "用户编号生成失败", http.StatusInternalServerError, false, nil)
	}
	nowStr := timefmt.FormatMillis(s.now())
	created := User{
		ID:           uid,
		Username:     u,
		DisplayName:  dn,
		Role:         role,
		PasswordHash: hash,
		CreatedAt:    nowStr,
		UpdatedAt:    nowStr,
	}
	s.users = append(s.users, created)
	if err := s.saveUsersLocked(); err != nil {
		return UserSummary{}, apperrors.WithStatus("AUTH_STORE_FAILED", "用户保存失败", http.StatusInternalServerError, false, nil)
	}
	s.appendAuditLocked(actor.UserID, actor.Username, "user_created", ua, remoteAddr, true, fmt.Sprintf("创建用户 %s (%s)", u, role))
	return s.toUserSummaryLocked(created), nil
}

type UpdateUserInput struct {
	DisplayName   *string
	Role          *Role
	Disabled      *bool
	ResetPassword *string
}

func (s *Service) UpdateUser(actor Principal, targetUserID string, in UpdateUserInput, ua, remoteAddr string) (UserSummary, error) {
	if !actor.IsAdmin() {
		return UserSummary{}, apperrors.WithStatus("AUTH_FORBIDDEN", "仅管理员可管理用户", http.StatusForbidden, false, nil)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return UserSummary{}, apperrors.WithStatus("AUTH_STORE_FAILED", "用户存储读取失败", http.StatusInternalServerError, false, nil)
	}
	idx, target := s.findUserByIDLocked(strings.TrimSpace(targetUserID))
	if target == nil {
		return UserSummary{}, apperrors.WithStatus("AUTH_USER_NOT_FOUND", "目标用户不存在", http.StatusNotFound, false, nil)
	}
	next := *target
	if in.DisplayName != nil {
		dn, err := validateDisplayName(*in.DisplayName, next.Username)
		if err != nil {
			return UserSummary{}, err
		}
		next.DisplayName = dn
	}
	if in.Role != nil {
		if *in.Role != RoleAdmin && *in.Role != RoleMember {
			return UserSummary{}, apperrors.WithStatus("AUTH_INVALID_ROLE", "无效的用户角色", http.StatusBadRequest, false, nil)
		}
		if target.Role == RoleAdmin && *in.Role != RoleAdmin && !target.Disabled && s.activeAdminCountLocked() <= 1 {
			return UserSummary{}, apperrors.WithStatus("AUTH_LAST_ADMIN", "系统至少需要保留一位活跃管理员", http.StatusConflict, false, nil)
		}
		next.Role = *in.Role
	}
	revokeAll := false
	if in.Disabled != nil {
		if *in.Disabled && target.ID == actor.UserID {
			return UserSummary{}, apperrors.WithStatus("AUTH_SELF_DISABLE", "不能禁用当前正在使用的管理员账号", http.StatusConflict, false, nil)
		}
		if *in.Disabled && target.Role == RoleAdmin && !target.Disabled && s.activeAdminCountLocked() <= 1 {
			return UserSummary{}, apperrors.WithStatus("AUTH_LAST_ADMIN", "不能禁用最后一位活跃管理员", http.StatusConflict, false, nil)
		}
		next.Disabled = *in.Disabled
		if next.Disabled {
			revokeAll = true
		}
	}
	if in.ResetPassword != nil && *in.ResetPassword != "" {
		if err := validatePassword(*in.ResetPassword); err != nil {
			return UserSummary{}, err
		}
		hashed, err := hashPassword(*in.ResetPassword, s.iterations)
		if err != nil {
			return UserSummary{}, apperrors.WithStatus("AUTH_HASH_FAILED", "密码加密失败", http.StatusInternalServerError, false, nil)
		}
		next.PasswordHash = hashed
		revokeAll = true
	}
	next.UpdatedAt = timefmt.FormatMillis(s.now())
	s.users[idx] = next
	if err := s.saveUsersLocked(); err != nil {
		return UserSummary{}, apperrors.WithStatus("AUTH_STORE_FAILED", "用户更新失败", http.StatusInternalServerError, false, nil)
	}
	if revokeAll {
		s.revokeUserSessionsLocked(next.ID)
	}
	s.appendAuditLocked(actor.UserID, actor.Username, "user_updated", ua, remoteAddr, true, fmt.Sprintf("更新用户 %s", next.Username))
	return s.toUserSummaryLocked(next), nil
}

func (s *Service) DeleteUser(actor Principal, targetUserID, ua, remoteAddr string) error {
	if !actor.IsAdmin() {
		return apperrors.WithStatus("AUTH_FORBIDDEN", "仅管理员可删除用户", http.StatusForbidden, false, nil)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return apperrors.WithStatus("AUTH_STORE_FAILED", "用户存储读取失败", http.StatusInternalServerError, false, nil)
	}
	idx, target := s.findUserByIDLocked(strings.TrimSpace(targetUserID))
	if target == nil {
		return apperrors.WithStatus("AUTH_USER_NOT_FOUND", "目标用户不存在", http.StatusNotFound, false, nil)
	}
	if target.ID == actor.UserID {
		return apperrors.WithStatus("AUTH_SELF_DELETE", "不能删除当前登录账号", http.StatusConflict, false, nil)
	}
	if target.Role == RoleAdmin && !target.Disabled && s.activeAdminCountLocked() <= 1 {
		return apperrors.WithStatus("AUTH_LAST_ADMIN", "不能删除最后一位活跃管理员", http.StatusConflict, false, nil)
	}
	removedUser := *target
	s.users = append(s.users[:idx], s.users[idx+1:]...)
	if err := s.saveUsersLocked(); err != nil {
		return apperrors.WithStatus("AUTH_STORE_FAILED", "删除用户失败", http.StatusInternalServerError, false, nil)
	}
	s.revokeUserSessionsLocked(removedUser.ID)
	keptTokens := make([]storedPAT, 0, len(s.tokens))
	for _, tok := range s.tokens {
		if tok.UserID != removedUser.ID {
			keptTokens = append(keptTokens, tok)
		}
	}
	s.tokens = keptTokens
	_ = s.saveTokensLocked()
	s.appendAuditLocked(actor.UserID, actor.Username, "user_deleted", ua, remoteAddr, true, fmt.Sprintf("删除用户 %s", removedUser.Username))
	return nil
}

// ResetPasswordByUsername is used by the local recovery CLI tool.
func (s *Service) ResetPasswordByUsername(username, newPassword string) error {
	if err := validatePassword(newPassword); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return err
	}
	idx, target := s.findUserByUsernameLocked(username)
	if target == nil {
		return fmt.Errorf("未找到用户 %q", username)
	}
	hashed, err := hashPassword(newPassword, s.iterations)
	if err != nil {
		return err
	}
	s.users[idx].PasswordHash = hashed
	s.users[idx].Disabled = false
	s.users[idx].UpdatedAt = timefmt.FormatMillis(s.now())
	if err := s.saveUsersLocked(); err != nil {
		return err
	}
	s.revokeUserSessionsLocked(target.ID)
	s.appendAuditLocked(target.ID, target.Username, "password_reset", "CLI", "local", true, "通过本地 CLI 重置密码")
	return nil
}

// --- Internal helpers ---

func (s *Service) revokeUserSessionsLocked(userID string) {
	kept := make([]storedSession, 0, len(s.sessions))
	for _, sess := range s.sessions {
		if sess.UserID != userID {
			kept = append(kept, sess)
		}
	}
	s.sessions = kept
	_ = s.saveSessionsLocked()
}

func (s *Service) issueSessionLocked(user User, rememberMe bool, userAgent, remoteAddr string) (SessionIssued, error) {
	s.pruneExpiredSessionsLocked()
	rawToken, err := randomBase64URL(32)
	if err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_TOKEN_FAILED", "会话令牌生成失败", http.StatusInternalServerError, false, nil)
	}
	csrfToken, err := randomBase64URL(24)
	if err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_TOKEN_FAILED", "CSRF 令牌生成失败", http.StatusInternalServerError, false, nil)
	}
	id, err := randomHex(12)
	if err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_TOKEN_FAILED", "会话编号生成失败", http.StatusInternalServerError, false, nil)
	}
	now := s.now()
	ttl := shortSessionTTL
	if rememberMe {
		ttl = s.sessionTTL
	}
	exp := now.Add(ttl)
	entry := storedSession{
		ID:         id,
		UserID:     user.ID,
		TokenHash:  hashToken(rawToken),
		CSRFToken:  csrfToken,
		RememberMe: rememberMe,
		Device:     describeDevice(userAgent),
		UserAgent:  truncateString(strings.TrimSpace(userAgent), 200),
		RemoteAddr: clientKey(remoteAddr),
		CreatedAt:  timefmt.FormatMillis(now),
		LastUsedAt: timefmt.FormatMillis(now),
		ExpiresAt:  timefmt.FormatMillis(exp),
	}
	s.sessions = append(s.sessions, entry)
	s.enforcePerUserSessionCapLocked(user.ID)
	if err := s.saveSessionsLocked(); err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_STORE_FAILED", "会话保存失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	return SessionIssued{
		Token:      rawToken,
		CSRFToken:  csrfToken,
		RememberMe: rememberMe,
		Session:    toSessionInfo(entry, user.Username, true),
		User:       s.toUserSummaryLocked(user),
		ExpiresAt:  exp,
	}, nil
}

func (s *Service) enforcePerUserSessionCapLocked(userID string) {
	var userSessions []storedSession
	var others []storedSession
	for _, sess := range s.sessions {
		if sess.UserID == userID {
			userSessions = append(userSessions, sess)
		} else {
			others = append(others, sess)
		}
	}
	if len(userSessions) <= maxSessionsPerUser {
		return
	}
	sort.Slice(userSessions, func(i, j int) bool { return userSessions[i].LastUsedAt < userSessions[j].LastUsedAt })
	userSessions = userSessions[len(userSessions)-maxSessionsPerUser:]
	s.sessions = append(others, userSessions...)
}

func (s *Service) resolveSessionLocked(rawToken string) (storedSession, User, bool) {
	idx := s.findSessionIndexLocked(rawToken)
	if idx < 0 {
		return storedSession{}, User{}, false
	}
	sess := s.sessions[idx]
	_, user := s.findUserByIDLocked(sess.UserID)
	if user == nil || user.Disabled {
		return storedSession{}, User{}, false
	}
	return sess, *user, true
}

func (s *Service) resolvePATLocked(rawToken string) (int, User, bool) {
	rawToken = strings.TrimSpace(rawToken)
	if !strings.HasPrefix(rawToken, PATPrefix) {
		return -1, User{}, false
	}
	target := hashToken(rawToken)
	now := s.now()
	for i, tok := range s.tokens {
		if subtle.ConstantTimeCompare([]byte(tok.TokenHash), []byte(target)) != 1 {
			continue
		}
		if tok.ExpiresAt != "" {
			exp, err := time.Parse(time.RFC3339Nano, tok.ExpiresAt)
			if err != nil || !now.Before(exp) {
				return -1, User{}, false
			}
		}
		_, user := s.findUserByIDLocked(tok.UserID)
		if user == nil || user.Disabled {
			return -1, User{}, false
		}
		return i, *user, true
	}
	return -1, User{}, false
}

func (s *Service) findSessionIndexLocked(rawToken string) int {
	rawToken = strings.TrimSpace(rawToken)
	if rawToken == "" {
		return -1
	}
	now := s.now()
	target := hashToken(rawToken)
	for i, sess := range s.sessions {
		if subtle.ConstantTimeCompare([]byte(sess.TokenHash), []byte(target)) != 1 {
			continue
		}
		exp, err := time.Parse(time.RFC3339Nano, sess.ExpiresAt)
		if err != nil || !now.Before(exp) {
			return -1
		}
		return i
	}
	return -1
}

func (s *Service) recordFailureLocked(key string, now time.Time) {
	bucket := s.failures[key]
	if bucket == nil || now.Sub(bucket.windowStart) > failureWindow {
		bucket = &failureBucket{windowStart: now}
		s.failures[key] = bucket
	}
	bucket.count++
	if bucket.count >= maxFailedAttempts {
		bucket.lockedUntil = now.Add(lockoutDuration)
		bucket.count = 0
		bucket.windowStart = now
	}
}

func toSessionInfo(sess storedSession, username string, current bool) SessionInfo {
	device := sess.Device
	if device == "" || device == "未知系统" || device == "未知设备" {
		if described := describeDevice(sess.UserAgent); described != "" {
			device = described
		}
	}
	return SessionInfo{
		ID:         sess.ID,
		UserID:     sess.UserID,
		Username:   username,
		Device:     device,
		RemoteAddr: sess.RemoteAddr,
		RememberMe: sess.RememberMe,
		CreatedAt:  sess.CreatedAt,
		LastUsedAt: sess.LastUsedAt,
		ExpiresAt:  sess.ExpiresAt,
		Current:    current,
	}
}

func displayNameOf(u User) string {
	if strings.TrimSpace(u.DisplayName) != "" {
		return u.DisplayName
	}
	return u.Username
}

func validateUsername(raw string) (string, error) {
	u := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(u)
	if n < 2 || n > 32 {
		return "", apperrors.WithStatus("AUTH_INVALID_USERNAME", "用户名需要 2–32 个字符", http.StatusBadRequest, false, nil)
	}
	for _, r := range u {
		if unicode.IsControl(r) || unicode.IsSpace(r) {
			return "", apperrors.WithStatus("AUTH_INVALID_USERNAME", "用户名不能包含空格或控制字符", http.StatusBadRequest, false, nil)
		}
	}
	return u, nil
}

func validateDisplayName(raw, fallback string) (string, error) {
	dn := strings.TrimSpace(raw)
	if dn == "" {
		return fallback, nil
	}
	if utf8.RuneCountInString(dn) > 32 {
		return "", apperrors.WithStatus("AUTH_INVALID_DISPLAY_NAME", "显示昵称最多 32 个字符", http.StatusBadRequest, false, nil)
	}
	for _, r := range dn {
		if unicode.IsControl(r) {
			return "", apperrors.WithStatus("AUTH_INVALID_DISPLAY_NAME", "显示昵称不能包含控制字符", http.StatusBadRequest, false, nil)
		}
	}
	return dn, nil
}

func validatePassword(password string) error {
	n := utf8.RuneCountInString(password)
	if n < 6 || n > 128 {
		return apperrors.WithStatus("AUTH_INVALID_PASSWORD", "密码长度需要 6–128 个字符", http.StatusBadRequest, false, nil)
	}
	for _, r := range password {
		if unicode.IsControl(r) {
			return apperrors.WithStatus("AUTH_INVALID_PASSWORD", "密码不能包含控制字符", http.StatusBadRequest, false, nil)
		}
	}
	return nil
}

func hashPassword(password string, iterations int) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	derived, err := pbkdf2.Key(sha256.New, password, salt, iterations, 32)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("pbkdf2-sha256$%d$%s$%s",
		iterations,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(derived),
	), nil
}

func verifyPassword(password, encoded string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 4 || parts[0] != "pbkdf2-sha256" {
		return false
	}
	iterations, err := strconv.Atoi(parts[1])
	if err != nil || iterations < 1000 || iterations > 5_000_000 {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[2])
	if err != nil || len(salt) < 8 {
		return false
	}
	want, err := base64.RawStdEncoding.DecodeString(parts[3])
	if err != nil || len(want) == 0 {
		return false
	}
	got, err := pbkdf2.Key(sha256.New, password, salt, iterations, len(want))
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare(got, want) == 1
}

func hashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func randomBase64URL(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func randomHex(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func randomPrefixedID(prefix string, byteLen int) (string, error) {
	h, err := randomHex(byteLen)
	if err != nil {
		return "", err
	}
	return prefix + h, nil
}

func clientKey(remoteAddr string) string {
	remoteAddr = strings.TrimSpace(remoteAddr)
	if remoteAddr == "" {
		return "local"
	}
	if host, _, err := net.SplitHostPort(remoteAddr); err == nil && host != "" {
		return host
	}
	return remoteAddr
}

func describeDevice(ua string) string {
	low := strings.ToLower(ua)
	if low == "" {
		return "未知设备"
	}
	if low == "cli" {
		return "本地终端 CLI"
	}
	if strings.Contains(low, "lapluma-ios") || strings.Contains(low, "lapluma/") || strings.Contains(low, "cfnetwork") {
		if strings.Contains(low, "ipad") {
			return "iPad · La Pluma App"
		}
		return "iPhone · La Pluma App"
	}
	osName := "未知系统"
	switch {
	case strings.Contains(low, "iphone"):
		osName = "iPhone"
	case strings.Contains(low, "ipad"):
		osName = "iPad"
	case strings.Contains(low, "android"):
		osName = "Android"
	case strings.Contains(low, "mac os x") || strings.Contains(low, "macintosh"):
		osName = "macOS"
	case strings.Contains(low, "windows"):
		osName = "Windows"
	case strings.Contains(low, "linux"):
		osName = "Linux"
	}
	browser := ""
	switch {
	case strings.Contains(low, "edg/"):
		browser = "Edge"
	case strings.Contains(low, "chrome/") || strings.Contains(low, "crios/"):
		browser = "Chrome"
	case strings.Contains(low, "firefox/") || strings.Contains(low, "fxios/"):
		browser = "Firefox"
	case strings.Contains(low, "safari/"):
		browser = "Safari"
	case strings.Contains(low, "applewebkit"):
		browser = "桌面客户端"
	}
	if browser == "" {
		return osName
	}
	return osName + " · " + browser
}

func truncateString(s string, maxLen int) string {
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen]
}
