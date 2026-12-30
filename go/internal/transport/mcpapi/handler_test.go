package mcpapi

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/mps233/la-pluma/go/internal/app/auth"
	"github.com/mps233/la-pluma/go/internal/contract"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
)

func postRPC(t *testing.T, h http.Handler, body string, mutateReq func(*http.Request)) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/mcp", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if mutateReq != nil {
		mutateReq(req)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func decodeRPCBody(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("failed to decode JSON-RPC response (status=%d, body=%q): %v", rec.Code, rec.Body.String(), err)
	}
	return out
}

func TestHTTPMethodsAndHeaders(t *testing.T) {
	h := New(http.NewServeMux(), nil)

	t.Run("GET returns 405 with Allow header", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/mcp", nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("status = %d, want 405", rec.Code)
		}
		if got := rec.Header().Get("Allow"); got != "POST, DELETE" {
			t.Fatalf("Allow = %q, want %q", got, "POST, DELETE")
		}
		if got := rec.Header().Get("MCP-Protocol-Version"); got != defaultProtocolVersion {
			t.Fatalf("MCP-Protocol-Version = %q, want %q", got, defaultProtocolVersion)
		}
	})

	t.Run("DELETE returns 204 No Content", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodDelete, "/api/mcp", nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusNoContent {
			t.Fatalf("status = %d, want 204", rec.Code)
		}
		if rec.Body.Len() != 0 {
			t.Fatalf("expected empty body, got %q", rec.Body.String())
		}
		if got := rec.Header().Get("MCP-Protocol-Version"); got != defaultProtocolVersion {
			t.Fatalf("MCP-Protocol-Version = %q, want %q", got, defaultProtocolVersion)
		}
	})
}

func TestInitializeAndProtocolNegotiation(t *testing.T) {
	h := New(http.NewServeMux(), nil)

	cases := []struct {
		name      string
		requested string
		want      string
	}{
		{name: "default when omitted", requested: "", want: "2025-03-26"},
		{name: "exact 2025-03-26", requested: "2025-03-26", want: "2025-03-26"},
		{name: "supported 2025-06-18", requested: "2025-06-18", want: "2025-06-18"},
		{name: "supported 2024-11-05", requested: "2024-11-05", want: "2024-11-05"},
		{name: "unsupported falls back to default", requested: "2099-01-01", want: "2025-03-26"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			params := `{}`
			if tc.requested != "" {
				params = `{"protocolVersion":"` + tc.requested + `","clientInfo":{"name":"test","version":"1.0"}}`
			}
			rec := postRPC(t, h, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":`+params+`}`, nil)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
			}
			if ct := rec.Header().Get("Content-Type"); ct != "application/json; charset=utf-8" {
				t.Fatalf("Content-Type = %q, want application/json; charset=utf-8", ct)
			}
			if pv := rec.Header().Get("MCP-Protocol-Version"); pv != "2025-03-26" {
				t.Fatalf("MCP-Protocol-Version = %q, want 2025-03-26", pv)
			}

			resp := decodeRPCBody(t, rec)
			result, ok := resp["result"].(map[string]any)
			if !ok {
				t.Fatalf("missing result object: %#v", resp)
			}
			if got := result["protocolVersion"]; got != tc.want {
				t.Fatalf("protocolVersion = %v, want %v", got, tc.want)
			}
			serverInfo := result["serverInfo"].(map[string]any)
			if serverInfo["name"] != "la-pluma" || serverInfo["version"] != contract.APIVersion {
				t.Fatalf("unexpected serverInfo: %#v", serverInfo)
			}
			caps := result["capabilities"].(map[string]any)
			toolsCap := caps["tools"].(map[string]any)
			if toolsCap["listChanged"] != false {
				t.Fatalf("capabilities.tools.listChanged = %v, want false", toolsCap["listChanged"])
			}
			resCap := caps["resources"].(map[string]any)
			if resCap["subscribe"] != false || resCap["listChanged"] != false {
				t.Fatalf("unexpected resources capabilities: %#v", resCap)
			}
			instr, _ := result["instructions"].(string)
			if !strings.Contains(instr, "dryRun") || !strings.Contains(strings.ToLower(instr), "confirm") {
				t.Fatalf("instructions should mention dryRun and confirmation, got %q", instr)
			}
		})
	}
}

