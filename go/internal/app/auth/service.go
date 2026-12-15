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
	accountFileName      = "auth-account.json"
	sessionsFileName     = "auth-sessions.json"
	defaultIterations    = 210_000
	defaultSessionTTL    = 30 * 24 * time.Hour
	maxSessions          = 20
	touchPersistInterval = 5 * time.Minute
	maxFailedAttempts    = 10
	lockoutDuration      = 60 * time.Second
	failureWindow        = 10 * time.Minute
	SessionCookieName    = "la_pluma_session"
)

type Account struct {
	Username     string `json:"username"`
	PasswordHash string `json:"passwordHash"`
	CreatedAt    string `json:"createdAt"`
	UpdatedAt    string `json:"updatedAt"`
}

type storedSession struct {
	ID         string `json:"id"`
	TokenHash  string `json:"tokenHash"`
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

type SessionInfo struct {
	ID         string `json:"id"`
	Username   string `json:"username"`
	Device     string `json:"device"`
	RemoteAddr string `json:"remoteAddr,omitempty"`
	CreatedAt  string `json:"createdAt"`
	LastUsedAt string `json:"lastUsedAt"`
	ExpiresAt  string `json:"expiresAt"`
	Current    bool   `json:"current"`
}

type SessionIssued struct {
	Token     string      `json:"-"`
	Session   SessionInfo `json:"session"`
	Username  string      `json:"username"`
	ExpiresAt time.Time   `json:"-"`
}

type Status struct {
	Initialized      bool   `json:"initialized"`
	Authenticated    bool   `json:"authenticated"`
	Username         string `json:"username,omitempty"`
	CurrentSessionID string `json:"currentSessionId,omitempty"`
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
	account  *Account
	sessions []storedSession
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
		ttl = defaultSessionTTL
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

func (s *Service) accountPath() string  { return s.paths.UserConfigPath(accountFileName) }
func (s *Service) sessionsPath() string { return s.paths.UserConfigPath(sessionsFileName) }

func (s *Service) ensureLoadedLocked() error {
	if s.loaded {
		return nil
	}
	if raw, err := os.ReadFile(s.accountPath()); err == nil {
		var acc Account
		if uErr := json.Unmarshal(raw, &acc); uErr == nil && acc.Username != "" && acc.PasswordHash != "" {
			s.account = &acc
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}

	if raw, err := os.ReadFile(s.sessionsPath()); err == nil {
		var file sessionStoreFile
		if uErr := json.Unmarshal(raw, &file); uErr == nil {
			s.sessions = file.Sessions
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	s.pruneExpiredLocked()
	s.loaded = true
	return nil
}

func (s *Service) saveAccountLocked() error {
	if s.account == nil {
		return nil
	}
	return jsonstore.Write(s.accountPath(), s.account, true)
}

func (s *Service) saveSessionsLocked() error {
	return jsonstore.Write(s.sessionsPath(), sessionStoreFile{Sessions: s.sessions}, true)
}

func (s *Service) pruneExpiredLocked() bool {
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

func (s *Service) HasAccount() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return false
	}
	return s.account != nil
}

func (s *Service) Status(rawToken string) Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil || s.account == nil {
		return Status{Initialized: false, Authenticated: false}
	}
	st := Status{Initialized: true}
	if sess, ok := s.findSessionLocked(rawToken); ok {
		st.Authenticated = true
		st.Username = s.account.Username
		st.CurrentSessionID = sess.ID
	}
	return st
}

func (s *Service) Setup(username, password, userAgent, remoteAddr string) (SessionIssued, error) {
	u, err := validateUsername(username)
	if err != nil {
		return SessionIssued{}, err
	}
	if err := validatePassword(password); err != nil {
		return SessionIssued{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_STORE_FAILED", "账号存储读取失败", http.StatusInternalServerError, false, nil)
	}
	if s.account != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_ALREADY_INITIALIZED", "管理员账号已创建，请直接登录", http.StatusConflict, false, nil)
	}
	hash, err := hashPassword(password, s.iterations)
	if err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_HASH_FAILED", "密码加密失败", http.StatusInternalServerError, false, nil)
	}
	nowStr := timefmt.FormatMillis(s.now())
	s.account = &Account{
		Username:     u,
		PasswordHash: hash,
		CreatedAt:    nowStr,
		UpdatedAt:    nowStr,
	}
	if err := s.saveAccountLocked(); err != nil {
		s.account = nil
		return SessionIssued{}, apperrors.WithStatus("AUTH_STORE_FAILED", "账号保存失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	return s.issueSessionLocked(userAgent, remoteAddr)
}

func (s *Service) Login(username, password, userAgent, remoteAddr string) (SessionIssued, error) {
	username = strings.TrimSpace(username)
	if username == "" || password == "" {
		return SessionIssued{}, apperrors.WithStatus("AUTH_INVALID_INPUT", "请输入用户名和密码", http.StatusBadRequest, false, nil)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_STORE_FAILED", "账号存储读取失败", http.StatusInternalServerError, false, nil)
	}
	if s.account == nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_NOT_INITIALIZED", "尚未创建管理员账号，请先完成初始化", http.StatusConflict, false, nil)
	}
	key := clientKey(remoteAddr)
	now := s.now()
	if bucket := s.failures[key]; bucket != nil && now.Before(bucket.lockedUntil) {
		waitSecs := max(1, int(bucket.lockedUntil.Sub(now).Seconds()))
		return SessionIssued{}, apperrors.WithStatus("AUTH_RATE_LIMITED", fmt.Sprintf("登录尝试过于频繁，请 %d 秒后重试", waitSecs), http.StatusTooManyRequests, true, map[string]any{"retryAfterSeconds": waitSecs})
	}

	userMatch := subtle.ConstantTimeCompare([]byte(username), []byte(s.account.Username)) == 1
	passMatch := verifyPassword(password, s.account.PasswordHash)
	if !userMatch || !passMatch {
		s.recordFailureLocked(key, now)
		return SessionIssued{}, apperrors.WithStatus("AUTH_INVALID_CREDENTIALS", "用户名或密码错误", http.StatusUnauthorized, false, nil)
	}
	delete(s.failures, key)
	return s.issueSessionLocked(userAgent, remoteAddr)
}

func (s *Service) ValidateSession(rawToken string) (SessionInfo, bool) {
	rawToken = strings.TrimSpace(rawToken)
	if rawToken == "" {
		return SessionInfo{}, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil || s.account == nil {
		return SessionInfo{}, false
	}
	idx := s.findSessionIndexLocked(rawToken)
	if idx < 0 {
		return SessionInfo{}, false
	}
	now := s.now()
	sess := &s.sessions[idx]
	lastUsed, parseErr := time.Parse(time.RFC3339Nano, sess.LastUsedAt)
	if parseErr != nil || now.Sub(lastUsed) >= touchPersistInterval {
		sess.LastUsedAt = timefmt.FormatMillis(now)
		sess.ExpiresAt = timefmt.FormatMillis(now.Add(s.sessionTTL))
		_ = s.saveSessionsLocked()
	}
	return toSessionInfo(*sess, s.account.Username, true), true
}

func (s *Service) Logout(rawToken string) error {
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
	s.sessions = append(s.sessions[:idx], s.sessions[idx+1:]...)
	return s.saveSessionsLocked()
}

func (s *Service) ListSessions(currentRawToken string) ([]SessionInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return nil, apperrors.WithStatus("AUTH_STORE_FAILED", "会话列表读取失败", http.StatusInternalServerError, false, nil)
	}
	if s.account == nil {
		return nil, nil
	}
	if s.pruneExpiredLocked() {
		_ = s.saveSessionsLocked()
	}
	currentHash := ""
	if strings.TrimSpace(currentRawToken) != "" {
		currentHash = hashToken(strings.TrimSpace(currentRawToken))
	}
	out := make([]SessionInfo, 0, len(s.sessions))
	for _, sess := range s.sessions {
		isCurrent := currentHash != "" && subtle.ConstantTimeCompare([]byte(sess.TokenHash), []byte(currentHash)) == 1
		out = append(out, toSessionInfo(sess, s.account.Username, isCurrent))
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Current != out[j].Current {
			return out[i].Current
		}
		return out[i].LastUsedAt > out[j].LastUsedAt
	})
	return out, nil
}

func (s *Service) RevokeSession(sessionID string) error {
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
		if sess.ID == sessionID {
			s.sessions = append(s.sessions[:i], s.sessions[i+1:]...)
			if err := s.saveSessionsLocked(); err != nil {
				return apperrors.WithStatus("AUTH_STORE_FAILED", "会话保存失败", http.StatusInternalServerError, false, nil)
			}
			return nil
		}
	}
	return apperrors.WithStatus("AUTH_SESSION_NOT_FOUND", "会话不存在或已过期", http.StatusNotFound, false, nil)
}

func (s *Service) RevokeOtherSessions(currentRawToken string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return 0, apperrors.WithStatus("AUTH_STORE_FAILED", "会话读取失败", http.StatusInternalServerError, false, nil)
	}
	currentHash := ""
	if strings.TrimSpace(currentRawToken) != "" {
		currentHash = hashToken(strings.TrimSpace(currentRawToken))
	}
	kept := make([]storedSession, 0, 1)
	removed := 0
	for _, sess := range s.sessions {
		if currentHash != "" && subtle.ConstantTimeCompare([]byte(sess.TokenHash), []byte(currentHash)) == 1 {
			kept = append(kept, sess)
		} else {
			removed++
		}
	}
	s.sessions = kept
	if err := s.saveSessionsLocked(); err != nil {
		return 0, apperrors.WithStatus("AUTH_STORE_FAILED", "会话保存失败", http.StatusInternalServerError, false, nil)
	}
	return removed, nil
}

