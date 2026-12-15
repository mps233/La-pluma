package authapi

import (
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/app/auth"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

type Handler struct {
	auth    *auth.Service
	handler http.Handler
}

func New(service *auth.Service) *Handler {
	mux := http.NewServeMux()
	h := &Handler{auth: service}
	mux.HandleFunc("GET /status", h.status)
	mux.HandleFunc("POST /setup", h.setup)
	mux.HandleFunc("POST /login", h.login)
	mux.HandleFunc("POST /logout", h.logout)

	mux.HandleFunc("PATCH /profile", h.updateProfile)
	mux.HandleFunc("POST /password", h.changePassword)

	mux.HandleFunc("GET /sessions", h.listSessions)
	mux.HandleFunc("DELETE /sessions/{id}", h.revokeSession)
	mux.HandleFunc("POST /sessions/revoke-others", h.revokeOtherSessions)

	mux.HandleFunc("GET /tokens", h.listPATs)
	mux.HandleFunc("POST /tokens", h.createPAT)
	mux.HandleFunc("DELETE /tokens/{id}", h.revokePAT)

	mux.HandleFunc("GET /audit", h.listAudit)

	mux.HandleFunc("GET /users", h.listUsers)
	mux.HandleFunc("POST /users", h.createUser)
	mux.HandleFunc("PATCH /users/{id}", h.updateUser)
	mux.HandleFunc("DELETE /users/{id}", h.deleteUser)

	h.handler = mux
	return h
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h.handler.ServeHTTP(w, r)
}

// AuthenticateRequest resolves the caller's Principal from session cookie, PAT,
// or optional env token, and enforces CSRF for cookie-authenticated mutations.
func AuthenticateRequest(service *auth.Service, envTokenSource func() string) func(*http.Request) (*http.Request, error) {
	return func(r *http.Request) (*http.Request, error) {
		bearer := ""
		if authHeader := r.Header.Get("Authorization"); strings.HasPrefix(authHeader, "Bearer ") {
			bearer = strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
		}
		headerToken := strings.TrimSpace(r.Header.Get("X-La-Pluma-Token"))

		// 1. Optional env LA_PLUMA_TOKEN for automation scripts.
		if envTokenSource != nil {
			if want := envTokenSource(); want != "" && (sameSecret(bearer, want) || sameSecret(headerToken, want)) {
				adminID := ""
				if service != nil {
					adminID = service.FirstAdminUserID()
				}
				p := auth.Principal{
					UserID:      adminID,
					Username:    "api-token",
					DisplayName: "API Token",
					Role:        auth.RoleAdmin,
					AuthMethod:  "env_token",
				}
				return r.WithContext(auth.WithPrincipal(r.Context(), p)), nil
			}
		}

		if service == nil {
			return nil, apperrors.WithStatus("AGENT_AUTH_REQUIRED", "请先登录 La Pluma", http.StatusUnauthorized, false, nil)
		}

		// 2. Personal Access Token (Bearer lp_... or X-La-Pluma-Token lp_...) — immune to CSRF.
		for _, cand := range []string{bearer, headerToken} {
			if strings.HasPrefix(cand, auth.PATPrefix) {
				if p, ok := service.AuthenticatePAT(cand); ok {
					return r.WithContext(auth.WithPrincipal(r.Context(), p)), nil
				}
			}
		}

		// 3. Explicit session bearer token (e.g., native/API clients) — immune to CSRF.
		for _, cand := range []string{bearer, headerToken} {
			if cand != "" {
				if p, ok := service.AuthenticateSession(cand); ok {
					return r.WithContext(auth.WithPrincipal(r.Context(), p)), nil
				}
			}
		}

		// 4. Browser / WebView HttpOnly session cookie + CSRF check on mutating methods.
		if c, err := r.Cookie(auth.SessionCookieName); err == nil {
			if tok := strings.TrimSpace(c.Value); tok != "" {
				if p, ok := service.AuthenticateSession(tok); ok {
					if isMutatingMethod(r.Method) && p.CSRFToken != "" {
						gotCSRF := strings.TrimSpace(r.Header.Get(auth.CSRFHeaderName))
						if !sameSecret(gotCSRF, p.CSRFToken) {
							return nil, apperrors.WithStatus("AUTH_CSRF_INVALID", "安全校验令牌无效，请刷新页面后重试", http.StatusForbidden, false, nil)
						}
					}
					return r.WithContext(auth.WithPrincipal(r.Context(), p)), nil
				}
			}
		}

		return nil, apperrors.WithStatus("AGENT_AUTH_REQUIRED", "请先登录 La Pluma", http.StatusUnauthorized, false, nil)
	}
}

func (h *Handler) requirePrincipal(w http.ResponseWriter, r *http.Request) (auth.Principal, bool) {
	if p, ok := auth.PrincipalFromContext(r.Context()); ok && p.UserID != "" {
		return p, true
	}
	if h.auth != nil {
		if tok := extractRawToken(r); tok != "" {
			if p, ok := h.auth.AuthenticateSession(tok); ok {
				return p, true
			}
			if p, ok := h.auth.AuthenticatePAT(tok); ok {
				return p, true
			}
		}
	}
	writeErr(w, apperrors.WithStatus("AGENT_AUTH_REQUIRED", "请先登录 La Pluma", http.StatusUnauthorized, false, nil))
	return auth.Principal{}, false
}

func (h *Handler) status(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.auth == nil {
		httpx.Success(w, http.StatusOK, auth.Status{Initialized: true, Authenticated: true}, "", nil)
		return
	}
	st := h.auth.Status(extractRawToken(r))
	if st.Authenticated && st.CSRFToken != "" {
		// Ensure companion CSRF cookie is always in sync for existing sessions.
		setCSRFCookie(w, r, st.CSRFToken, time.Time{}, true)
	}
	httpx.Success(w, http.StatusOK, st, "", nil)
}

func (h *Handler) setup(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.auth == nil {
		writeErr(w, apperrors.WithStatus("AUTH_UNAVAILABLE", "账号服务未启用", http.StatusServiceUnavailable, false, nil))
		return
	}
	body := decodeBody(r)
	rememberMe := boolFieldDefault(body, "rememberMe", true)
	issued, err := h.auth.Setup(
		stringField(body, "username"),
		stringField(body, "displayName"),
		stringField(body, "password"),
		rememberMe,
		r.UserAgent(),
		remoteAddrOf(r),
	)
	if err != nil {
		writeErr(w, err)
		return
	}
	setAuthCookies(w, r, issued)
	httpx.Success(w, http.StatusOK, map[string]any{
		"initialized":      true,
		"authenticated":    true,
		"user":             issued.User,
		"username":         issued.User.Username,
		"currentSessionId": issued.Session.ID,
		"csrfToken":        issued.CSRFToken,
		"session":          issued.Session,
	}, "管理员账号已创建", nil)
}

func (h *Handler) login(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.auth == nil {
		writeErr(w, apperrors.WithStatus("AUTH_UNAVAILABLE", "账号服务未启用", http.StatusServiceUnavailable, false, nil))
		return
	}
	body := decodeBody(r)
	rememberMe := boolFieldDefault(body, "rememberMe", true)
	issued, err := h.auth.Login(
		stringField(body, "username"),
		stringField(body, "password"),
		rememberMe,
		r.UserAgent(),
		remoteAddrOf(r),
	)
	if err != nil {
		writeErr(w, err)
		return
	}
	setAuthCookies(w, r, issued)
	httpx.Success(w, http.StatusOK, map[string]any{
		"initialized":      true,
		"authenticated":    true,
		"user":             issued.User,
		"username":         issued.User.Username,
		"currentSessionId": issued.Session.ID,
		"csrfToken":        issued.CSRFToken,
		"session":          issued.Session,
	}, "登录成功", nil)
}

func (h *Handler) logout(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.auth != nil {
		_ = h.auth.Logout(extractRawToken(r), r.UserAgent(), remoteAddrOf(r))
	}
	clearAuthCookies(w, r)
	httpx.Success(w, http.StatusOK, map[string]any{"authenticated": false}, "已退出登录", nil)
}

func (h *Handler) updateProfile(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	body := decodeBody(r)
	user, err := h.auth.UpdateProfile(p.UserID, stringField(body, "displayName"), stringField(body, "username"), r.UserAgent(), remoteAddrOf(r))
	if err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"user": user}, "个人资料已更新", nil)
}

