package mcpapi

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/mps233/la-pluma/go/internal/app/auth"
	"github.com/mps233/la-pluma/go/internal/contract"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
)

func TestToolsListContractAlignment(t *testing.T) {
	h := New(http.NewServeMux(), nil)

	rec := postRPC(t, h, `{"jsonrpc":"2.0","id":2,"method":"tools/list"}`, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	resp := decodeRPCBody(t, rec)
	result := resp["result"].(map[string]any)
	rawTools := result["tools"].([]any)

	expectedAdvertised := 0
	for _, op := range contract.Operations() {
		if op.Advertised {
			expectedAdvertised++
		}
	}
	if len(rawTools) != expectedAdvertised || len(rawTools) != 40 {
		t.Fatalf("tools count = %d, want %d (contract advertised=%d)", len(rawTools), 40, expectedAdvertised)
	}

	byName := make(map[string]map[string]any, len(rawTools))
	for _, item := range rawTools {
		tool := item.(map[string]any)
		byName[tool["name"].(string)] = tool
	}

	for _, hidden := range []string{"la_pluma_get_manifest", "la_pluma_get_openapi", "la_pluma_update_core", "la_pluma_hot_update_resources"} {
		if _, exists := byName[hidden]; exists {
			t.Fatalf("hidden operation %s should not be exposed", hidden)
		}
	}

	masteryOp := byName["la_pluma_get_mastery_operator"]
	if masteryOp == nil {
		t.Fatalf("missing la_pluma_get_mastery_operator")
	}
	masterySchema := masteryOp["inputSchema"].(map[string]any)
	masteryProps := masterySchema["properties"].(map[string]any)
	for _, key := range []string{"operatorId", "declaredLevel", "clientType"} {
		if _, ok := masteryProps[key]; !ok {
			t.Fatalf("la_pluma_get_mastery_operator missing property %q", key)
		}
	}
	masteryReq := masterySchema["required"].([]any)
	if len(masteryReq) != 1 || masteryReq[0] != "operatorId" {
		t.Fatalf("la_pluma_get_mastery_operator required = %#v, want [operatorId]", masteryReq)
	}

	updateTarget := byName["la_pluma_update_mastery_target"]
	updateProps := updateTarget["inputSchema"].(map[string]any)["properties"].(map[string]any)
	for _, key := range []string{"id", "targetLevel", "enabled"} {
		if _, ok := updateProps[key]; !ok {
			t.Fatalf("la_pluma_update_mastery_target missing property %q", key)
		}
	}

	fight := byName["la_pluma_fight"]
	fightProps := fight["inputSchema"].(map[string]any)["properties"].(map[string]any)
	idemProp, ok := fightProps["idempotencyKey"].(map[string]any)
	if !ok || idemProp["type"] != "string" || idemProp["maxLength"].(float64) != 128 {
		t.Fatalf("unexpected idempotencyKey schema on la_pluma_fight: %#v", idemProp)
	}
	fightDesc := fight["description"].(string)
	if !strings.Contains(fightDesc, "dryRun") || !strings.Contains(strings.ToLower(fightDesc), "confirm") {
		t.Fatalf("fight description missing safety/dryRun hint: %q", fightDesc)
	}
	fightAnn := fight["annotations"].(map[string]any)
	if fightAnn["readOnlyHint"] != false || fightAnn["destructiveHint"] != true || fightAnn["idempotentHint"] != false || fightAnn["openWorldHint"] != false {
		t.Fatalf("unexpected fight annotations: %#v", fightAnn)
	}

	curRun := byName["la_pluma_get_current_run"]
	curRunProps := curRun["inputSchema"].(map[string]any)["properties"].(map[string]any)
	if _, exists := curRunProps["idempotencyKey"]; exists {
		t.Fatalf("la_pluma_get_current_run should not have idempotencyKey")
	}
	curAnn := curRun["annotations"].(map[string]any)
	if curAnn["readOnlyHint"] != true || curAnn["destructiveHint"] != false || curAnn["idempotentHint"] != true || curAnn["openWorldHint"] != false {
		t.Fatalf("unexpected get_current_run annotations: %#v", curAnn)
	}

	stopTask := byName["la_pluma_stop_task"]
	stopAnn := stopTask["annotations"].(map[string]any)
	if stopAnn["readOnlyHint"] != false || stopAnn["destructiveHint"] != true || stopAnn["idempotentHint"] != true || stopAnn["openWorldHint"] != false {
		t.Fatalf("unexpected stop_task annotations: %#v", stopAnn)
	}
}

func TestToolsCallRoutingAndContextPropagation(t *testing.T) {
	mux := http.NewServeMux()

	var seenPrincipal auth.Principal
	var hasPrincipal bool

	mux.HandleFunc("GET /status", func(w http.ResponseWriter, r *http.Request) {
		seenPrincipal, hasPrincipal = auth.PrincipalFromContext(r.Context())
		httpx.Success(w, http.StatusOK, map[string]any{
			"slim":      r.URL.Query().Get("slim"),
			"profileId": r.URL.Query().Get("profileId"),
		}, "", nil)
	})

	mux.HandleFunc("GET /operator-mastery/operators/{operatorId}", func(w http.ResponseWriter, r *http.Request) {
		httpx.Success(w, http.StatusOK, map[string]any{
			"operatorId":    r.PathValue("operatorId"),
			"declaredLevel": r.URL.Query().Get("declaredLevel"),
			"clientType":    r.URL.Query().Get("clientType"),
		}, "", nil)
	})

	mux.HandleFunc("POST /actions/fight", func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("failed to decode fight body: %v", err)
		}
		if _, leaked := body["idempotencyKey"]; leaked {
			t.Errorf("idempotencyKey should not be forwarded in JSON body")
		}
		w.Header().Set("X-La-Pluma-Run-Id", "run-123")
		w.Header().Set("Location", "/api/agent/runs/run-123")
		w.Header().Set("Idempotency-Replayed", "true")
		httpx.Success(w, http.StatusAccepted, map[string]any{
			"receivedBody": body,
			"idemHeader":   r.Header.Get("Idempotency-Key"),
		}, "任务已接受", nil)
	})

	mux.HandleFunc("POST /screen/screenshot", func(w http.ResponseWriter, r *http.Request) {
		httpx.Success(w, http.StatusOK, map[string]any{
			"image":      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
			"mediaType":  "image/png",
			"width":      1280,
			"height":     720,
			"capturedAt": "2026-12-30T15:00:00Z",
		}, "", nil)
	})

	mux.HandleFunc("POST /actions/stop", func(w http.ResponseWriter, r *http.Request) {
		httpx.Failure(w, http.StatusConflict, &httpx.APIError{
			Code:      "AGENT_RUN_MISMATCH",
			Message:   "当前运行中的任务不匹配指定的 runId",
			Retryable: false,
			Details:   map[string]any{"expected": "abc"},
		})
	})

	h := New(mux, nil)

	t.Run("GET query params and auth.Principal propagation", func(t *testing.T) {
		wantPrincipal := auth.Principal{
			UserID:     "u-admin",
			Username:   "doctor",
			Role:       auth.RoleAdmin,
			AuthMethod: "pat",
		}
		rec := postRPC(t, h, `{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"la_pluma_get_status","arguments":{"slim":true,"profileId":"work"}}}`, func(r *http.Request) {
			*r = *r.WithContext(auth.WithPrincipal(r.Context(), wantPrincipal))
		})
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if !hasPrincipal || seenPrincipal != wantPrincipal {
			t.Fatalf("principal not propagated: got (%v, %+v), want %+v", hasPrincipal, seenPrincipal, wantPrincipal)
		}
		resp := decodeRPCBody(t, rec)
		result := resp["result"].(map[string]any)
		if result["isError"] == true {
			t.Fatalf("unexpected error result: %#v", result)
		}
		sc := result["structuredContent"].(map[string]any)
		data := sc["data"].(map[string]any)
		if data["slim"] != "true" || data["profileId"] != "work" {
			t.Fatalf("unexpected query params forwarded: %#v", data)
		}
	})

	t.Run("path param substitution and URL escaping with query params", func(t *testing.T) {
		rec := postRPC(t, h, `{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"la_pluma_get_mastery_operator","arguments":{"operatorId":"char_002#amiya","declaredLevel":2,"clientType":"Official"}}}`, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		resp := decodeRPCBody(t, rec)
		result := resp["result"].(map[string]any)
		data := result["structuredContent"].(map[string]any)["data"].(map[string]any)
		if data["operatorId"] != "char_002#amiya" || data["declaredLevel"] != "2" || data["clientType"] != "Official" {
			t.Fatalf("unexpected forwarded values: %#v", data)
		}
	})

	t.Run("missing or invalid path param returns -32602", func(t *testing.T) {
		for _, args := range []string{`{}`, `{"operatorId":""}`, `{"operatorId":"../secret"}`} {
			rec := postRPC(t, h, `{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"la_pluma_get_mastery_operator","arguments":`+args+`}}`, nil)
			resp := decodeRPCBody(t, rec)
			errObj, ok := resp["error"].(map[string]any)
			if !ok || errObj["code"].(float64) != errCodeInvalidParams {
				t.Fatalf("args=%s expected -32602, got %#v", args, resp)
			}
		}
	})

	t.Run("POST JSON body, Idempotency-Key forwarding, and header metadata", func(t *testing.T) {
		rec := postRPC(t, h, `{"jsonrpc":"2.0","id":13,"method":"tools/call","params":{"name":"la_pluma_fight","arguments":{"stages":["1-7"],"dryRun":true,"idempotencyKey":"idem-key-01"}}}`, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		resp := decodeRPCBody(t, rec)
		result := resp["result"].(map[string]any)
		sc := result["structuredContent"].(map[string]any)
		data := sc["data"].(map[string]any)
		if data["idemHeader"] != "idem-key-01" {
			t.Fatalf("Idempotency-Key header = %v, want idem-key-01", data["idemHeader"])
		}
		meta := sc["meta"].(map[string]any)
		if meta["runId"] != "run-123" || meta["location"] != "/api/agent/runs/run-123" || meta["idempotencyReplayed"] != true {
			t.Fatalf("unexpected header metadata: %#v", meta)
		}
		content := result["content"].([]any)
		text := content[0].(map[string]any)["text"].(string)
		if !strings.Contains(text, "run-123") || !strings.Contains(text, "/api/agent/runs/run-123") || !strings.Contains(text, "idempotencyReplayed") {
			t.Fatalf("text content missing header metadata: %s", text)
		}
	})

	t.Run("get_screenshot returns image block, concise text summary, and tidy structuredContent", func(t *testing.T) {
		const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
		rec := postRPC(t, h, `{"jsonrpc":"2.0","id":14,"method":"tools/call","params":{"name":"la_pluma_get_screenshot","arguments":{}}}`, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		resp := decodeRPCBody(t, rec)
		result := resp["result"].(map[string]any)
		content := result["content"].([]any)
		if len(content) != 2 {
			t.Fatalf("content len = %d, want 2", len(content))
		}
		imgBlock := content[0].(map[string]any)
		if imgBlock["type"] != "image" || imgBlock["mimeType"] != "image/png" || imgBlock["data"] != b64 {
			t.Fatalf("unexpected image block: %#v", imgBlock)
		}
		textBlock := content[1].(map[string]any)
		if textBlock["type"] != "text" || strings.Contains(textBlock["text"].(string), b64) {
			t.Fatalf("text block should summarize without repeating base64: %#v", textBlock)
		}
		if !strings.Contains(textBlock["text"].(string), "1280x720") {
			t.Fatalf("text block missing dimensions: %q", textBlock["text"])
		}
		scData := result["structuredContent"].(map[string]any)["data"].(map[string]any)
		if _, hasRaw := scData["image"]; hasRaw {
			t.Fatalf("structuredContent.data should omit raw base64 image")
		}
		if scData["width"].(float64) != 1280 || scData["height"].(float64) != 720 {
			t.Fatalf("unexpected screenshot structuredContent metadata: %#v", scData)
		}
	})

	t.Run("error response returns isError true with readable summary and structuredContent", func(t *testing.T) {
		rec := postRPC(t, h, `{"jsonrpc":"2.0","id":15,"method":"tools/call","params":{"name":"la_pluma_stop_task","arguments":{"runId":"abc"}}}`, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		resp := decodeRPCBody(t, rec)
		result := resp["result"].(map[string]any)
		if result["isError"] != true {
			t.Fatalf("expected isError=true, got %#v", result)
		}
		text := result["content"].([]any)[0].(map[string]any)["text"].(string)
		if !strings.Contains(text, "409") || !strings.Contains(text, "AGENT_RUN_MISMATCH") || !strings.Contains(text, "runId") {
			t.Fatalf("error text missing expected fields: %q", text)
		}
		sc := result["structuredContent"].(map[string]any)
		if sc["success"] != false {
			t.Fatalf("structuredContent.success = %v, want false", sc["success"])
		}
	})

	t.Run("unknown tool returns -32602", func(t *testing.T) {
		rec := postRPC(t, h, `{"jsonrpc":"2.0","id":16,"method":"tools/call","params":{"name":"la_pluma_nonexistent"}}`, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		resp := decodeRPCBody(t, rec)
		errObj := resp["error"].(map[string]any)
		if errObj["code"].(float64) != errCodeInvalidParams {
			t.Fatalf("error code = %v, want -32602", errObj["code"])
		}
	})
}
