package agentapi

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/mps233/la-pluma/go/internal/app/auth"
	appconfig "github.com/mps233/la-pluma/go/internal/app/config"
	"github.com/mps233/la-pluma/go/internal/config"
)

func doRequestWithPrincipal(t *testing.T, handler http.Handler, p *auth.Principal, method, target, body string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	var reader *strings.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	var req *http.Request
	if reader != nil {
		req = httptest.NewRequest(method, target, reader)
		req.Header.Set("Content-Type", "application/json")
	} else {
		req = httptest.NewRequest(method, target, nil)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	if p != nil {
		req = req.WithContext(auth.WithPrincipal(req.Context(), *p))
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func TestStrictJSONDecodingAndBodyLimit(t *testing.T) {
	_, handler := newTestHandler(t)

	// Malformed JSON -> 400
	bad := doJSONRequest(t, handler, http.MethodPost, "/actions/stop", `{invalid`)
	if bad.Code != http.StatusBadRequest || envelopeErrorCode(t, bad) != "AGENT_REQUEST_BODY_INVALID" {
		t.Fatalf("malformed json = %d, body = %s", bad.Code, bad.Body.String())
	}

	// Non-object JSON -> 400
	arr := doJSONRequest(t, handler, http.MethodPost, "/actions/stop", `[1,2,3]`)
	if arr.Code != http.StatusBadRequest || envelopeErrorCode(t, arr) != "AGENT_REQUEST_BODY_INVALID" {
		t.Fatalf("non-object json = %d, body = %s", arr.Code, arr.Body.String())
	}

	// Trailing garbage -> 400
	trailing := doJSONRequest(t, handler, http.MethodPost, "/actions/stop", `{}{}`)
	if trailing.Code != http.StatusBadRequest || envelopeErrorCode(t, trailing) != "AGENT_REQUEST_BODY_INVALID" {
		t.Fatalf("trailing json = %d, body = %s", trailing.Code, trailing.Body.String())
	}

	// Empty body -> still valid
	empty := doRequest(t, handler, http.MethodPost, "/actions/stop")
	if empty.Code != http.StatusOK {
		t.Fatalf("empty stop body = %d, body = %s", empty.Code, empty.Body.String())
	}

	// Oversized body (> 4 MiB) -> 413
	huge := `{"pad":"` + strings.Repeat("a", maxRequestBodyBytes+64) + `"}`
	tooLarge := doJSONRequest(t, handler, http.MethodPost, "/actions/stop", huge)
	if tooLarge.Code != http.StatusRequestEntityTooLarge || envelopeErrorCode(t, tooLarge) != "AGENT_REQUEST_BODY_TOO_LARGE" {
		t.Fatalf("oversized body = %d, body = %s", tooLarge.Code, tooLarge.Body.String())
	}

	tooLargeConfig := doJSONRequest(t, handler, http.MethodPost, "/config/user/test", huge)
	if tooLargeConfig.Code != http.StatusRequestEntityTooLarge || envelopeErrorCode(t, tooLargeConfig) != "AGENT_REQUEST_BODY_TOO_LARGE" {
		t.Fatalf("oversized config body = %d, body = %s", tooLargeConfig.Code, tooLargeConfig.Body.String())
	}
}

func TestAdminRoleGuards(t *testing.T) {
	_, handler := newTestHandler(t)
	member := &auth.Principal{UserID: "u-member", Username: "amiya", Role: auth.RoleMember}
	admin := &auth.Principal{UserID: "u-admin", Username: "doctor", Role: auth.RoleAdmin}

	adminRoutes := []struct {
		method, target, body string
	}{
		{http.MethodGet, "/config-directory", ""},
		{http.MethodPost, "/actions/open-config-directory", ""},
		{http.MethodPost, "/app-update/install", ""},
		{http.MethodPost, "/actions/update-core", `{}`},
		{http.MethodPost, "/actions/hot-update-resources", `{}`},
		{http.MethodPost, "/actions/cancel-update", ""},
		{http.MethodPost, "/actions/configure-auto-update", `{}`},
		{http.MethodGet, "/notifications/config", ""},
		{http.MethodPost, "/notifications/config", `{}`},
		{http.MethodPost, "/actions/test-notification-channel", `{"channel":"webhook"}`},
		{http.MethodPost, "/config/user/test", `{}`},
		{http.MethodDelete, "/config/user/test", ""},
		{http.MethodPost, "/config/maa/default", `{}`},
		{http.MethodPost, "/config/cli/resource-source", `{}`},
		{http.MethodPost, "/logs/recent/clear", ""},
		{http.MethodPost, "/logs/cleanup", `{}`},
		{http.MethodGet, "/logs/files", ""},
		{http.MethodGet, "/logs/files/asst.log", ""},
	}
	for _, rt := range adminRoutes {
		rec := doRequestWithPrincipal(t, handler, member, rt.method, rt.target, rt.body, nil)
		if rec.Code != http.StatusForbidden || envelopeErrorCode(t, rec) != "AGENT_FORBIDDEN" {
			t.Fatalf("member %s %s = %d, body = %s; want 403 AGENT_FORBIDDEN", rt.method, rt.target, rec.Code, rec.Body.String())
		}
	}

	// Member cannot override adbPath on connection endpoints.
	rec := doRequestWithPrincipal(t, handler, member, http.MethodPost, "/actions/test-connection", `{"adbPath":"/usr/local/bin/adb"}`, nil)
	if rec.Code != http.StatusForbidden || envelopeErrorCode(t, rec) != "AGENT_FORBIDDEN" {
		t.Fatalf("member adbPath override = %d, body = %s", rec.Code, rec.Body.String())
	}

	// Admin can access admin routes.
	if rec := doRequestWithPrincipal(t, handler, admin, http.MethodGet, "/config-directory", "", nil); rec.Code != http.StatusOK {
		t.Fatalf("admin /config-directory = %d, body = %s", rec.Code, rec.Body.String())
	}
	if rec := doRequestWithPrincipal(t, handler, admin, http.MethodGet, "/logs/files", "", nil); rec.Code != http.StatusOK {
		t.Fatalf("admin /logs/files = %d, body = %s", rec.Code, rec.Body.String())
	}

	// Member retains access to read-only and user-scoped endpoints.
	if rec := doRequestWithPrincipal(t, handler, member, http.MethodGet, "/status?slim=true", "", nil); rec.Code != http.StatusOK {
		t.Fatalf("member /status?slim=true = %d, body = %s", rec.Code, rec.Body.String())
	}
	if rec := doRequestWithPrincipal(t, handler, member, http.MethodGet, "/manifest", "", nil); rec.Code != http.StatusOK {
		t.Fatalf("member /manifest = %d, body = %s", rec.Code, rec.Body.String())
	}
}

func TestADBPathAndServerPathHardening(t *testing.T) {
	_, handler := newTestHandler(t)

	badADBPaths := []string{
		"/bin/sh",
		"/usr/bin/curl",
		"/tmp/fake-adb",
		"/tmp/../bin/adb",
		"adb;id",
	}
	for _, p := range badADBPaths {
		rec := doJSONRequest(t, handler, http.MethodPost, "/actions/test-connection", `{"adbPath":"`+p+`"}`)
		if rec.Code != http.StatusBadRequest || envelopeErrorCode(t, rec) != "AGENT_VALIDATION_ADB_PATH_INVALID" {
			t.Fatalf("test-connection adbPath=%q -> %d, body=%s", p, rec.Code, rec.Body.String())
		}
		rec = doJSONRequest(t, handler, http.MethodPost, "/config/maa/default", `{"connection":{"adb_path":"`+p+`"}}`)
		if rec.Code != http.StatusBadRequest || envelopeErrorCode(t, rec) != "AGENT_VALIDATION_ADB_PATH_INVALID" {
			t.Fatalf("saveMaaProfile adb_path=%q -> %d, body=%s", p, rec.Code, rec.Body.String())
		}
	}

	// Valid ADB binary names pass validation.
	for _, good := range []string{"adb", "/opt/homebrew/bin/adb", "/Applications/BlueStacks.app/Contents/MacOS/HD-Adb", `C:\Nox\bin\nox_adb.exe`} {
		if err := validateADBPathValue(good); err != nil {
			t.Fatalf("validateADBPathValue(%q) unexpectedly failed: %v", good, err)
		}
	}

	// serverPath override is rejected on webrtc/start.
	rec := doJSONRequest(t, handler, http.MethodPost, "/webrtc/start", `{"serverPath":"/etc/passwd"}`)
	if rec.Code != http.StatusBadRequest || envelopeErrorCode(t, rec) != "AGENT_VALIDATION_SERVER_PATH_NOT_ALLOWED" {
		t.Fatalf("webrtc/start serverPath = %d, body = %s", rec.Code, rec.Body.String())
	}
}

func TestReadLogFileBlocksSymlinkEscape(t *testing.T) {
	root := t.TempDir()
	paths := config.Paths{DataDir: filepath.Join(root, "data"), CacheDir: filepath.Join(root, "cache")}
	_, handler := newActionApp(t, paths, "")

	logDir := paths.MaaLogDir()
	if err := os.MkdirAll(logDir, 0o700); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(root, "secret.log")
	writeTestFile(t, outside, "TOP_SECRET_LINE\n")
	linkPath := filepath.Join(logDir, "escape.log")
	if err := os.Symlink(outside, linkPath); err != nil {
		t.Fatal(err)
	}
	validLog := filepath.Join(logDir, "asst.log")
	writeTestFile(t, validLog, "line1\nline2\nline3\n")

	// Symlink escape must be rejected.
	escaped := doRequest(t, handler, http.MethodGet, "/logs/files/escape.log")
	if escaped.Code != http.StatusBadRequest || envelopeErrorCode(t, escaped) != "AGENT_LOG_PATH_INVALID" {
		t.Fatalf("symlink escape = %d, body = %s", escaped.Code, escaped.Body.String())
	}

	// Relative traversal must be rejected.
	trav := doRequest(t, handler, http.MethodGet, "/logs/files/..%2F..%2Fsecret.log")
	if trav.Code != http.StatusBadRequest || envelopeErrorCode(t, trav) != "AGENT_LOG_PATH_INVALID" {
		t.Fatalf("traversal = %d, body = %s", trav.Code, trav.Body.String())
	}

	// Regular log inside MaaLogDir works.
	ok := doRequest(t, handler, http.MethodGet, "/logs/files/asst.log?lines=2")
	if ok.Code != http.StatusOK {
		t.Fatalf("valid log = %d, body = %s", ok.Code, ok.Body.String())
	}
	data := envelopeData(t, ok)
	content, _ := data["content"].(string)
	if !strings.Contains(content, "line3") {
		t.Fatalf("unexpected log content: %q", content)
	}
}

func TestStatusSlimSkipsADBProbe(t *testing.T) {
	root := t.TempDir()
	marker := filepath.Join(root, "adb-invoked.txt")
	adbPath := filepath.Join(root, "adb")
	writeTestFile(t, adbPath, "#!/bin/sh\necho invoked >> \""+marker+"\"\necho \"List of devices attached\"\nexit 0\n")
	if err := os.Chmod(adbPath, 0o755); err != nil {
		t.Fatal(err)
	}
	paths := config.Paths{DataDir: filepath.Join(root, "data"), CacheDir: filepath.Join(root, "cache")}
	application, handler := newActionApp(t, paths, "")
	if err := application.Profiles.Save(appconfig.DefaultProfileName, map[string]any{
		"connection": map[string]any{"adb_path": adbPath, "address": "127.0.0.1:5555"},
	}); err != nil {
		t.Fatal(err)
	}

	slim := doRequest(t, handler, http.MethodGet, "/status?slim=true")
	if slim.Code != http.StatusOK {
		t.Fatalf("slim status = %d, body = %s", slim.Code, slim.Body.String())
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatalf("slim=true should not invoke adb, but marker exists")
	}

	full := doRequest(t, handler, http.MethodGet, "/status")
	if full.Code != http.StatusOK {
		t.Fatalf("full status = %d, body = %s", full.Code, full.Body.String())
	}
	if _, err := os.Stat(marker); err != nil {
		t.Fatalf("full status should invoke adb, stat err = %v", err)
	}
}

func TestAcceptedRunSetsLocationHeader(t *testing.T) {
	root := t.TempDir()
	paths := config.Paths{DataDir: filepath.Join(root, "data"), CacheDir: filepath.Join(root, "cache")}
	_, handler, _ := newActionAppWithWorker(t, paths)

	rec := doJSONRequest(t, handler, http.MethodPost, "/actions/start-game", `{"waitForCompletion":false}`)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	data := envelopeData(t, rec)
	pollURL, _ := data["pollUrl"].(string)
	if pollURL == "" || rec.Header().Get("Location") != pollURL {
		t.Fatalf("Location = %q, pollUrl = %q", rec.Header().Get("Location"), pollURL)
	}
	if rec.Header().Get("X-La-Pluma-Run-Id") != data["runId"] {
		t.Fatalf("X-La-Pluma-Run-Id = %q, runId = %v", rec.Header().Get("X-La-Pluma-Run-Id"), data["runId"])
	}
}

func TestRunCustomToolIdempotencyAndOperationID(t *testing.T) {
	root := t.TempDir()
	paths := config.Paths{DataDir: filepath.Join(root, "data"), CacheDir: filepath.Join(root, "cache")}
	_, handler, workerRec := newActionAppWithWorker(t, paths)

	headers := map[string]string{"Idempotency-Key": "custom-tool-idem-1"}
	first := doRequestWithPrincipal(t, handler, nil, http.MethodPost, "/actions/run-custom-tool", `{"toolId":"material-synthesis","waitForCompletion":true}`, headers)
	if first.Code != http.StatusOK {
		t.Fatalf("first = %d, body = %s", first.Code, first.Body.String())
	}
	if first.Header().Get("Idempotency-Replayed") != "false" {
		t.Fatalf("first Idempotency-Replayed = %q", first.Header().Get("Idempotency-Replayed"))
	}
	firstData := envelopeData(t, first)
	firstRun, _ := firstData["run"].(map[string]any)
	if firstRun["operationId"] != "run_custom_tool" {
		t.Fatalf("operationId = %v, want run_custom_tool", firstRun["operationId"])
	}

	second := doRequestWithPrincipal(t, handler, nil, http.MethodPost, "/actions/run-custom-tool", `{"toolId":"material-synthesis","waitForCompletion":true}`, headers)
	if second.Code != http.StatusOK {
		t.Fatalf("second = %d, body = %s", second.Code, second.Body.String())
	}
	if second.Header().Get("Idempotency-Replayed") != "true" {
		t.Fatalf("second Idempotency-Replayed = %q, want true", second.Header().Get("Idempotency-Replayed"))
	}
	secondData := envelopeData(t, second)
	if secondData["runId"] != firstData["runId"] {
		t.Fatalf("replayed runId = %v, want %v", secondData["runId"], firstData["runId"])
	}

	workerRec.mu.Lock()
	defer workerRec.mu.Unlock()
	if len(workerRec.batches) != 1 {
		t.Fatalf("expected 1 worker execution, got %d", len(workerRec.batches))
	}
}
