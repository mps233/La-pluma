package httpapi

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
)

func newTestConfig(t *testing.T, token, basePath string) config.Config {
	t.Helper()
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(dir, "index.html"), "<!doctype html><title>La Pluma</title>")
	writeFile(t, filepath.Join(dir, "assets", "app.js"), "console.log('app')")
	writeFile(t, filepath.Join(dir, "sw.js"), "self.addEventListener('install',()=>{})")
	writeFile(t, filepath.Join(dir, "manifest.webmanifest"), `{"name":"La Pluma"}`)
	return config.Config{
		Host:     "127.0.0.1",
		Port:     3000,
		BasePath: basePath,
		Token:    token,
		Paths:    config.Paths{ClientDist: dir},
	}
}

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func newTestHandler(t *testing.T, cfg config.Config) http.Handler {
	t.Helper()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	return New(cfg, logger).Handler()
}

func request(t *testing.T, handler http.Handler, method, target string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, target, nil)
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func TestHealth(t *testing.T) {
	handler := newTestHandler(t, newTestConfig(t, "", "/"))
	rec := request(t, handler, http.MethodGet, "/health", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["success"] != true || body["status"] != "ok" {
		t.Fatalf("unexpected health body: %s", rec.Body.String())
	}
	if rec.Header().Get("X-Request-Id") == "" {
		t.Fatal("expected X-Request-Id")
	}
}

func TestStaticCacheAndFallback(t *testing.T) {
	handler := newTestHandler(t, newTestConfig(t, "", "/"))

	index := request(t, handler, http.MethodGet, "/", nil)
	if index.Code != http.StatusOK || !strings.Contains(index.Body.String(), "La Pluma") {
		t.Fatalf("index status = %d, body = %s", index.Code, index.Body.String())
	}
	if got := index.Header().Get("Cache-Control"); got != "no-cache" {
		t.Fatalf("index cache = %q", got)
	}

	asset := request(t, handler, http.MethodGet, "/assets/app.js", nil)
	if asset.Code != http.StatusOK {
		t.Fatalf("asset status = %d", asset.Code)
	}
	if got := asset.Header().Get("Cache-Control"); !strings.Contains(got, "immutable") {
		t.Fatalf("asset cache = %q", got)
	}

	sw := request(t, handler, http.MethodGet, "/sw.js", nil)
	if got := sw.Header().Get("Cache-Control"); got != "no-cache" {
		t.Fatalf("sw cache = %q", got)
	}

	spa := request(t, handler, http.MethodGet, "/settings", nil)
	if spa.Code != http.StatusOK || !strings.Contains(spa.Body.String(), "La Pluma") {
		t.Fatalf("spa status = %d, body = %s", spa.Code, spa.Body.String())
	}

	api := request(t, handler, http.MethodGet, "/api/nope", nil)
	if api.Code != http.StatusNotFound || !strings.Contains(api.Body.String(), "AGENT_NOT_FOUND") {
		t.Fatalf("api status = %d, body = %s", api.Code, api.Body.String())
	}

	missing := request(t, handler, http.MethodGet, "/assets/missing.js", nil)
	if missing.Code != http.StatusNotFound {
		t.Fatalf("missing asset status = %d", missing.Code)
	}
}

func TestAuth(t *testing.T) {
	handler := newTestHandler(t, newTestConfig(t, "secret", "/"))

	unauthorized := request(t, handler, http.MethodGet, "/api/nope", nil)
	if unauthorized.Code != http.StatusUnauthorized || !strings.Contains(unauthorized.Body.String(), "AGENT_AUTH_REQUIRED") {
		t.Fatalf("unauthorized status = %d, body = %s", unauthorized.Code, unauthorized.Body.String())
	}

	bearer := request(t, handler, http.MethodGet, "/api/nope", map[string]string{"Authorization": "Bearer secret"})
	if bearer.Code != http.StatusNotFound {
		t.Fatalf("bearer status = %d", bearer.Code)
	}

	header := request(t, handler, http.MethodGet, "/api/nope", map[string]string{"X-La-Pluma-Token": "secret"})
	if header.Code != http.StatusNotFound {
		t.Fatalf("header status = %d", header.Code)
	}

	if health := request(t, handler, http.MethodGet, "/health", nil); health.Code != http.StatusOK {
		t.Fatalf("health status = %d", health.Code)
	}

	assets := request(t, handler, http.MethodGet, "/api/maa-assets/foo.png", nil)
	if assets.Code != http.StatusNotFound {
		t.Fatalf("public assets status = %d", assets.Code)
	}
}

func TestBasePath(t *testing.T) {
	handler := newTestHandler(t, newTestConfig(t, "", "/la-pluma/"))

	index := request(t, handler, http.MethodGet, "/la-pluma/", nil)
	if index.Code != http.StatusOK || !strings.Contains(index.Body.String(), "La Pluma") {
		t.Fatalf("base index status = %d, body = %s", index.Code, index.Body.String())
	}

	spa := request(t, handler, http.MethodGet, "/la-pluma/settings", nil)
	if spa.Code != http.StatusOK || !strings.Contains(spa.Body.String(), "La Pluma") {
		t.Fatalf("base spa status = %d", spa.Code)
	}

	asset := request(t, handler, http.MethodGet, "/la-pluma/assets/app.js", nil)
	if asset.Code != http.StatusOK {
		t.Fatalf("base asset status = %d", asset.Code)
	}

	api := request(t, handler, http.MethodGet, "/la-pluma/api/nope", nil)
	if api.Code != http.StatusNotFound {
		t.Fatalf("base api status = %d", api.Code)
	}

	root := request(t, handler, http.MethodGet, "/", nil)
	if root.Code != http.StatusNotFound {
		t.Fatalf("root status = %d", root.Code)
	}
}

func TestSignalingMount(t *testing.T) {
	cfg := newTestConfig(t, "", "/")
	handler := New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)), WithSignalingHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"path": r.URL.Path})
	}))).Handler()
	login := request(t, handler, http.MethodPost, "/webrtc-signaling/api/login", nil)
	if login.Code != http.StatusOK || !strings.Contains(login.Body.String(), `"/api/login"`) {
		t.Fatalf("login status = %d, body = %s", login.Code, login.Body.String())
	}
	admin := request(t, handler, http.MethodGet, "/webrtc-signaling/admin", nil)
	if admin.Code != http.StatusOK {
		t.Fatalf("admin status = %d", admin.Code)
	}
}

