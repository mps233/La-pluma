package contract

import (
	"bytes"
	"encoding/json"
	"reflect"
	"sort"
	"strings"
	"testing"
)

var expectedAdvertisedIDs = []string{
	"get_status", "test_connection", "test_ocr_compatibility", "discover_devices",
	"activity_run_preflight", "activity_copilot_candidates", "run_current_activity_copilots",
	"start_game", "fight", "run_task", "stop_task",
	"get_current_run", "get_run", "stop_run",
	"get_screenshot", "run_daily_flow",
	"recent_logs", "maa_callback_summary",
	"webrtc_status", "webrtc_devices", "webrtc_snapshot", "webrtc_start", "webrtc_stop", "preview_orientation",
	"get_current_activity", "list_custom_tools", "run_custom_tool",
	"get_mastery_preflight", "list_mastery_candidates", "get_mastery_operator", "get_mastery_status",
	"add_mastery_targets", "update_mastery_target", "remove_mastery_target", "reorder_mastery_targets",
	"update_mastery_settings", "start_mastery_campaign", "pause_mastery_campaign",
	"resume_mastery_campaign", "stop_mastery_campaign", "retry_mastery_target",
}

var expectedNonAdvertisedIDs = []string{
	"get_manifest", "get_openapi",
	"update_core", "hot_update_resources", "depot_recognition", "operbox_recognition",
}

var expectedRunActionIDs = []string{
	"run_current_activity_copilots", "start_game", "fight",
	"run_task", "run_daily_flow", "run_custom_tool",
}

func jsonRoundTrip(t *testing.T, v any) map[string]any {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	return out
}

func mapAt(t *testing.T, root map[string]any, keys ...string) map[string]any {
	t.Helper()
	cur := root
	for i, k := range keys {
		next, ok := cur[k].(map[string]any)
		if !ok {
			t.Fatalf("path %s: expected map, got %T (%v)", strings.Join(keys[:i+1], "."), cur[k], cur[k])
		}
		cur = next
	}
	return cur
}

func sliceAt(t *testing.T, m map[string]any, key string) []any {
	t.Helper()
	s, ok := m[key].([]any)
	if !ok {
		t.Fatalf("%s: expected []any, got %T", key, m[key])
	}
	return s
}

func stringsAt(t *testing.T, m map[string]any, key string) []string {
	t.Helper()
	raw := sliceAt(t, m, key)
	out := make([]string, len(raw))
	for i, item := range raw {
		s, ok := item.(string)
		if !ok {
			t.Fatalf("%s[%d]: expected string, got %T", key, i, item)
		}
		out[i] = s
	}
	return out
}

func operationByID(t *testing.T, id string) Operation {
	t.Helper()
	for _, item := range Operations() {
		if item.ID == id {
			return item
		}
	}
	t.Fatalf("missing operation %s", id)
	return Operation{}
}

func manifestActionByID(t *testing.T, manifest map[string]any, id string) map[string]any {
	t.Helper()
	for _, raw := range sliceAt(t, manifest, "actions") {
		action, _ := raw.(map[string]any)
		if action["id"] == id {
			return action
		}
	}
	t.Fatalf("missing manifest action %s", id)
	return nil
}

func openAPIOp(t *testing.T, spec map[string]any, path, method string) map[string]any {
	t.Helper()
	return mapAt(t, spec, "paths", path, strings.ToLower(method))
}

