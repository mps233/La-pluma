package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestParseConfigPriority(t *testing.T) {
	env := map[string]string{
		"LA_PLUMA_URL":   "http://10.0.0.5:4000/",
		"LA_PLUMA_TOKEN": "env-token",
		"LA_PLUMA_PAT":   "pat-token",
	}
	getenv := func(k string) string { return env[k] }

	cfg, err := parseConfig(nil, getenv, io.Discard)
	if err != nil {
		t.Fatalf("parseConfig env: %v", err)
	}
	if cfg.URL != "http://10.0.0.5:4000/" || cfg.Token != "env-token" || cfg.Timeout != defaultTimeout {
		t.Fatalf("unexpected env cfg: %+v", cfg)
	}

	// Fallback to LA_PLUMA_PAT when LA_PLUMA_TOKEN is unset.
	delete(env, "LA_PLUMA_TOKEN")
	cfg, err = parseConfig(nil, getenv, io.Discard)
	if err != nil {
		t.Fatalf("parseConfig pat: %v", err)
	}
	if cfg.Token != "pat-token" {
		t.Fatalf("expected pat fallback, got %q", cfg.Token)
	}

	// CLI flags override env vars.
	cfg, err = parseConfig([]string{"--url", "http://127.0.0.1:9000/api/mcp", "--token", "cli-token", "--timeout", "15s"}, getenv, io.Discard)
	if err != nil {
		t.Fatalf("parseConfig flags: %v", err)
	}
	if cfg.URL != "http://127.0.0.1:9000/api/mcp" || cfg.Token != "cli-token" || cfg.Timeout != 15*time.Second {
		t.Fatalf("unexpected flag cfg: %+v", cfg)
	}
}