func (h *Handler) changePassword(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	body := decodeBody(r)
	if err := h.auth.ChangePassword(p.UserID, stringField(body, "currentPassword"), stringField(body, "newPassword"), p.SessionID, r.UserAgent(), remoteAddrOf(r)); err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"updated": true}, "密码已修改，其他设备已自动下线", nil)
}

func (h *Handler) listSessions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	list, err := h.auth.ListSessions(p.UserID, p.SessionID)
	if err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"sessions": list}, "", nil)
}

func (h *Handler) revokeSession(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if err := h.auth.RevokeSession(p.UserID, id, r.UserAgent(), remoteAddrOf(r)); err != nil {
		writeErr(w, err)
		return
	}
	revokedCurrent := p.SessionID != "" && p.SessionID == id
	if revokedCurrent {
		clearAuthCookies(w, r)
	}
	httpx.Success(w, http.StatusOK, map[string]any{"revoked": id, "revokedCurrent": revokedCurrent}, "会话已注销", nil)
}

func (h *Handler) revokeOtherSessions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	removed, err := h.auth.RevokeOtherSessions(p.UserID, p.SessionID, r.UserAgent(), remoteAddrOf(r))
	if err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"removed": removed}, "已注销其他设备会话", nil)
}

func (h *Handler) listPATs(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	list, err := h.auth.ListPATs(p.UserID)
	if err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"tokens": list}, "", nil)
}