func TestRegistryCountsAndUniqueness(t *testing.T) {
	ops := Operations()
	if len(ops) != 47 {
		t.Fatalf("operation count = %d, want 47", len(ops))
	}

	ids, pairs := map[string]bool{}, map[string]bool{}
	advertised := 0
	var hidden []string
	for _, item := range ops {
		if ids[item.ID] {
			t.Fatalf("duplicate operation id %s", item.ID)
		}
		ids[item.ID] = true

		pair := item.Method + " " + item.Path
		if pairs[pair] {
			t.Fatalf("duplicate method/path pair %s", pair)
		}
		pairs[pair] = true

		if item.Advertised {
			advertised++
		} else {
			hidden = append(hidden, item.ID)
		}
	}

	if advertised != 41 {
		t.Fatalf("advertised count = %d, want 41", advertised)
	}
	if !reflect.DeepEqual(hidden, expectedNonAdvertisedIDs) {
		t.Fatalf("hidden ids = %v, want %v", hidden, expectedNonAdvertisedIDs)
	}
	for _, id := range append(append([]string{}, expectedAdvertisedIDs...), expectedNonAdvertisedIDs...) {
		if !ids[id] {
			t.Fatalf("missing operation %s", id)
		}
	}
}

func TestManifestAdvertisesExpectedActions(t *testing.T) {
	manifest := jsonRoundTrip(t, Manifest())
	if manifest["version"] != APIVersion || manifest["id"] != "la-pluma-agent-api" {
		t.Fatalf("manifest header = version:%v id:%v", manifest["version"], manifest["id"])
	}
	if len(mapAt(t, manifest, "defaults")) != 0 {
		t.Fatalf("manifest.defaults = %v, want empty", manifest["defaults"])
	}
	links := mapAt(t, manifest, "links")
	if links["openapi"] != "/api/agent/openapi.json" || links["run"] != "/api/agent/runs/{runId}" {
		t.Fatalf("manifest.links = %v", links)
	}

	actions := sliceAt(t, manifest, "actions")
	gotIDs := make([]string, len(actions))
	for i, raw := range actions {
		gotIDs[i] = raw.(map[string]any)["id"].(string)
	}
	if !reflect.DeepEqual(gotIDs, expectedAdvertisedIDs) {
		t.Fatalf("manifest action ids = %v, want %v", gotIDs, expectedAdvertisedIDs)
	}
}

func TestManifestActionSchemas(t *testing.T) {
	manifest := jsonRoundTrip(t, Manifest())

	// Connection and profile fields.
	testConnProps := mapAt(t, manifestActionByID(t, manifest, "test_connection"), "body_schema", "properties")
	profileID := mapAt(t, testConnProps, "profileId")
	if profileID["maxLength"] != float64(64) || profileID["pattern"] != "^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$" {
		t.Fatalf("profileId = %v", profileID)
	}
	for _, check := range []struct {
		id, section string
		fields      []string
	}{
		{"discover_devices", "query_schema", []string{"profileId", "adbPath"}},
		{"get_screenshot", "body_schema", []string{"profileId", "adbPath", "address"}},
		{"webrtc_start", "body_schema", []string{"profileId"}},
		{"preview_orientation", "body_schema", []string{"profileId"}},
	} {
		props := mapAt(t, manifestActionByID(t, manifest, check.id), check.section, "properties")
		for _, field := range check.fields {
			if _, ok := props[field]; !ok {
				t.Fatalf("%s.%s missing %s", check.id, check.section, field)
			}
		}
	}

	// Recent logs query bounds.
	lines := mapAt(t, manifestActionByID(t, manifest, "recent_logs"), "query_schema", "properties", "lines")
	if lines["type"] != "integer" || lines["default"] != float64(80) || lines["minimum"] != float64(1) || lines["maximum"] != float64(500) {
		t.Fatalf("recent_logs lines = %v", lines)
	}

	// run_task command enum & taskConfig.
	runTaskProps := mapAt(t, manifestActionByID(t, manifest, "run_task"), "body_schema", "properties")
	cmdEnum := stringsAt(t, mapAt(t, runTaskProps, "command"), "enum")
	if !reflect.DeepEqual(cmdEnum, AgentTaskCommands()) {
		t.Fatalf("command enum = %v, want %v", cmdEnum, AgentTaskCommands())
	}
	taskCfgObj := sliceAt(t, mapAt(t, runTaskProps, "taskConfig"), "oneOf")[0].(map[string]any)
	if !reflect.DeepEqual(stringsAt(t, taskCfgObj, "required"), []string{"name", "type"}) {
		t.Fatalf("taskConfig required = %v", taskCfgObj["required"])
	}
	for _, f := range []struct{ name, typ string }{{"taskName", "string"}, {"taskType", "string"}, {"userResource", "boolean"}} {
		if mapAt(t, runTaskProps, f.name)["type"] != f.typ {
			t.Fatalf("run_task.%s.type = %v", f.name, mapAt(t, runTaskProps, f.name)["type"])
		}
	}

	// Retained run lookup & guarded stop_task.
	getRun := manifestActionByID(t, manifest, "get_run")
	if !reflect.DeepEqual(stringsAt(t, mapAt(t, getRun, "path_schema"), "required"), []string{"runId"}) {
		t.Fatalf("get_run path required = %v", getRun["path_schema"])
	}
	if mapAt(t, getRun, "path_schema", "properties", "runId")["format"] != "uuid" {
		t.Fatalf("get_run runId format drifted")
	}
	if mapAt(t, manifestActionByID(t, manifest, "stop_task"), "body_schema", "properties", "runId")["format"] != "uuid" {
		t.Fatalf("stop_task runId format drifted")
	}
}

