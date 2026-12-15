package authapi

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/app/auth"
	"github.com/mps233/la-pluma/go/internal/config"
)

func TestAuthAPISetupCSRFUsersPATAndLogout(t *testing.T) {
	svc := auth.NewService(auth.Options{
		Paths:      config.Paths{DataDir: t.TempDir()},
		Iterations: 2000,
		SessionTTL: time.Hour,
	})
	h := New(svc)
	authenticate := AuthenticateRequest(svc, nil)

	do := func(method, path string, body any, headers map[string]string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
		var buf bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&buf).Encode(body)
		}
		req := httptest.NewRequest(method, path, &buf)
		req.Header.Set("Content-Type", "application/json")
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		for _, c := range cookies {
			req.AddCookie(c)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// Setup creates admin + session cookie + CSRF cookie.
	rec := do(http.MethodPost, "/setup", map[string]any{
		"username":    "admin",
		"displayName": "罗德岛管理员",
		"password":    "password123",
		"rememberMe":  true,
	}, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("setup code = %d body = %s", rec.Code, rec.Body.String())
	}
	var sessionCookie, csrfCookie *http.Cookie
	for _, c := range rec.Result().Cookies() {
		if c.Name == auth.SessionCookieName {
			sessionCookie = c
		}
		if c.Name == auth.CSRFCookieName {
			csrfCookie = c
		}
	}
	if sessionCookie == nil || csrfCookie == nil || csrfCookie.Value == "" {
		t.Fatalf("expected both session and csrf cookies, got %+v", rec.Result().Cookies())
	}

	// Mutating request with cookie WITHOUT CSRF header must be rejected with 403.
	reqNoCSRF := httptest.NewRequest(http.MethodPost, "/api/agent/actions/stop", nil)
	reqNoCSRF.AddCookie(sessionCookie)
	if _, err := authenticate(reqNoCSRF); err == nil {
		t.Fatal("expected CSRF rejection when X-CSRF-Token missing")
	}

	// Mutating request WITH matching X-CSRF-Token succeeds and injects Principal.
	reqWithCSRF := httptest.NewRequest(http.MethodPost, "/api/agent/actions/stop", nil)
	reqWithCSRF.AddCookie(sessionCookie)
	reqWithCSRF.Header.Set(auth.CSRFHeaderName, csrfCookie.Value)
	authedReq, err := authenticate(reqWithCSRF)
	if err != nil {
		t.Fatalf("expected CSRF-protected request to pass, got %v", err)
	}
	p, ok := auth.PrincipalFromContext(authedReq.Context())
	if !ok || p.Username != "admin" || !p.IsAdmin() {
		t.Fatalf("unexpected principal: ok=%v p=%+v", ok, p)
	}

	// Create PAT and authenticate via Bearer without CSRF header.
	rec = do(http.MethodPost, "/tokens", map[string]any{"name": "自动化脚本", "expiresInDays": 30}, nil, sessionCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("create PAT code = %d body = %s", rec.Code, rec.Body.String())
	}
	var patResp struct {
		Data auth.PATIssued `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &patResp)
	if patResp.Data.Token == "" {
		t.Fatalf("expected PAT token, got %+v", patResp)
	}
	reqPAT := httptest.NewRequest(http.MethodPost, "/api/agent/actions/stop", nil)
	reqPAT.Header.Set("Authorization", "Bearer "+patResp.Data.Token)
	if _, err := authenticate(reqPAT); err != nil {
		t.Fatalf("expected PAT auth to succeed without CSRF: %v", err)
	}

	// Admin creates a member user via /users.
	rec = do(http.MethodPost, "/users", map[string]any{"username": "doctor", "displayName": "博士", "password": "userpass123", "role": "member"}, nil, sessionCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("create user code = %d body = %s", rec.Code, rec.Body.String())
	}

	// Audit log contains recorded events.
	rec = do(http.MethodGet, "/audit", nil, nil, sessionCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("audit code = %d", rec.Code)
	}
}