func (h *Handler) createPAT(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	body := decodeBody(r)
	issued, err := h.auth.CreatePAT(p.UserID, stringField(body, "name"), intField(body, "expiresInDays"), r.UserAgent(), remoteAddrOf(r))
	if err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, issued, "API 密钥已创建，请立即保存", nil)
}

func (h *Handler) revokePAT(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if err := h.auth.RevokePAT(p.UserID, id, r.UserAgent(), remoteAddrOf(r)); err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"revoked": id}, "API 密钥已吊销", nil)
}

func (h *Handler) listAudit(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	limit := 50
	if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			limit = parsed
		}
	}
	events, err := h.auth.ListAuditLogs(p, limit)
	if err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"events": events}, "", nil)
}

func (h *Handler) listUsers(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	if !p.IsAdmin() {
		writeErr(w, apperrors.WithStatus("AUTH_FORBIDDEN", "仅管理员可查看用户列表", http.StatusForbidden, false, nil))
		return
	}
	users, err := h.auth.ListUsers()
	if err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"users": users}, "", nil)
}

func (h *Handler) createUser(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	body := decodeBody(r)
	user, err := h.auth.CreateUser(
		p,
		stringField(body, "username"),
		stringField(body, "displayName"),
		stringField(body, "password"),
		auth.Role(strings.TrimSpace(stringField(body, "role"))),
		r.UserAgent(),
		remoteAddrOf(r),
	)
	if err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"user": user}, "用户已创建", nil)
}

func (h *Handler) updateUser(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	body := decodeBody(r)
	var in auth.UpdateUserInput
	if v, exists := body["displayName"]; exists {
		if s, ok := v.(string); ok {
			in.DisplayName = &s
		}
	}
	if v, exists := body["role"]; exists {
		if s, ok := v.(string); ok {
			role := auth.Role(strings.TrimSpace(s))
			in.Role = &role
		}
	}
	if v, exists := body["disabled"]; exists {
		if b, ok := v.(bool); ok {
			in.Disabled = &b
		}
	}
	if v, exists := body["password"]; exists {
		if s, ok := v.(string); ok && s != "" {
			in.ResetPassword = &s
		}
	}
	user, err := h.auth.UpdateUser(p, r.PathValue("id"), in, r.UserAgent(), remoteAddrOf(r))
	if err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"user": user}, "用户信息已更新", nil)
}