func TestMasteryOperationsContract(t *testing.T) {
	expected := []struct{ id, method, path string }{
		{"get_mastery_preflight", "GET", "/api/agent/operator-mastery/preflight"},
		{"list_mastery_candidates", "GET", "/api/agent/operator-mastery/catalog"},
		{"get_mastery_operator", "GET", "/api/agent/operator-mastery/operators/{operatorId}"},
		{"get_mastery_status", "GET", "/api/agent/operator-mastery/status"},
		{"add_mastery_targets", "POST", "/api/agent/operator-mastery/items"},
		{"update_mastery_target", "PATCH", "/api/agent/operator-mastery/items/{id}"},
		{"remove_mastery_target", "DELETE", "/api/agent/operator-mastery/items/{id}"},
		{"reorder_mastery_targets", "PUT", "/api/agent/operator-mastery/items/order"},
		{"update_mastery_settings", "PUT", "/api/agent/operator-mastery/settings"},
		{"start_mastery_campaign", "POST", "/api/agent/operator-mastery/start"},
		{"pause_mastery_campaign", "POST", "/api/agent/operator-mastery/pause"},
		{"resume_mastery_campaign", "POST", "/api/agent/operator-mastery/resume"},
		{"stop_mastery_campaign", "POST", "/api/agent/operator-mastery/stop"},
		{"retry_mastery_target", "POST", "/api/agent/operator-mastery/items/{id}/retry"},
	}

	manifest := jsonRoundTrip(t, Manifest())
	spec := jsonRoundTrip(t, OpenAPI())
	for _, want := range expected {
		item := operationByID(t, want.id)
		if item.Method != want.method || item.Path != want.path || !item.Advertised || !reflect.DeepEqual(item.Tags, []string{"Training"}) {
			t.Fatalf("%s metadata mismatch: %+v", want.id, item)
		}
		action := manifestActionByID(t, manifest, want.id)
		if action["method"] != want.method || action["path"] != want.path {
			t.Fatalf("%s manifest method/path drifted", want.id)
		}
		openAPIOp(t, spec, want.path, want.method)
	}

	catalogProps := mapAt(t, manifestActionByID(t, manifest, "list_mastery_candidates"), "query_schema", "properties")
	if !reflect.DeepEqual(stringsAt(t, mapAt(t, catalogProps, "status"), "enum"), []string{"eligible", "owned", "all"}) {
		t.Fatalf("catalog status enum drifted")
	}
	limit := mapAt(t, catalogProps, "limit")
	if limit["minimum"] != float64(1) || limit["maximum"] != float64(1000) || limit["default"] != float64(500) {
		t.Fatalf("catalog limit = %v", limit)
	}

	interval := mapAt(t, manifestActionByID(t, manifest, "update_mastery_settings"), "body_schema", "properties", "probeIntervalMinutes")
	if !reflect.DeepEqual(interval["enum"], []any{float64(60), float64(120), float64(360)}) {
		t.Fatalf("probeIntervalMinutes.enum = %v", interval["enum"])
	}

	start := operationByID(t, "start_mastery_campaign")
	if start.Safety.Level != "consequential" || start.Execution.PollAction != "get_mastery_status" || start.Execution.StopAction != "stop_mastery_campaign" {
		t.Fatalf("start_mastery_campaign = %+v", start)
	}
	stop := operationByID(t, "stop_mastery_campaign")
	if stop.Execution.StopAction != "" || !reflect.DeepEqual(stop.Safety.SideEffects, []string{"stop_mastery_campaign"}) {
		t.Fatalf("stop_mastery_campaign = %+v", stop)
	}
}