func TestNormalizeEndpointURL(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"", "http://127.0.0.1:3000/api/mcp"},
		{"http://127.0.0.1:3000", "http://127.0.0.1:3000/api/mcp"},
		{"http://127.0.0.1:3000/", "http://127.0.0.1:3000/api/mcp"},
		{"http://127.0.0.1:3000/la-pluma/", "http://127.0.0.1:3000/la-pluma/api/mcp"},
		{"http://127.0.0.1:3000/api/mcp", "http://127.0.0.1:3000/api/mcp"},
		{"http://127.0.0.1:3000/api/mcp/", "http://127.0.0.1:3000/api/mcp"},
	}
	for _, tc := range cases {
		if got := normalizeEndpointURL(tc.in); got != tc.want {
			t.Errorf("normalizeEndpointURL(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestBridgeInitializeToolsAuthAndNotification(t *testing.T) {
	var seenPaths []string
	var seenAuth []string
	var seenContentTypes []string
	var seenAccepts []string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenPaths = append(seenPaths, r.URL.Path)
		seenAuth = append(seenAuth, r.Header.Get("Authorization"))
		seenContentTypes = append(seenContentTypes, r.Header.Get("Content-Type"))
		seenAccepts = append(seenAccepts, r.Header.Get("Accept"))

		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Errorf("read body: %v", err)
			return
		}
		var req map[string]any
		if err := json.Unmarshal(body, &req); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		switch req["method"] {
		case "initialize":
			w.Header().Set("Content-Type", "application/json")
			// Multi-line pretty JSON should be compacted to a single line.
			_, _ = w.Write([]byte("{\n  \"jsonrpc\": \"2.0\",\n  \"id\": 1,\n  \"result\": {\"protocolVersion\": \"2025-03-26\"}\n}\n"))
		case "notifications/initialized":
			w.WriteHeader(http.StatusAccepted)
		case "tools/list":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":"req-2","result":{"tools":[{"name":"la_pluma_get_status"}]}}`))
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	defer srv.Close()

	input := strings.Join([]string{
		"",
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}`,
		"   ",
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":"req-2","method":"tools/list"}`,
	}, "\n")

	var stdout, stderr bytes.Buffer
	err := runBridge(context.Background(), strings.NewReader(input), &stdout, &stderr, bridgeConfig{
		URL:     srv.URL + "/",
		Token:   "lp_secret_token",
		Timeout: 5 * time.Second,
	})
	if err != nil {
		t.Fatalf("runBridge error: %v", err)
	}
	if stderr.Len() != 0 {
		t.Fatalf("unexpected stderr: %q", stderr.String())
	}

	if len(seenPaths) != 3 {
		t.Fatalf("expected 3 HTTP calls, got %d", len(seenPaths))
	}
	for i := range seenPaths {
		if seenPaths[i] != "/api/mcp" {
			t.Errorf("call %d path = %q, want /api/mcp", i, seenPaths[i])
		}
		if seenAuth[i] != "Bearer lp_secret_token" {
			t.Errorf("call %d auth = %q", i, seenAuth[i])
		}
		if seenContentTypes[i] != "application/json" {
			t.Errorf("call %d content-type = %q", i, seenContentTypes[i])
		}
		if seenAccepts[i] != "application/json" {
			t.Errorf("call %d accept = %q", i, seenAccepts[i])
		}
	}

	lines := strings.Split(strings.TrimSuffix(stdout.String(), "\n"), "\n")
	if len(lines) != 2 {
		t.Fatalf("expected 2 stdout lines (notification suppressed), got %d: %q", len(lines), stdout.String())
	}
	if lines[0] != `{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-03-26"}}` {
		t.Fatalf("unexpected line 0: %s", lines[0])
	}
	if lines[1] != `{"jsonrpc":"2.0","id":"req-2","result":{"tools":[{"name":"la_pluma_get_status"}]}}` {
		t.Fatalf("unexpected line 1: %s", lines[1])
	}
}

func TestBridgeHTTP401ProducesJSONRPCError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"success":false,"error":{"code":"AGENT_AUTH_REQUIRED","message":"请先登录 La Pluma"}}`))
	}))
	defer srv.Close()

	// Both a request with id and a notification without id.
	input := `{"jsonrpc":"2.0","id":42,"method":"tools/list"}` + "\n" +
		`{"jsonrpc":"2.0","method":"notifications/initialized"}` + "\n"

	var stdout, stderr bytes.Buffer
	err := runBridge(context.Background(), strings.NewReader(input), &stdout, &stderr, bridgeConfig{
		URL:     srv.URL,
		Timeout: 5 * time.Second,
	})
	if err != nil {
		t.Fatalf("runBridge error: %v", err)
	}
	if stderr.Len() == 0 {
		t.Fatal("expected diagnostic message on stderr")
	}

	lines := strings.Split(strings.TrimSuffix(stdout.String(), "\n"), "\n")
	if len(lines) != 1 {
		t.Fatalf("expected 1 stdout line (only for request with id), got %d: %q", len(lines), stdout.String())
	}

	var resp jsonRPCErrorResponse
	if err := json.Unmarshal([]byte(lines[0]), &resp); err != nil {
		t.Fatalf("invalid JSON-RPC error response: %v (%s)", err, lines[0])
	}
	if resp.JSONRPC != "2.0" || string(resp.ID) != "42" || resp.Error.Code != -32000 {
		t.Fatalf("unexpected error envelope: %+v", resp)
	}
	if !strings.Contains(resp.Error.Message, "401") || !strings.Contains(resp.Error.Message, "LA_PLUMA_TOKEN") {
		t.Fatalf("error message lacks actionable guidance: %q", resp.Error.Message)
	}
}

func TestBridgeConnectionFailureProducesJSONRPCError(t *testing.T) {
	// Start and immediately close a server to get a guaranteed refused port.
	srv := httptest.NewServer(http.NotFoundHandler())
	deadURL := srv.URL
	srv.Close()

	input := `{"jsonrpc":"2.0","id":"conn-1","method":"ping"}` + "\n"
	var stdout, stderr bytes.Buffer
	err := runBridge(context.Background(), strings.NewReader(input), &stdout, &stderr, bridgeConfig{
		URL:     deadURL,
		Timeout: 2 * time.Second,
	})
	if err != nil {
		t.Fatalf("runBridge error: %v", err)
	}
	if stderr.Len() == 0 {
		t.Fatal("expected error logged to stderr")
	}

	var resp jsonRPCErrorResponse
	if err := json.Unmarshal(bytes.TrimSpace(stdout.Bytes()), &resp); err != nil {
		t.Fatalf("invalid JSON-RPC error output: %v (%q)", err, stdout.String())
	}
	if resp.JSONRPC != "2.0" || string(resp.ID) != `"conn-1"` || resp.Error.Code != -32000 {
		t.Fatalf("unexpected error response: %+v", resp)
	}
	if !strings.Contains(resp.Error.Message, "LA_PLUMA_URL") {
		t.Fatalf("expected LA_PLUMA_URL guidance, got %q", resp.Error.Message)
	}
}

func TestBridgeLargePayloadOver128KiB(t *testing.T) {
	blob := strings.Repeat("A", 160*1024) // 160 KiB > 128 KiB and > 64 KiB bufio.Scanner limit
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Errorf("read request: %v", err)
			return
		}
		var req struct {
			ID     json.RawMessage `json:"id"`
			Params struct {
				Payload string `json:"payload"`
			} `json:"params"`
		}
		if err := json.Unmarshal(body, &req); err != nil {
			t.Errorf("unmarshal large request: %v", err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      req.ID,
			"result": map[string]any{
				"echoLen": len(req.Params.Payload),
				"echo":    req.Params.Payload,
			},
		})
	}))
	defer srv.Close()

	reqLine, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      99,
		"method":  "tools/call",
		"params": map[string]any{
			"payload": blob,
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	reqLine = append(reqLine, '\n')

	var stdout, stderr bytes.Buffer
	if err := runBridge(context.Background(), bytes.NewReader(reqLine), &stdout, &stderr, bridgeConfig{
		URL:     srv.URL,
		Timeout: 5 * time.Second,
	}); err != nil {
		t.Fatalf("runBridge large payload error: %v", err)
	}
	if stderr.Len() != 0 {
		t.Fatalf("unexpected stderr: %q", stderr.String())
	}

	var resp struct {
		JSONRPC string `json:"jsonrpc"`
		ID      int    `json:"id"`
		Result  struct {
			EchoLen int    `json:"echoLen"`
			Echo    string `json:"echo"`
		} `json:"result"`
	}
	if err := json.Unmarshal(bytes.TrimSpace(stdout.Bytes()), &resp); err != nil {
		t.Fatalf("unmarshal large response: %v", err)
	}
	if resp.ID != 99 || resp.Result.EchoLen != len(blob) || resp.Result.Echo != blob {
		t.Fatalf("large payload mismatch: id=%d len=%d want=%d", resp.ID, resp.Result.EchoLen, len(blob))
	}
}
