package contract

import (
	"maps"
	"slices"
	"strings"
)

// OpenAPI returns the OpenAPI 3.1 contract document for the Agent API.
func OpenAPI() map[string]any {
	paths := schema{}
	for _, item := range Operations() {
		if paths[item.Path] == nil {
			paths[item.Path] = schema{}
		}
		paths[item.Path].(schema)[strings.ToLower(item.Method)] = openAPIOperation(item)
	}

	return schema{
		"openapi": "3.1.0",
		"info":    schema{"title": "La Pluma Agent API", "version": APIVersion, "description": "AI-friendly action and status surface for La Pluma / MaaCore automation."},
		"servers": []any{schema{"url": "/"}}, "security": securityReqs(), "paths": paths,
		"tags": []any{
			schema{"name": "Discovery"}, schema{"name": "Status"}, schema{"name": "Connection"},
			schema{"name": "Activity"}, schema{"name": "Execution"}, schema{"name": "Logs"},
			schema{"name": "Preview"}, schema{"name": "Tools"}, schema{"name": "Training"},
			schema{"name": "Maintenance"}, schema{"name": "Data"},
		},
		"components": schema{
			"parameters": schema{"IdempotencyKey": schema{
				"name": "Idempotency-Key", "in": "header", "required": false, "schema": idempotencyKeyProp(),
				"description": "Deduplicates one logical execution within the same operation on this local La Pluma instance across normal process restarts. Records are retained for up to 24 hours and may be evicted sooner when the 500-terminal-run cap is exceeded. Active runs restored after a restart become interrupted and are not resumed.",
			}},
			"securitySchemes": schema{
				"bearerAuth":    schema{"type": "http", "scheme": "bearer", "bearerFormat": "lp_PAT_or_LA_PLUMA_TOKEN", "description": "Personal Access Token (lp_...) or LA_PLUMA_TOKEN sent through the Authorization Bearer header."},
				"laPlumaToken":  schema{"type": "apiKey", "in": "header", "name": "X-La-Pluma-Token", "description": "Personal Access Token (lp_...) or LA_PLUMA_TOKEN sent through the X-La-Pluma-Token header."},
				"sessionCookie": schema{"type": "apiKey", "in": "cookie", "name": "la_pluma_session", "description": "Session cookie issued by /api/auth/login. Mutating requests with cookie auth also require X-CSRF-Token."},
			},
			"schemas": componentSchemas(), "responses": componentResponses(),
		},
	}
}

func securityReqs() []any {
	return []any{schema{"bearerAuth": []any{}}, schema{"laPlumaToken": []any{}}, schema{"sessionCookie": []any{}}, schema{}}
}
func schemaRef(name string) schema   { return schema{"$ref": "#/components/schemas/" + name} }
func responseRef(name string) schema { return schema{"$ref": "#/components/responses/" + name} }
func jsonContent(desc string, s schema) schema {
	return schema{"description": desc, "content": schema{"application/json": schema{"schema": s}}}
}

func runHeaders(withLocation bool) schema {
	h := schema{
		"X-La-Pluma-Run-Id":    schema{"description": "Server-generated run id for this execution.", "schema": runIDProp()},
		"Idempotency-Replayed": schema{"description": "True when this response reuses an earlier request with the same idempotency key.", "schema": boolDef(false)},
	}
	if withLocation {
		h["Location"] = schema{"description": "Relative URL of the accepted run.", "schema": strFmt("uri-reference")}
	}
	return h
}

func openAPIOperation(item Operation) schema {
	okDesc, okRef := "Successful La Pluma API response", "SuccessResponse"
	switch item.ResponseKind {
	case "openapi":
		okDesc, okRef = "OpenAPI 3.1 document", "OpenApiDocument"
	case "run":
		okRef = "RunResponse"
	}

	okResp := jsonContent(okDesc, schemaRef(okRef))
	responses := schema{
		"200": okResp, "400": responseRef("BadRequest"), "401": responseRef("Unauthorized"),
		"404": responseRef("NotFound"), "409": responseRef("Conflict"), "422": responseRef("UnprocessableEntity"),
		"500": responseRef("InternalServerError"), "503": responseRef("ServiceUnavailable"),
	}
	if item.Execution.ProducesRun {
		okResp["headers"] = runHeaders(false)
		accepted := jsonContent("The execution was accepted and can be polled by run id.", schemaRef("SuccessResponse"))
		accepted["headers"] = runHeaders(true)
		responses["202"] = accepted
	}

	op := schema{
		"operationId": item.ID, "tags": item.Tags, "summary": item.Description, "description": item.Description,
		"security": securityReqs(), "x-la-pluma-safety": item.Safety, "x-la-pluma-execution": item.Execution, "responses": responses,
	}

	params := append(schemaParams(item.PathSchema, "path"), schemaParams(item.QuerySchema, "query")...)
	if item.Execution.Idempotency != nil {
		params = append(params, schema{"$ref": "#/components/parameters/IdempotencyKey"})
	}
	if len(params) > 0 {
		op["parameters"] = params
	}
	if item.Method != "GET" && item.BodySchema != nil {
		req, _ := item.BodySchema["required"].([]string)
		op["requestBody"] = schema{"required": len(req) > 0, "content": schema{"application/json": schema{"schema": item.BodySchema}}}
	}
	return op
}