func TestIdempotencyMetadataForRunActions(t *testing.T) {
	manifest := jsonRoundTrip(t, Manifest())
	var gotIDs []string
	for _, raw := range sliceAt(t, manifest, "actions") {
		action := raw.(map[string]any)
		if mapAt(t, action, "execution")["producesRun"] == true {
			gotIDs = append(gotIDs, action["id"].(string))
		}
	}
	if !reflect.DeepEqual(gotIDs, expectedRunActionIDs) {
		t.Fatalf("producesRun actions = %v, want %v", gotIDs, expectedRunActionIDs)
	}

	for _, id := range expectedRunActionIDs {
		action := manifestActionByID(t, manifest, id)
		exec := mapAt(t, action, "execution")
		if exec["runLookupAction"] != "get_run" {
			t.Fatalf("%s runLookupAction = %v", id, exec["runLookupAction"])
		}
		idem := mapAt(t, exec, "idempotency")
		if idem["supported"] != true || idem["required"] != false || idem["header"] != "Idempotency-Key" ||
			idem["scope"] != "local-instance" || idem["namespace"] != "operationId" ||
			idem["survivesRestart"] != true || idem["restartBehavior"] != "active-runs-become-interrupted" ||
			idem["retentionSeconds"] != float64(86400) || idem["retentionMode"] != "up-to" ||
			idem["maxTerminalRuns"] != float64(500) {
			t.Fatalf("%s idempotency = %v", id, idem)
		}
		if mapAt(t, action, "header_schema", "properties", "Idempotency-Key")["maxLength"] != float64(128) {
			t.Fatalf("%s header_schema drifted", id)
		}
	}

	for _, id := range []string{"fight", "run_daily_flow"} {
		applies := mapAt(t, manifestActionByID(t, manifest, id), "execution", "idempotency", "appliesWhen")
		if !reflect.DeepEqual(applies, map[string]any{"dryRun": false}) {
			t.Fatalf("%s appliesWhen = %v", id, applies)
		}
	}
}

