package authapi

import (
	"encoding/json"
	"net/http"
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
	mux.HandleFunc("GET /sessions", h.listSessions)
	mux.HandleFunc("DELETE /sessions/{id}", h.revokeSession)
	mux.HandleFunc("POST /sessions/revoke-others", h.revokeOtherSessions)
	mux.HandleFunc("POST /account", h.updateAccount)
	h.handler = mux
	return h
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h.handler.ServeHTTP(w, r)
}

func (h *Handler) status(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.auth == nil {
		httpx.Success(w, http.StatusOK, auth.Status{Initialized: true, Authenticated: true}, "", nil)
		return
	}
	st := h.auth.Status(extractSessionToken(r))
	httpx.Success(w, http.StatusOK, st, "", nil)
}

func (h *Handler) setup(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.auth == nil {
		writeErr(w, apperrors.WithStatus("AUTH_UNAVAILABLE", "账号服务未启用", http.StatusServiceUnavailable, false, nil))
		return
	}
	body := decodeBody(r)
	issued, err := h.auth.Setup(
		stringField(body, "username"),
		stringField(body, "password"),
		r.UserAgent(),
		remoteAddrOf(r),
	)
	if err != nil {
		writeErr(w, err)
		return
	}
	setSessionCookie(w, r, issued.Token, issued.ExpiresAt)
	httpx.Success(w, http.StatusOK, map[string]any{
		"initialized":      true,
		"authenticated":    true,
		"username":         issued.Username,
		"currentSessionId": issued.Session.ID,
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
	issued, err := h.auth.Login(
		stringField(body, "username"),
		stringField(body, "password"),
		r.UserAgent(),
		remoteAddrOf(r),
	)
	if err != nil {
		writeErr(w, err)
		return
	}
	setSessionCookie(w, r, issued.Token, issued.ExpiresAt)
	httpx.Success(w, http.StatusOK, map[string]any{
		"initialized":      true,
		"authenticated":    true,
		"username":         issued.Username,
		"currentSessionId": issued.Session.ID,
		"session":          issued.Session,
	}, "登录成功", nil)
}

func (h *Handler) logout(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.auth != nil {
		_ = h.auth.Logout(extractSessionToken(r))
	}
	clearSessionCookie(w, r)
	httpx.Success(w, http.StatusOK, map[string]any{"authenticated": false}, "已退出登录", nil)
}

func (h *Handler) listSessions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.auth == nil {
		httpx.Success(w, http.StatusOK, map[string]any{"sessions": []auth.SessionInfo{}}, "", nil)
		return
	}
	list, err := h.auth.ListSessions(extractSessionToken(r))
	if err != nil {
		writeErr(w, err)
		return
	}
	if list == nil {
		list = []auth.SessionInfo{}
	}
	httpx.Success(w, http.StatusOK, map[string]any{"sessions": list}, "", nil)
}

func (h *Handler) revokeSession(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.auth == nil {
		writeErr(w, apperrors.WithStatus("AUTH_UNAVAILABLE", "账号服务未启用", http.StatusServiceUnavailable, false, nil))
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	current := h.auth.Status(extractSessionToken(r))
	if err := h.auth.RevokeSession(id); err != nil {
		writeErr(w, err)
		return
	}
	revokedCurrent := current.CurrentSessionID != "" && current.CurrentSessionID == id
	if revokedCurrent {
		clearSessionCookie(w, r)
	}
	httpx.Success(w, http.StatusOK, map[string]any{"revoked": id, "revokedCurrent": revokedCurrent}, "会话已注销", nil)
}

func (h *Handler) revokeOtherSessions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.auth == nil {
		writeErr(w, apperrors.WithStatus("AUTH_UNAVAILABLE", "账号服务未启用", http.StatusServiceUnavailable, false, nil))
		return
	}
	removed, err := h.auth.RevokeOtherSessions(extractSessionToken(r))
	if err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"removed": removed}, "已注销其他设备会话", nil)
}

func (h *Handler) updateAccount(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.auth == nil {
		writeErr(w, apperrors.WithStatus("AUTH_UNAVAILABLE", "账号服务未启用", http.StatusServiceUnavailable, false, nil))
		return
	}
	body := decodeBody(r)
	st, err := h.auth.UpdateCredentials(
		stringField(body, "currentPassword"),
		stringField(body, "username"),
		stringField(body, "newPassword"),
		extractSessionToken(r),
	)
	if err != nil {
		writeErr(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, st, "账号信息已更新", nil)
}

func extractSessionToken(r *http.Request) string {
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

func setSessionCookie(w http.ResponseWriter, r *http.Request, token string, expiresAt time.Time) {
	maxAge := max(60, int(time.Until(expiresAt).Seconds()))
	http.SetCookie(w, &http.Cookie{
		Name:     auth.SessionCookieName,
		Value:    token,
		Path:     "/",
		Expires:  expiresAt,
		MaxAge:   maxAge,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   isSecureRequest(r),
	})
}

func clearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     auth.SessionCookieName,
		Value:    "",
		Path:     "/",
		Expires:  time.Unix(0, 0),
		MaxAge:   -1,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   isSecureRequest(r),
	})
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