func TestCORSAndGzip(t *testing.T) {
	handler := newTestHandler(t, newTestConfig(t, "", "/"))

	preflight := request(t, handler, http.MethodOptions, "/api/nope", map[string]string{"Origin": "http://localhost:5173"})
	if preflight.Code != http.StatusNoContent {
		t.Fatalf("preflight status = %d", preflight.Code)
	}
	if preflight.Header().Get("Access-Control-Allow-Origin") != "http://localhost:5173" {
		t.Fatalf("preflight origin = %q", preflight.Header().Get("Access-Control-Allow-Origin"))
	}

	gz := request(t, handler, http.MethodGet, "/api/nope", map[string]string{"Accept-Encoding": "gzip"})
	if gz.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("expected gzip, got %q", gz.Header().Get("Content-Encoding"))
	}
	reader, err := gzip.NewReader(gz.Body)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	decoded, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(decoded), "AGENT_NOT_FOUND") {
		t.Fatalf("decoded body = %s", string(decoded))
	}
}

func TestTokenSourceCanChangeAtRuntime(t *testing.T) {
	cfg := newTestConfig(t, "initial-token", "/")
	current := "initial-token"
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	handler := New(cfg, logger, WithTokenSource(func() string { return current })).Handler()

	if rec := request(t, handler, http.MethodGet, "/api/nope", map[string]string{"X-La-Pluma-Token": "initial-token"}); rec.Code == http.StatusUnauthorized {
		t.Fatalf("initial token rejected: %s", rec.Body.String())
	}
	current = "updated-token"
	if rec := request(t, handler, http.MethodGet, "/api/nope", map[string]string{"X-La-Pluma-Token": "updated-token"}); rec.Code == http.StatusUnauthorized {
		t.Fatalf("updated token rejected: %s", rec.Body.String())
	}
	if rec := request(t, handler, http.MethodGet, "/api/nope", map[string]string{"X-La-Pluma-Token": "initial-token"}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("old token still accepted: %d %s", rec.Code, rec.Body.String())
	}
}

type hijackableRecorder struct {
	*httptest.ResponseRecorder
	hijacked bool
}

func (r *hijackableRecorder) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	r.hijacked = true
	return nil, nil, nil
}