func TestNotificationsAndPing(t *testing.T) {
	h := New(http.NewServeMux(), nil)

	for _, method := range []string{"notifications/initialized", "notifications/cancelled"} {
		rec := postRPC(t, h, `{"jsonrpc":"2.0","method":"`+method+`"}`, nil)
		if rec.Code != http.StatusAccepted {
			t.Fatalf("%s status = %d, want 202", method, rec.Code)
		}
		if rec.Body.Len() != 0 {
			t.Fatalf("%s expected empty body, got %q", method, rec.Body.String())
		}
	}

	rec := postRPC(t, h, `{"jsonrpc":"2.0","id":"ping-42","method":"ping"}`, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("ping status = %d, want 200", rec.Code)
	}
	resp := decodeRPCBody(t, rec)
	if resp["id"] != "ping-42" {
		t.Fatalf("id = %v, want ping-42", resp["id"])
	}
	result, ok := resp["result"].(map[string]any)
	if !ok || len(result) != 0 {
		t.Fatalf("ping result = %#v, want empty object", resp["result"])
	}
}

func TestResourcesListAndRead(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /manifest", func(w http.ResponseWriter, r *http.Request) {
		httpx.Success(w, http.StatusOK, map[string]any{"name": "La Pluma Agent API"}, "", nil)
	})
	mux.HandleFunc("GET /status", func(w http.ResponseWriter, r *http.Request) {
		p, ok := auth.PrincipalFromContext(r.Context())
		httpx.Success(w, http.StatusOK, map[string]any{
			"slim":     r.URL.Query().Get("slim"),
			"hasAuth":  ok,
			"username": p.Username,
		}, "", nil)
	})
	mux.HandleFunc("GET /runs/current", func(w http.ResponseWriter, r *http.Request) {
		httpx.Success(w, http.StatusOK, map[string]any{"running": false}, "", nil)
	})

	h := New(mux, nil)

	rec := postRPC(t, h, `{"jsonrpc":"2.0","id":20,"method":"resources/list"}`, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	listResp := decodeRPCBody(t, rec)
	resources := listResp["result"].(map[string]any)["resources"].([]any)
	if len(resources) != 3 {
		t.Fatalf("resources count = %d, want 3", len(resources))
	}

	uris := []string{"lapluma://manifest", "lapluma://status", "lapluma://runs/current"}
	for i, uri := range uris {
		gotURI := resources[i].(map[string]any)["uri"].(string)
		if gotURI != uri {
			t.Fatalf("resource[%d].uri = %q, want %q", i, gotURI, uri)
		}

		readRec := postRPC(t, h, `{"jsonrpc":"2.0","id":21,"method":"resources/read","params":{"uri":"`+uri+`"}}`, func(r *http.Request) {
			*r = *r.WithContext(auth.WithPrincipal(r.Context(), auth.Principal{Username: "kaltsit", Role: auth.RoleMember}))
		})
		if readRec.Code != http.StatusOK {
			t.Fatalf("read %s status = %d, want 200", uri, readRec.Code)
		}
		readResp := decodeRPCBody(t, readRec)
		contents := readResp["result"].(map[string]any)["contents"].([]any)
		if len(contents) != 1 {
			t.Fatalf("read %s contents len = %d, want 1", uri, len(contents))
		}
		item := contents[0].(map[string]any)
		if item["uri"] != uri || item["mimeType"] != "application/json" {
			t.Fatalf("unexpected content metadata for %s: %#v", uri, item)
		}
		var bodyObj map[string]any
		if err := json.Unmarshal([]byte(item["text"].(string)), &bodyObj); err != nil {
			t.Fatalf("resource %s text is not valid JSON: %v", uri, err)
		}
		if uri == "lapluma://status" {
			data := bodyObj["data"].(map[string]any)
			if data["slim"] != "true" || data["username"] != "kaltsit" {
				t.Fatalf("unexpected status resource payload: %#v", data)
			}
		}
	}

	unknownRec := postRPC(t, h, `{"jsonrpc":"2.0","id":22,"method":"resources/read","params":{"uri":"lapluma://unknown"}}`, nil)
	unknownResp := decodeRPCBody(t, unknownRec)
	errObj := unknownResp["error"].(map[string]any)
	if errObj["code"].(float64) != errCodeInvalidParams {
		t.Fatalf("unknown URI error code = %v, want -32602", errObj["code"])
	}
}