func schemaParams(s schema, location string) []any {
	if s == nil {
		return nil
	}
	props, _ := s["properties"].(schema)
	req, _ := s["required"].([]string)
	params := make([]any, 0, len(props))
	for _, name := range slices.Sorted(maps.Keys(props)) {
		prop, _ := props[name].(schema)
		p := schema{"name": name, "in": location, "required": location == "path" || slices.Contains(req, name), "schema": prop}
		if desc, ok := prop["description"].(string); ok && desc != "" {
			p["description"] = desc
		}
		params = append(params, p)
	}
	return params
}

func componentResponses() schema {
	out := schema{}
	for name, desc := range map[string]string{
		"BadRequest": "The request failed validation.", "Unauthorized": "Authentication failed: session cookie, Personal Access Token, or LA_PLUMA_TOKEN was missing or invalid.",
		"Forbidden": "The authenticated principal does not have permission for this operation.",
		"NotFound":  "The requested resource was not found.", "Conflict": "The operation conflicts with the current execution state.",
		"UnprocessableEntity": "The request was valid but the requested automation could not be completed.",
		"InternalServerError": "The operation failed unexpectedly.",
		"ServiceUnavailable":  "The service cannot safely accept the operation until its required runtime state is available.",
	} {
		out[name] = jsonContent(desc, schemaRef("ErrorResponse"))
	}
	return out
}

func componentSchemas() schema {
	nullable := func(t string) []string { return []string{t, "null"} }
	return schema{
		"ResponseMeta":    objAdd(schema{"requestId": schema{"type": nullable("string")}, "dryRun": boolDef(false)}, true, "requestId", "dryRun"),
		"SuccessResponse": objAdd(schema{"success": schema{"type": "boolean", "const": true}, "message": str(), "data": schema{}, "meta": schemaRef("ResponseMeta")}, false, "success", "message", "data", "meta"),
		"AgentError":      objAdd(schema{"code": str(), "details": freeObj(), "retryable": boolProp()}, false, "code", "details", "retryable"),
		"RunProgress": objAdd(schema{
			"currentStep": schema{"type": nullable("integer"), "minimum": -1}, "totalSteps": schema{"type": nullable("integer"), "minimum": 0},
			"currentTask": schema{}, "message": schema{"type": nullable("string")},
			"battle": objAdd(schema{"kills": schema{"type": "integer", "minimum": 0}, "total": schema{"type": "integer", "minimum": 1}}, false, "kills", "total"),
		}, true),
		"RunLinks": objAdd(schema{"self": strFmt("uri-reference"), "stop": strFmt("uri-reference"), "targetedStop": strFmt("uri-reference")}, false, "self"),
		"RunError": objAdd(schema{
			"code": str(), "message": str(), "details": freeObj(), "retryable": boolProp(),
			"statusCode": schema{"type": "integer", "minimum": 400, "maximum": 599},
		}, false, "code", "message", "details", "retryable", "statusCode"),
		"Run": objAdd(schema{
			"runId": runIDProp(), "operationId": str(),
			"state":      strEnum("accepted", "waiting", "running", "succeeded", "failed", "stopping", "stopped", "interrupted"),
			"acceptedAt": strFmt("date-time"), "startedAt": schema{"type": nullable("string"), "format": "date-time"},
			"finishedAt": schema{"type": nullable("string"), "format": "date-time"}, "durationMs": schema{"type": nullable("integer"), "minimum": 0},
			"trigger": schema{"type": nullable("object"), "additionalProperties": true}, "progress": schemaRef("RunProgress"),
			"taskResults": arr(freeObj()), "result": schema{}, "error": schemaRef("RunError"), "links": schemaRef("RunLinks"),
		}, false, "runId", "operationId", "state", "acceptedAt", "links"),
		"RunResponse":     schema{"allOf": []any{schemaRef("SuccessResponse"), obj(schema{"data": schemaRef("Run")})}},
		"ErrorResponse":   objAdd(schema{"success": schema{"type": "boolean", "const": false}, "message": str(), "error": schemaRef("AgentError"), "meta": schemaRef("ResponseMeta")}, false, "success", "message", "error", "meta"),
		"ApiResponse":     schema{"oneOf": []any{schemaRef("SuccessResponse"), schemaRef("ErrorResponse")}},
		"OpenApiDocument": objAdd(schema{"openapi": str(), "info": schema{"type": "object"}, "paths": schema{"type": "object"}}, true, "openapi", "info", "paths"),
	}
}