func TestAccessLogDemotesFastPollingAndRecordsHijackedStatus(t *testing.T) {
	var infoBuf bytes.Buffer
	infoLogger := slog.New(slog.NewTextHandler(&infoBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	mw := AccessLog(infoLogger)

	okHandler := mw(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	}))
	rec := httptest.NewRecorder()
	okHandler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/agent/schedules/execution", nil))
	if infoBuf.Len() != 0 {
		t.Fatalf("fast 200 polling GET should not log at INFO, got %q", infoBuf.String())
	}

	errHandler := mw(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	errHandler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/agent/schedules/execution", nil))
	if !strings.Contains(infoBuf.String(), "status=500") {
		t.Fatalf("polling 500 should log at INFO, got %q", infoBuf.String())
	}

	infoBuf.Reset()
	okHandler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/agent/schedules/execution", nil))
	if !strings.Contains(infoBuf.String(), "method=POST") {
		t.Fatalf("POST should log at INFO, got %q", infoBuf.String())
	}

	infoBuf.Reset()
	wsHandler := mw(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hj, ok := w.(http.Hijacker)
		if !ok {
			t.Fatal("expected http.Hijacker")
		}
		_, _, err := hj.Hijack()
		if err != nil {
			t.Fatalf("Hijack: %v", err)
		}
	}))
	hjRec := &hijackableRecorder{ResponseRecorder: httptest.NewRecorder()}
	wsHandler.ServeHTTP(hjRec, httptest.NewRequest(http.MethodGet, "/webrtc-signaling/connect_client", nil))
	if !hjRec.hijacked {
		t.Fatal("expected Hijack to be called")
	}
	if !strings.Contains(infoBuf.String(), "status=101") {
		t.Fatalf("hijacked connection should log status=101, got %q", infoBuf.String())
	}
}

func TestMCPMountAuthCORSAndNoContent(t *testing.T) {
	cfg := newTestConfig(t, "mcp-secret", "/")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	handler := New(cfg, logger, WithMCPHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodDelete {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		httpx.WriteJSON(w, http.StatusOK, map[string]any{
			"method": r.Method,
			"path":   r.URL.Path,
		})
	}))).Handler()

	unauth := request(t, handler, http.MethodPost, "/api/mcp", nil)
	if unauth.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated /api/mcp status = %d, body = %s", unauth.Code, unauth.Body.String())
	}

	root := request(t, handler, http.MethodPost, "/api/mcp", map[string]string{
		"Authorization": "Bearer mcp-secret",
	})
	if root.Code != http.StatusOK || !strings.Contains(root.Body.String(), `"/api/mcp"`) {
		t.Fatalf("POST /api/mcp status = %d, body = %s", root.Code, root.Body.String())
	}

	sub := request(t, handler, http.MethodPost, "/api/mcp/sub", map[string]string{
		"Authorization": "Bearer mcp-secret",
	})
	if sub.Code != http.StatusOK || !strings.Contains(sub.Body.String(), `"/sub"`) {
		t.Fatalf("POST /api/mcp/sub status = %d, body = %s", sub.Code, sub.Body.String())
	}

	preflight := request(t, handler, http.MethodOptions, "/api/mcp", map[string]string{
		"Origin": "http://localhost:5173",
	})
	if preflight.Code != http.StatusNoContent {
		t.Fatalf("OPTIONS /api/mcp status = %d", preflight.Code)
	}
	allowHeaders := preflight.Header().Get("Access-Control-Allow-Headers")
	if !strings.Contains(allowHeaders, "Mcp-Session-Id") || !strings.Contains(allowHeaders, "MCP-Protocol-Version") {
		t.Fatalf("Access-Control-Allow-Headers missing MCP headers: %q", allowHeaders)
	}
	exposeHeaders := preflight.Header().Get("Access-Control-Expose-Headers")
	if !strings.Contains(exposeHeaders, "Mcp-Session-Id") || !strings.Contains(exposeHeaders, "MCP-Protocol-Version") {
		t.Fatalf("Access-Control-Expose-Headers missing MCP headers: %q", exposeHeaders)
	}

	del := request(t, handler, http.MethodDelete, "/api/mcp", map[string]string{
		"Authorization":   "Bearer mcp-secret",
		"Accept-Encoding": "gzip",
	})
	if del.Code != http.StatusNoContent {
		t.Fatalf("DELETE /api/mcp status = %d", del.Code)
	}
	if del.Header().Get("Content-Encoding") != "" {
		t.Fatalf("DELETE 204 should not set Content-Encoding, got %q", del.Header().Get("Content-Encoding"))
	}
	if del.Body.Len() != 0 {
		t.Fatalf("DELETE 204 should have empty body, got %d bytes", del.Body.Len())
	}
}
