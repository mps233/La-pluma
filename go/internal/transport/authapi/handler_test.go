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

func TestAuthAPISetupLoginSessionsLogout(t *testing.T) {
	svc := auth.NewService(auth.Options{
		Paths:      config.Paths{DataDir: t.TempDir()},
		Iterations: 2000,
		SessionTTL: time.Hour,
	})
	h := New(svc)

	do := func(method, path string, body any, cookies ...*http.Cookie) *httptest.ResponseRecorder {
		var buf bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&buf).Encode(body)
		}
		req := httptest.NewRequest(method, path, &buf)
		req.Header.Set("Content-Type", "application/json")
		for _, c := range cookies {
			req.AddCookie(c)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// Uninitialized status
	rec := do(http.MethodGet, "/status", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status code = %d", rec.Code)
	}
	var statusResp struct {
		Data auth.Status `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &statusResp)
	if statusResp.Data.Initialized || statusResp.Data.Authenticated {
		t.Fatalf("expected uninitialized, got %+v", statusResp.Data)
	}

	// Setup account
	rec = do(http.MethodPost, "/setup", map[string]string{"username": "doctor", "password": "password123"})
	if rec.Code != http.StatusOK {
		t.Fatalf("setup code = %d body = %s", rec.Code, rec.Body.String())
	}
	cookies := rec.Result().Cookies()
	if len(cookies) == 0 || cookies[0].Name != auth.SessionCookieName || cookies[0].Value == "" {
		t.Fatalf("expected session cookie, got %+v", cookies)
	}
	sessionCookie := cookies[0]

	// Status with cookie
	rec = do(http.MethodGet, "/status", nil, sessionCookie)
	_ = json.Unmarshal(rec.Body.Bytes(), &statusResp)
	if !statusResp.Data.Initialized || !statusResp.Data.Authenticated || statusResp.Data.Username != "doctor" {
		t.Fatalf("expected authenticated doctor, got %+v", statusResp.Data)
	}

	// List sessions
	rec = do(http.MethodGet, "/sessions", nil, sessionCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("sessions code = %d", rec.Code)
	}

	// Logout clears cookie & invalidates session
	rec = do(http.MethodPost, "/logout", nil, sessionCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("logout code = %d", rec.Code)
	}
	rec = do(http.MethodGet, "/status", nil, sessionCookie)
	statusResp.Data = auth.Status{}
	_ = json.Unmarshal(rec.Body.Bytes(), &statusResp)
	if statusResp.Data.Authenticated {
		t.Fatal("expected unauthenticated after logout")
	}

	// Login again
	rec = do(http.MethodPost, "/login", map[string]string{"username": "doctor", "password": "password123"})
	if rec.Code != http.StatusOK {
		t.Fatalf("login code = %d body = %s", rec.Code, rec.Body.String())
	}
}