func (s *Service) UpdateCredentials(currentPassword, newUsername, newPassword, currentRawToken string) (Status, error) {
	if currentPassword == "" {
		return Status{}, apperrors.WithStatus("AUTH_INVALID_INPUT", "请先输入当前密码", http.StatusBadRequest, false, nil)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureLoadedLocked(); err != nil {
		return Status{}, apperrors.WithStatus("AUTH_STORE_FAILED", "账号存储读取失败", http.StatusInternalServerError, false, nil)
	}
	if s.account == nil {
		return Status{}, apperrors.WithStatus("AUTH_NOT_INITIALIZED", "尚未创建管理员账号", http.StatusConflict, false, nil)
	}
	if !verifyPassword(currentPassword, s.account.PasswordHash) {
		return Status{}, apperrors.WithStatus("AUTH_INVALID_CREDENTIALS", "当前密码不正确", http.StatusUnauthorized, false, nil)
	}

	nextUsername := s.account.Username
	if trimmed := strings.TrimSpace(newUsername); trimmed != "" {
		valid, err := validateUsername(trimmed)
		if err != nil {
			return Status{}, err
		}
		nextUsername = valid
	}
	nextHash := s.account.PasswordHash
	passwordChanged := false
	if newPassword != "" {
		if err := validatePassword(newPassword); err != nil {
			return Status{}, err
		}
		hashed, err := hashPassword(newPassword, s.iterations)
		if err != nil {
			return Status{}, apperrors.WithStatus("AUTH_HASH_FAILED", "密码加密失败", http.StatusInternalServerError, false, nil)
		}
		nextHash = hashed
		passwordChanged = true
	}

	if nextUsername == s.account.Username && !passwordChanged {
		return Status{}, apperrors.WithStatus("AUTH_INVALID_INPUT", "请填写新的用户名或新密码", http.StatusBadRequest, false, nil)
	}

	s.account.Username = nextUsername
	s.account.PasswordHash = nextHash
	s.account.UpdatedAt = timefmt.FormatMillis(s.now())
	if err := s.saveAccountLocked(); err != nil {
		return Status{}, apperrors.WithStatus("AUTH_STORE_FAILED", "账号保存失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}

	// Revoke all other sessions whenever the password changes.
	if passwordChanged {
		currentHash := ""
		if strings.TrimSpace(currentRawToken) != "" {
			currentHash = hashToken(strings.TrimSpace(currentRawToken))
		}
		kept := make([]storedSession, 0, 1)
		for _, sess := range s.sessions {
			if currentHash != "" && subtle.ConstantTimeCompare([]byte(sess.TokenHash), []byte(currentHash)) == 1 {
				kept = append(kept, sess)
			}
		}
		s.sessions = kept
		_ = s.saveSessionsLocked()
	}

	st := Status{Initialized: true, Authenticated: true, Username: s.account.Username}
	if sess, ok := s.findSessionLocked(currentRawToken); ok {
		st.CurrentSessionID = sess.ID
	}
	return st, nil
}

func (s *Service) issueSessionLocked(userAgent, remoteAddr string) (SessionIssued, error) {
	s.pruneExpiredLocked()
	rawToken, err := randomBase64URL(32)
	if err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_TOKEN_FAILED", "会话令牌生成失败", http.StatusInternalServerError, false, nil)
	}
	id, err := randomHex(12)
	if err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_TOKEN_FAILED", "会话编号生成失败", http.StatusInternalServerError, false, nil)
	}
	now := s.now()
	exp := now.Add(s.sessionTTL)
	entry := storedSession{
		ID:         id,
		TokenHash:  hashToken(rawToken),
		Device:     describeDevice(userAgent),
		UserAgent:  truncateString(strings.TrimSpace(userAgent), 200),
		RemoteAddr: clientKey(remoteAddr),
		CreatedAt:  timefmt.FormatMillis(now),
		LastUsedAt: timefmt.FormatMillis(now),
		ExpiresAt:  timefmt.FormatMillis(exp),
	}
	s.sessions = append(s.sessions, entry)
	if len(s.sessions) > maxSessions {
		sort.Slice(s.sessions, func(i, j int) bool { return s.sessions[i].LastUsedAt < s.sessions[j].LastUsedAt })
		s.sessions = s.sessions[len(s.sessions)-maxSessions:]
	}
	if err := s.saveSessionsLocked(); err != nil {
		return SessionIssued{}, apperrors.WithStatus("AUTH_STORE_FAILED", "会话保存失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	return SessionIssued{
		Token:     rawToken,
		Session:   toSessionInfo(entry, s.account.Username, true),
		Username:  s.account.Username,
		ExpiresAt: exp,
	}, nil
}

func (s *Service) findSessionLocked(rawToken string) (storedSession, bool) {
	idx := s.findSessionIndexLocked(rawToken)
	if idx < 0 {
		return storedSession{}, false
	}
	return s.sessions[idx], true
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
	if device == "" {
		device = describeDevice(sess.UserAgent)
	}
	return SessionInfo{
		ID:         sess.ID,
		Username:   username,
		Device:     device,
		RemoteAddr: sess.RemoteAddr,
		CreatedAt:  sess.CreatedAt,
		LastUsedAt: sess.LastUsedAt,
		ExpiresAt:  sess.ExpiresAt,
		Current:    current,
	}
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
