package contract

// Manifest returns the AI-readable manifest with all advertised actions.
func Manifest() map[string]any {
	ops := Operations()
	actions := make([]any, 0, len(ops))
	for _, item := range ops {
		if !item.Advertised {
			continue
		}
		action := schema{
			"id": item.ID, "method": item.Method, "path": item.Path,
			"description": item.Description, "safety": item.Safety, "execution": item.Execution,
		}
		if item.BodySchema != nil {
			action["body_schema"] = item.BodySchema
		}
		if item.QuerySchema != nil {
			action["query_schema"] = item.QuerySchema
		}
		if item.PathSchema != nil {
			action["path_schema"] = item.PathSchema
		}
		if item.Execution.Idempotency != nil {
			action["header_schema"] = obj(schema{"Idempotency-Key": idempotencyKeyProp()})
		}
		actions = append(actions, action)
	}

	return schema{
		"name": "La Pluma Agent API", "id": "la-pluma-agent-api", "version": APIVersion,
		"description": "AI-readable control surface for MAA / Arknights automation through La Pluma.",
		"auth": schema{
			"type":         "session-pat-or-env-token",
			"requiredWhen": "At least one user account has been initialized or LA_PLUMA_TOKEN is set on the backend",
			"schemes": []any{
				schema{"type": "http-bearer", "header": "Authorization", "format": "Bearer <lp_PAT_or_LA_PLUMA_TOKEN>"},
				schema{"type": "api-key", "header": "X-La-Pluma-Token", "format": "<lp_PAT_or_LA_PLUMA_TOKEN>"},
				schema{"type": "session-cookie", "cookie": "la_pluma_session", "csrfHeader": "X-CSRF-Token"},
			},
			"note": "Agents should prefer a Personal Access Token (lp_...) via Authorization: Bearer or X-La-Pluma-Token, or LA_PLUMA_TOKEN when configured. Browser sessions use la_pluma_session with X-CSRF-Token on mutating requests. Admin-only operations require an admin role.",
		},
		"defaults": schema{},
		"links": schema{
			"status": "/api/agent/status", "openapi": "/api/agent/openapi.json",
			"currentRun": "/api/agent/runs/current", "run": "/api/agent/runs/{runId}",
			"stopRun": "/api/agent/runs/{runId}/stop", "screenshot": "/api/agent/screen/screenshot",
			"recentLogs": "/api/agent/logs/recent?lines=80",
		},
		"actions": actions,
	}
}