func (h *Handler) deleteUser(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requirePrincipal(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if err := h.auth.DeleteUser(p, id, r.UserAgent(), remoteAddrOf(r)); err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"deleted": id}, "用户已删除", nil)
}

// --- Cookie & Request Helpers ---

func extractRawToken(r *http.Request) string {
	if c, err := r.Cookie(auth.SessionCookieName); err == nil {
		if v := strings.TrimSpace(c.Value); v != "" {
			return v
		}
	}
	if authHeader := r.Header.Get("Authorization"); strings.HasPrefix(authHeader, "Bearer ") {
		if v := strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer ")); v != "" {
			return v
		}
	}
	return strings.TrimSpace(r.Header.Get("X-La-Pluma-Token"))
}

func setAuthCookies(w http.ResponseWriter, r *http.Request, issued auth.SessionIssued) {
	sessionCookie := &http.Cookie{
		Name:     auth.SessionCookieName,
		Value:    issued.Token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   isSecureRequest(r),
	}
	if issued.RememberMe {
		sessionCookie.Expires = issued.ExpiresAt
		sessionCookie.MaxAge = max(60, int(time.Until(issued.ExpiresAt).Seconds()))
	}
	http.SetCookie(w, sessionCookie)
	setCSRFCookie(w, r, issued.CSRFToken, issued.ExpiresAt, issued.RememberMe)
}

func setCSRFCookie(w http.ResponseWriter, r *http.Request, csrfToken string, expiresAt time.Time, persistent bool) {
	c := &http.Cookie{
		Name:     auth.CSRFCookieName,
		Value:    csrfToken,
		Path:     "/",
		HttpOnly: false,
		SameSite: http.SameSiteLaxMode,
		Secure:   isSecureRequest(r),
	}
	if persistent && !expiresAt.IsZero() {
		c.Expires = expiresAt
		c.MaxAge = max(60, int(time.Until(expiresAt).Seconds()))
	}
	http.SetCookie(w, c)
}

func clearAuthCookies(w http.ResponseWriter, r *http.Request) {
	secure := isSecureRequest(r)
	for _, spec := range []struct {
		name     string
		httpOnly bool
	}{
		{auth.SessionCookieName, true},
		{auth.CSRFCookieName, false},
	} {
		http.SetCookie(w, &http.Cookie{
			Name:     spec.name,
			Value:    "",
			Path:     "/",
			Expires:  time.Unix(0, 0),
			MaxAge:   -1,
			HttpOnly: spec.httpOnly,
			SameSite: http.SameSiteLaxMode,
			Secure:   secure,
		})
	}
}

func isMutatingMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	}
	return false
}

func sameSecret(a, b string) bool {
	return len(a) == len(b) && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

func isSecureRequest(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	return strings.EqualFold(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")), "https")
}

func remoteAddrOf(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		if first, _, ok := strings.Cut(xff, ","); ok {
			return strings.TrimSpace(first)
		}
		return xff
	}
	return r.RemoteAddr
}

func decodeBody(r *http.Request) map[string]any {
	if r == nil || r.Body == nil {
		return map[string]any{}
	}
	var out map[string]any
	if err := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20)).Decode(&out); err != nil || out == nil {
		return map[string]any{}
	}
	return out
}

func stringField(m map[string]any, key string) string {
	v, _ := m[key].(string)
	return v
}

func boolFieldDefault(m map[string]any, key string, fallback bool) bool {
	v, ok := m[key]
	if !ok {
		return fallback
	}
	b, ok := v.(bool)
	if !ok {
		return fallback
	}
	return b
}

func intField(m map[string]any, key string) int {
	v, ok := m[key]
	if !ok {
		return 0
	}
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	}
	return 0
}

func writeErr(w http.ResponseWriter, err error) {
	if appErr, ok := apperrors.As(err); ok {
		httpx.Failure(w, appErr.StatusCode, &httpx.APIError{
			Code:      appErr.Code,
			Message:   appErr.Message,
			Retryable: appErr.Retryable,
			Details:   appErr.Details,
		})
		return
	}
	httpx.Failure(w, http.StatusInternalServerError, httpx.NewError("INTERNAL_ERROR", err.Error()))
}