func TestOpenAPIStructureAndConsistency(t *testing.T) {
	spec := jsonRoundTrip(t, OpenAPI())
	if spec["openapi"] != "3.1.0" || mapAt(t, spec, "info")["version"] != APIVersion {
		t.Fatalf("openapi header drifted")
	}

	ops := Operations()
	manifestByID := map[string]map[string]any{}
	for _, raw := range sliceAt(t, jsonRoundTrip(t, Manifest()), "actions") {
		a := raw.(map[string]any)
		manifestByID[a["id"].(string)] = a
	}
	uniquePaths := map[string]bool{}
	for _, item := range ops {
		uniquePaths[item.Path] = true
		gen := openAPIOp(t, spec, item.Path, item.Method)
		if gen["operationId"] != item.ID || !reflect.DeepEqual(stringsAt(t, gen, "tags"), item.Tags) {
			t.Fatalf("%s openapi metadata drifted", item.ID)
		}
		if action, ok := manifestByID[item.ID]; ok {
			if !reflect.DeepEqual(gen["x-la-pluma-safety"], action["safety"]) || !reflect.DeepEqual(gen["x-la-pluma-execution"], action["execution"]) {
				t.Fatalf("%s safety/execution drifted between manifest and OpenAPI", item.ID)
			}
		}
		if item.Method == "GET" {
			if _, ok := gen["requestBody"]; ok {
				t.Fatalf("%s unexpectedly has requestBody", item.ID)
			}
		}
		responses := mapAt(t, gen, "responses")
		for _, code := range []string{"200", "400", "401", "404", "409", "422", "500", "503"} {
			if _, ok := responses[code]; !ok {
				t.Fatalf("%s missing response %s", item.ID, code)
			}
		}
		wantRef := "#/components/schemas/SuccessResponse"
		if item.ResponseKind == "openapi" {
			wantRef = "#/components/schemas/OpenApiDocument"
		} else if item.ResponseKind == "run" {
			wantRef = "#/components/schemas/RunResponse"
		}
		if mapAt(t, responses, "200", "content", "application/json", "schema")["$ref"] != wantRef {
			t.Fatalf("%s 200 schema != %s", item.ID, wantRef)
		}
		if item.Execution.ProducesRun {
			accepted := mapAt(t, responses, "202")
			headers := mapAt(t, accepted, "headers")
			for _, h := range []string{"Location", "X-La-Pluma-Run-Id", "Idempotency-Replayed"} {
				if _, ok := headers[h]; !ok {
					t.Fatalf("%s 202 missing header %s", item.ID, h)
				}
			}
			hasIdemRef := false
			for _, raw := range sliceAt(t, gen, "parameters") {
				if raw.(map[string]any)["$ref"] == "#/components/parameters/IdempotencyKey" {
					hasIdemRef = true
				}
			}
			if !hasIdemRef {
				t.Fatalf("%s missing IdempotencyKey parameter ref", item.ID)
			}
		}
	}
	if len(mapAt(t, spec, "paths")) != len(uniquePaths) {
		t.Fatalf("OpenAPI path count = %d, want %d", len(mapAt(t, spec, "paths")), len(uniquePaths))
	}

	// Security schemes & anonymous requirement.
	schemes := mapAt(t, spec, "components", "securitySchemes")
	if mapAt(t, schemes, "bearerAuth")["scheme"] != "bearer" || mapAt(t, schemes, "laPlumaToken")["name"] != "X-La-Pluma-Token" || mapAt(t, schemes, "sessionCookie")["name"] != "la_pluma_session" {
		t.Fatalf("securitySchemes drifted: %v", schemes)
	}
	// Every tag referenced by an operation must be declared in top-level tags.
	declaredTags := map[string]bool{}
	for _, raw := range sliceAt(t, spec, "tags") {
		declaredTags[raw.(map[string]any)["name"].(string)] = true
	}
	for _, item := range ops {
		for _, tag := range item.Tags {
			if !declaredTags[tag] {
				t.Fatalf("operation %s uses undeclared OpenAPI tag %q", item.ID, tag)
			}
		}
	}
	// Manifest auth describes session cookie + PAT + env token accurately.
	authDoc := mapAt(t, jsonRoundTrip(t, Manifest()), "auth")
	if authDoc["type"] != "session-pat-or-env-token" {
		t.Fatalf("manifest.auth.type = %v", authDoc["type"])
	}
	if note, _ := authDoc["note"].(string); strings.Contains(note, "Authentication is disabled") {
		t.Fatalf("manifest.auth.note still claims auth is disabled: %q", note)
	}
	hasAnon := false
	for _, raw := range sliceAt(t, spec, "security") {
		if len(raw.(map[string]any)) == 0 {
			hasAnon = true
		}
	}
	if !hasAnon {
		t.Fatal("security missing anonymous requirement")
	}

	// Envelope & Run component schemas.
	schemas := mapAt(t, spec, "components", "schemas")
	for _, name := range []string{"ResponseMeta", "SuccessResponse", "AgentError", "RunProgress", "RunLinks", "RunError", "Run", "RunResponse", "ErrorResponse", "ApiResponse", "OpenApiDocument"} {
		if _, ok := schemas[name]; !ok {
			t.Fatalf("components.schemas missing %s", name)
		}
	}
	if !reflect.DeepEqual(
		stringsAt(t, mapAt(t, schemas, "Run", "properties", "state"), "enum"),
		[]string{"accepted", "waiting", "running", "succeeded", "failed", "stopping", "stopped", "interrupted"},
	) {
		t.Fatal("Run.state enum drifted")
	}

	// Sorted query parameter names.
	logParams := sliceAt(t, openAPIOp(t, spec, "/api/agent/logs/recent", "GET"), "parameters")
	names := make([]string, len(logParams))
	for i, raw := range logParams {
		names[i] = raw.(map[string]any)["name"].(string)
	}
	if !sort.StringsAreSorted(names) {
		t.Fatalf("parameter order not sorted: %v", names)
	}
}