func TestJSONRPCErrorsAndOversizedBody(t *testing.T) {
	h := New(http.NewServeMux(), nil)

	t.Run("malformed JSON returns -32700", func(t *testing.T) {
		for _, body := range []string{"", "{not-json", `{"jsonrpc":"2.0","id":1,"method":"ping"} trailing`} {
			rec := postRPC(t, h, body, nil)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("body=%q status = %d, want 400", body, rec.Code)
			}
			resp := decodeRPCBody(t, rec)
			errObj := resp["error"].(map[string]any)
			if errObj["code"].(float64) != errCodeParseError {
				t.Fatalf("body=%q code = %v, want -32700", body, errObj["code"])
			}
		}
	})

	t.Run("batch arrays and invalid request objects return -32600", func(t *testing.T) {
		invalidBodies := []string{
			`[{"jsonrpc":"2.0","id":1,"method":"ping"}]`,
			`{}`,
			`123`,
			`{"jsonrpc":"1.0","id":1,"method":"ping"}`,
			`{"jsonrpc":"2.0","id":1}`,
			`{"jsonrpc":"2.0","id":null,"method":"ping"}`,
			`{"jsonrpc":"2.0","id":true,"method":"ping"}`,
		}
		for _, body := range invalidBodies {
			rec := postRPC(t, h, body, nil)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("body=%s status = %d, want 400", body, rec.Code)
			}
			resp := decodeRPCBody(t, rec)
			errObj := resp["error"].(map[string]any)
			if errObj["code"].(float64) != errCodeInvalidRequest {
				t.Fatalf("body=%s code = %v, want -32600", body, errObj["code"])
			}
		}
	})

	t.Run("unknown method returns -32601", func(t *testing.T) {
		rec := postRPC(t, h, `{"jsonrpc":"2.0","id":99,"method":"tools/unknown"}`, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		resp := decodeRPCBody(t, rec)
		if resp["id"].(float64) != 99 {
			t.Fatalf("id = %v, want 99", resp["id"])
		}
		errObj := resp["error"].(map[string]any)
		if errObj["code"].(float64) != errCodeMethodNotFound {
			t.Fatalf("code = %v, want -32601", errObj["code"])
		}
	})

	t.Run("oversized body > 4 MiB rejected with 413", func(t *testing.T) {
		big := bytes.Repeat([]byte("a"), maxRequestBodyBytes+1024)
		payload := append([]byte(`{"jsonrpc":"2.0","id":1,"method":"ping","params":{"pad":"`), big...)
		payload = append(payload, []byte(`"}}`)...)

		req := httptest.NewRequest(http.MethodPost, "/api/mcp", bytes.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("status = %d, want 413 (body=%s)", rec.Code, rec.Body.String())
		}
		resp := decodeRPCBody(t, rec)
		errObj := resp["error"].(map[string]any)
		if errObj["code"].(float64) != errCodeInvalidRequest {
			t.Fatalf("code = %v, want -32600", errObj["code"])
		}
	})
}

func TestConcurrentSafety(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /status", func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		httpx.Success(w, http.StatusOK, map[string]any{"ok": true}, "", nil)
	})
	h := New(mux, nil)

	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for _, body := range []string{
				`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`,
				`{"jsonrpc":"2.0","id":2,"method":"resources/list"}`,
				`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"la_pluma_get_status","arguments":{"slim":true}}}`,
				`{"jsonrpc":"2.0","id":4,"method":"resources/read","params":{"uri":"lapluma://status"}}`,
			} {
				rec := postRPC(t, h, body, nil)
				if rec.Code != http.StatusOK {
					t.Errorf("concurrent request failed: status=%d body=%s", rec.Code, rec.Body.String())
				}
			}
		}()
	}
	wg.Wait()
}