func TestSafetyAndExecutionFlags(t *testing.T) {
	if !operationByID(t, "recent_logs").Safety.ReadOnly || !operationByID(t, "maa_callback_summary").Safety.ReadOnly {
		t.Fatal("log queries must be read-only")
	}
	status := operationByID(t, "get_status")
	if status.Safety.ReadOnly || !status.Safety.Idempotent || !reflect.DeepEqual(status.Safety.SideEffects, []string{"adb_connect"}) {
		t.Fatalf("get_status safety = %+v", status.Safety)
	}
	if !operationByID(t, "fight").Execution.SupportsDryRun || !operationByID(t, "run_daily_flow").Execution.SupportsDryRun ||
		!operationByID(t, "preview_orientation").Execution.SupportsDryRun || operationByID(t, "run_task").Execution.SupportsDryRun {
		t.Fatal("dryRun flags drifted")
	}
	stop := operationByID(t, "stop_task")
	if !stop.Safety.Idempotent || !stop.Safety.Destructive || !stop.Safety.MutatesDevice {
		t.Fatalf("stop_task safety = %+v", stop.Safety)
	}
	for _, id := range []string{"webrtc_start", "webrtc_stop", "preview_orientation"} {
		if !operationByID(t, id).Safety.MutatesDevice {
			t.Fatalf("%s must have MutatesDevice=true", id)
		}
	}
}

func TestJSONDeterminismAndIndependence(t *testing.T) {
	for name, build := range map[string]func() map[string]any{"manifest": Manifest, "openapi": OpenAPI} {
		first, err := json.Marshal(build())
		if err != nil {
			t.Fatalf("%s marshal: %v", name, err)
		}
		if strings.Contains(string(first), "x-la-pluma-runtime-default") {
			t.Fatalf("%s leaked runtime default marker", name)
		}
		for i := 0; i < 3; i++ {
			next, err := json.Marshal(build())
			if err != nil {
				t.Fatalf("%s marshal: %v", name, err)
			}
			if !bytes.Equal(first, next) {
				t.Fatalf("%s JSON is not deterministic", name)
			}
		}
	}

	first := Manifest()
	first["actions"].([]any)[0].(map[string]any)["id"] = "mutated"
	if Manifest()["actions"].([]any)[0].(map[string]any)["id"] == "mutated" {
		t.Fatal("Manifest shares mutable state across calls")
	}

	ops := Operations()
	ops[0].Tags[0] = "mutated"
	if Operations()[0].Tags[0] == "mutated" {
		t.Fatal("Operations shares mutable state across calls")
	}
}
