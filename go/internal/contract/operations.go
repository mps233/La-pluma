package contract

type opDef struct {
	id, method, path, tag, desc string
	hidden                      bool
	responseKind                string
	safety                      Safety
	exec                        Execution
	body, query, pathSchema     schema
}

// Operations returns a fresh slice of all Agent API operations in contract order.
func Operations() []Operation {
	defs := []opDef{
		{id: "get_manifest", method: "GET", path: "/api/agent/manifest", tag: "Discovery", hidden: true,
			desc: "Discover AI-readable capabilities and action contracts."},
		{id: "get_openapi", method: "GET", path: "/api/agent/openapi.json", tag: "Discovery", hidden: true, responseKind: "openapi",
			desc: "Return the OpenAPI 3.1 contract for the Agent API."},
		{id: "get_status", method: "GET", path: "/api/agent/status", tag: "Status",
			desc:   "Return a compact, AI-readable summary of La Pluma, MAA, ADB, WebRTC, and recent logs.",
			safety: lowRisk(flagIdempotent, "adb_connect"),
			query:  connObj(schema{"slim": boolDef(false, "Return only api version, MAA version and current task status; skips ADB/WebRTC/display probes.")})},
		{id: "test_connection", method: "POST", path: "/api/agent/actions/test-connection", tag: "Connection",
			desc: "Check ADB availability and emulator connectivity.", safety: lowRisk(0, "adb_connect"), body: connObj(nil)},
		{id: "test_ocr_compatibility", method: "POST", path: "/api/agent/actions/test-ocr-compatibility", tag: "Connection",
			desc:   "Run MaaCore offline OCR compatibility cases in an isolated subprocess to verify CPU/DirectML/WebGPU inference.",
			safety: lowRisk(0, "run_offline_ocr_eval"),
			body:   obj(schema{"gpuOcr": strDesc("Optional gpu_ocr selector override (e.g. '', '0', 'directml:0', 'webgpu:0')."), "clientType": str()})},
		{id: "discover_devices", method: "GET", path: "/api/agent/actions/discover-devices", tag: "Connection",
			desc:   "List ADB-visible devices and reachable common local emulator ports.",
			safety: lowRisk(0, "probe_local_adb_ports"), query: obj(schema{"profileId": profileIDProp(), "adbPath": str()})},
		{id: "activity_run_preflight", method: "GET", path: "/api/agent/activity/preflight", tag: "Activity",
			desc: "Check the current activity and whether MAA has reliable home-screen navigation. This never starts a copilot.", query: clientObj(nil)},
		{id: "activity_copilot_candidates", method: "GET", path: "/api/agent/activity/copilot-candidates", tag: "Activity",
			desc: "Find manual-selection copilot candidates for the current activity. This never starts a copilot.", query: clientObj(nil)},
		{id: "run_current_activity_copilots", method: "POST", path: "/api/agent/activity/run", tag: "Activity",
			desc:   "Run the server-built current-activity copilot plan. It restarts the game, navigates to the activity stage, and blocks when navigation or a reliable candidate is unavailable.",
			safety: consequential("start_game_automation", "close_game_automation", "consume_in_game_resources"),
			exec:   runExec("long-running", false, false, false, true, "activity_run_preflight"), body: clientObj(nil)},
		{id: "start_game", method: "POST", path: "/api/agent/actions/start-game", tag: "Execution",
			desc:   "Run maa startup for the selected client. Default is Official.",
			safety: consequential("launch_game"), exec: runExec("sync-or-background", false, true, false, true, ""),
			body: clientObj(schema{
				"address": str(), "accountName": strDesc("Optional account name fragment to switch to after launch."),
				"startGameEnabled": boolDef(true, "Set false to initialize MAA without launching the game client."), "waitForCompletion": boolDef(true),
			})},
		{id: "fight", method: "POST", path: "/api/agent/actions/fight", tag: "Execution",
			desc:   "Semantic action for 理智作战. Agents can pass stages/medicine/stone/series directly.",
			safety: consequential("start_game_automation", "consume_sanity", "optionally_consume_medicine_or_originium"),
			exec:   runExec("sync-or-background", true, true, true, true, ""), body: fightBodySchema()},
		{id: "run_task", method: "POST", path: "/api/agent/actions/run-task", tag: "Execution",
			desc:   "Run one whitelisted MaaCore task or taskConfig batch. Prefer semantic actions when available.",
			safety: consequential("run_maa_command"), exec: runExec("sync-or-background", false, true, false, true, ""), body: runTaskBodySchema()},
		{id: "stop_task", method: "POST", path: "/api/agent/actions/stop", tag: "Execution",
			desc:   "Stop the currently running MAA task if any.",
			safety: lowRisk(flagIdempotent|flagMutatesDevice|flagDestructive, "interrupt_running_automation"),
			body:   obj(schema{"runId": schema{"type": "string", "format": "uuid", "description": "Optional guard: only stop the current execution when its run id matches."}})},
		{id: "get_current_run", method: "GET", path: "/api/agent/runs/current", tag: "Status",
			desc: "Return a compact current MAA task status, schedule execution state, and current/last run for polling."},
		{id: "get_run", method: "GET", path: "/api/agent/runs/{runId}", tag: "Status", responseKind: "run",
			desc: "Return the retained state and outcome of one Agent API execution.", pathSchema: runIDPath()},
		{id: "stop_run", method: "POST", path: "/api/agent/runs/{runId}/stop", tag: "Execution",
			desc:       "Stop one retained Agent run by id. Accepted runs are canceled without touching the device; running runs are stopped only when they are current.",
			safety:     lowRisk(flagIdempotent|flagMutatesDevice|flagDestructive, "interrupt_running_automation"),
			pathSchema: runIDPath(), body: obj(schema{})},
		{id: "get_screenshot", method: "POST", path: "/api/agent/screen/screenshot", tag: "Preview",
			desc: "Capture the emulator screen as base64 PNG with timestamp and dimensions.", safety: lowRisk(0, "adb_connect", "capture_screenshot"), body: connObj(nil)},
		{id: "run_daily_flow", method: "POST", path: "/api/agent/actions/run-daily-flow", tag: "Execution",
			desc:   "Run the saved enabled automation task flow. Use dryRun=true first to inspect the command plan.",
			safety: consequential("run_saved_automation_flow"), exec: runExec("long-running", true, false, true, true, ""),
			body: obj(schema{
				"dryRun":     boolDef(false),
				"scheduleId": schema{"type": "string", "minLength": 1, "maxLength": 128, "default": "agent-daily-flow"},
				"taskFlow":   schema{"type": "array", "items": schema{"type": "object"}, "description": "Optional task flow override; defaults to saved automation-tasks config."},
			})},
		{id: "recent_logs", method: "GET", path: "/api/agent/logs/recent", tag: "Logs",
			desc: "Return recent in-memory MAA logs with optional line count and an incremental sequence cursor.",
			query: obj(schema{
				"lines":         schema{"type": "integer", "minimum": 1, "maximum": 500, "default": 80, "description": "Maximum number of log lines to return."},
				"afterSequence": schema{"type": "integer", "minimum": 0, "default": 0, "description": "Return only entries newer than this sequence number; 0 returns the trailing window."},
			})},
		{id: "maa_callback_summary", method: "GET", path: "/api/agent/logs/maa-callbacks", tag: "Logs",
			desc:  "Summarize the current sanity reading and recent BlackFlow, copilot precheck, stage navigation and public recruit callbacks from the newest MAA log lines.",
			query: obj(schema{"lines": schema{"type": "integer", "minimum": 1, "maximum": 5000, "default": 2000, "description": "Number of trailing MAA log lines to scan."}})},
		{id: "webrtc_status", method: "GET", path: "/api/agent/webrtc/status", tag: "Preview",
			desc:  "Return WebRTC endpoint hints, the installed server version, and device-agent version status. Agents older than v0.4.3 are reported as outdated.",
			query: connObj(schema{"deviceId": deviceIDProp("preview device id whose agent version should be inspected.")})},
		{id: "webrtc_devices", method: "GET", path: "/api/agent/webrtc/devices", tag: "Preview",
			desc: "Return online preview device ids in an AI-readable shape. Retained offline records are excluded."},
		{id: "webrtc_snapshot", method: "GET", path: "/api/agent/webrtc/snapshot", tag: "Preview",
			desc:  "Return the latest preview device snapshot as a base64 JPEG for dashboard fallback previews.",
			query: obj(schema{"deviceId": deviceIDProp("preview device id whose latest snapshot should be returned.")})},
		{id: "webrtc_start", method: "POST", path: "/api/agent/webrtc/start", tag: "Preview",
			desc:   "Start signaling/TURN and MuMu agent, then return the same-origin signaling path, ICE servers, and device id.",
			safety: lowRisk(flagMutatesDevice, "start_local_webrtc_services"), exec: Execution{Mode: "long-running"}, body: connObj(schema{"deviceId": deviceIDProp()})},
		{id: "webrtc_stop", method: "POST", path: "/api/agent/webrtc/stop", tag: "Preview",
			desc: "Stop MuMu agent and signaling/TURN managed by La Pluma.", safety: lowRisk(flagMutatesDevice|flagIdempotent, "stop_local_webrtc_services"), body: connObj(nil)},
		{id: "preview_orientation", method: "POST", path: "/api/agent/preview/orientation", tag: "Preview",
			desc:   "Set Android emulator orientation for the live preview/device. Uses ADB settings + keyevent fallback and returns observed display state.",
			safety: lowRisk(flagMutatesDevice, "change_device_orientation"), exec: Execution{SupportsDryRun: true},
			body: connObj(schema{"orientation": strEnum("portrait", "landscape", "auto"), "dryRun": boolDef(false)}, "orientation")},
		{id: "update_core", method: "POST", path: "/api/agent/actions/update-core", tag: "Maintenance", hidden: true,
			desc:   "Update MaaCore and its resources, optionally switching the stable/beta channel.",
			safety: lowRisk(0, "update_maa_core"), exec: maintenanceExec(), body: obj(schema{"version": strEnum("stable", "beta"), "dryRun": boolDef(false)})},
		{id: "hot_update_resources", method: "POST", path: "/api/agent/actions/hot-update-resources", tag: "Maintenance", hidden: true,
			desc: "Refresh MaaCore game resources from the configured Git or MirrorChyan source.", safety: lowRisk(0, "update_maa_resources"), exec: maintenanceExec(), body: dryRunBody()},
		{id: "depot_recognition", method: "POST", path: "/api/agent/actions/depot-recognition", tag: "Data", hidden: true,
			desc: "Parse the latest DepotInfo callback from the MAA log and update the local depot cache.", safety: lowRisk(0, "parse_maa_logs", "update_local_depot_cache"), exec: maintenanceExec(), body: dryRunBody()},
		{id: "operbox_recognition", method: "POST", path: "/api/agent/actions/operbox-recognition", tag: "Data", hidden: true,
			desc: "Parse the latest OperBoxInfo callback from the MAA log and update the local operator cache.", safety: lowRisk(0, "parse_maa_logs", "update_local_operbox_cache"), exec: maintenanceExec(), body: dryRunBody()},
		{id: "get_current_activity", method: "GET", path: "/api/agent/activity", tag: "Activity",
			desc: "Return the current event, available stages, source metadata, and completion state.", query: clientObj(nil)},
		{id: "list_custom_tools", method: "GET", path: "/api/agent/custom-tools", tag: "Tools",
			desc: "List whitelisted Custom tools and their parameter requirements."},
		{id: "run_custom_tool", method: "POST", path: "/api/agent/actions/run-custom-tool", tag: "Tools",
			desc:   "Run a whitelisted MaaCore Custom tool, such as pixel paint or material synthesis.",
			safety: consequential("run_maa_command"), exec: runExec("sync-or-background", true, true, false, true, ""),
			body: obj(schema{
				"toolId": strEnum("pixel-paint", "auto-raise-potential", "material-synthesis", "cursed-relic", "event-shop-blacklist", "green-ticket-store", "yellow-ticket-store", "red-ticket-store"),
				"params": schema{"type": "object", "additionalProperties": true, "default": schema{}},
				"dryRun": boolDef(false), "waitForCompletion": boolDef(true), "profileId": profileIDProp(),
			}, "toolId")},
		{id: "get_mastery_preflight", method: "GET", path: "/api/agent/operator-mastery/preflight", tag: "Training",
			desc: "Check mastery data, MAA version, and runtime support for OperProgress. This never starts training.", query: clientObj(nil)},
		{id: "list_mastery_candidates", method: "GET", path: "/api/agent/operator-mastery/catalog", tag: "Training",
			desc: "List operators with skill mastery data and their E2 eligibility. This never starts training.",
			query: obj(schema{
				"search": str(), "rarity": schema{"type": "number"}, "clientType": str(),
				"status": schema{"type": "string", "enum": []string{"eligible", "owned", "all"}, "default": "all"}, "limit": numRange(1, 1000, 500),
			})},
		{id: "get_mastery_operator", method: "GET", path: "/api/agent/operator-mastery/operators/{operatorId}", tag: "Training",
			desc:       "Return one operator skill, mastery costs, and the current advisory material gap.",
			pathSchema: obj(schema{"operatorId": str()}, "operatorId"), query: obj(schema{"declaredLevel": numRange(0, 3, 0), "clientType": str()})},
		{id: "get_mastery_status", method: "GET", path: "/api/agent/operator-mastery/status", tag: "Training",
			desc: "Return the mastery campaign, queue items, counts, and scheduler state."},
		{id: "add_mastery_targets", method: "POST", path: "/api/agent/operator-mastery/items", tag: "Training",
			desc:   "Add one or more operator-skill mastery targets to the queue. This does not start training.",
			safety: lowRisk(0, "write_mastery_queue"),
			body: obj(schema{"items": arr(obj(schema{
				"operatorId": str(), "skillIndex": numRange(1, 3), "targetLevel": numRange(1, 3), "declaredLevel": numRange(0, 2, 0),
			}, "operatorId", "skillIndex", "targetLevel"))}, "items")},
		{id: "update_mastery_target", method: "PATCH", path: "/api/agent/operator-mastery/items/{id}", tag: "Training",
			desc:   "Update a queued mastery target level or enabled state. Execution is locked while a step is in flight.",
			safety: lowRisk(0, "write_mastery_queue"), pathSchema: idPath(), body: obj(schema{"targetLevel": numRange(1, 3), "enabled": boolProp()})},
		{id: "remove_mastery_target", method: "DELETE", path: "/api/agent/operator-mastery/items/{id}", tag: "Training",
			desc: "Remove a mastery target from the queue. An in-game training already started is not canceled.", safety: lowRisk(0, "write_mastery_queue"), pathSchema: idPath()},
		{id: "reorder_mastery_targets", method: "PUT", path: "/api/agent/operator-mastery/items/order", tag: "Training",
			desc: "Reorder the mastery queue. The active item is locked while its step is running.", safety: lowRisk(0, "write_mastery_queue"), body: obj(schema{"order": arr(str())}, "order")},
		{id: "update_mastery_settings", method: "PUT", path: "/api/agent/operator-mastery/settings", tag: "Training",
			desc: "Update the mastery probe interval, blocked-item policy, and notifications.", safety: lowRisk(0, "write_mastery_queue"),
			body: obj(schema{
				"probeIntervalMinutes": schema{"type": "number", "enum": []int{60, 120, 360}}, "onItemBlocked": strEnum("skip", "pause"),
				"autoStartGame": boolProp(), "notifyOnComplete": boolProp(), "notifyOnBlocked": boolProp(),
			})},
		{id: "start_mastery_campaign", method: "POST", path: "/api/agent/operator-mastery/start", tag: "Training",
			desc:   "Arm the mastery queue and let the server scheduler start the next OperProgress step. This can consume materials and start a multi-hour training.",
			safety: consequential("start_training_room_training", "consume_mastery_materials"), exec: masteryExec(), body: clientObj(schema{"dryRun": boolDef(false)})},
		{id: "pause_mastery_campaign", method: "POST", path: "/api/agent/operator-mastery/pause", tag: "Training",
			desc: "Stop starting new mastery steps. An in-game training already started continues.", safety: lowRisk(0, "pause_mastery_campaign"), body: obj(schema{"reason": str()})},
		{id: "resume_mastery_campaign", method: "POST", path: "/api/agent/operator-mastery/resume", tag: "Training",
			desc: "Resume a paused or interrupted mastery campaign. The next step re-verifies the game state first.", safety: consequential("resume_mastery_training"), exec: masteryExec(), body: obj(schema{})},
		{id: "stop_mastery_campaign", method: "POST", path: "/api/agent/operator-mastery/stop", tag: "Training",
			desc: "Stop the scheduler and current step. In-game training continues and materials are not refunded.", safety: lowRisk(0, "stop_mastery_campaign"), body: obj(schema{})},
		{id: "retry_mastery_target", method: "POST", path: "/api/agent/operator-mastery/items/{id}/retry", tag: "Training",
			desc: "Move a blocked or failed mastery target back to the queue after the external cause is fixed.", safety: lowRisk(0, "write_mastery_queue"), pathSchema: idPath(), body: obj(schema{})},
	}

	ops := make([]Operation, len(defs))
	for i, d := range defs {
		safety := d.safety
		if safety.Level == "" {
			safety = readOnly()
		}
		ops[i] = Operation{
			ID: d.id, Method: d.method, Path: d.path, Description: d.desc, Advertised: !d.hidden,
			Tags: []string{d.tag}, Safety: safety, Execution: normalizeExecution(d.exec),
			ResponseKind: d.responseKind, BodySchema: d.body, QuerySchema: d.query, PathSchema: d.pathSchema,
		}
	}
	return ops
}

func fightBodySchema() schema {
	return obj(schema{
		"stages": schema{
			"type": "array", "minItems": 1, "examples": []any{[]string{"HD-7", "CE-6", "AP-5"}},
			"items": schema{"oneOf": []any{
				schema{"type": "string", "examples": []string{"1-7"}},
				obj(schema{
					"stage": schema{"type": "string", "examples": []string{"CE-6"}},
					"times": schema{"type": []string{"integer", "string"}, "description": "Optional per-stage run count."},
				}, "stage"),
			}},
		},
		"medicine":           intOrStr(0, "Normal sanity medicine count for -m."),
		"medicineExpireDays": intOrStr(0, "Use sanity medicine expiring within N days; requires a dynamic Fight task."),
		"expiringMedicine":   intOrStr(0, "Expiring sanity medicine count (deprecated by MAA in favor of medicineExpireDays)."),
		"stone":              intOrStr(0, "Originium stone count."),
		"series":             intOrStr(0, "MAA series value; 7–10 require a dynamic Fight task."),
		"server":             schema{"type": "string", "enum": []string{"CN", "US", "JP", "KR"}, "description": "Drop recognition/upload server; requires a dynamic Fight task."},
		"drops": schema{
			"description": "Stop when any drop target is reached; requires a dynamic Fight task.",
			"oneOf": []any{
				schema{"type": "object", "additionalProperties": schema{"type": []string{"integer", "string"}}, "examples": []any{schema{"30011": 10, "30062": 5}}},
				schema{"type": "string", "examples": []string{"30011=10,30062=5"}},
			},
		},
		"reportToPenguin": boolDef(false), "penguinId": str(), "reportToYituliu": boolDef(false), "yituliuId": str(),
		"DrGrandet": boolDef(false), "clientType": str(), "dryRun": boolDef(false),
		"waitForCompletion": boolDef(true, "Wait for completion before returning. Multi-stage requests always wait for completion."),
	}, "stages")
}

func runTaskBodySchema() schema {
	return obj(schema{
		"command": schema{"type": "string", "enum": AgentTaskCommands()},
		"args":    schema{"type": "array", "items": str(), "default": []string{}},
		"taskConfig": schema{
			"description": "When supplied, La Pluma writes a validated temporary MAA task and executes it.",
			"oneOf": []any{
				objAdd(schema{"name": schema{"type": "string", "minLength": 1}, "type": schema{"type": "string", "minLength": 1}, "params": freeObj()}, true, "name", "type"),
				strDesc("A JSON-encoded task configuration object."),
			},
		},
		"taskName":     schema{"type": "string", "maxLength": 160, "description": "Human-readable task name exposed through task status."},
		"taskType":     schema{"type": "string", "maxLength": 64, "description": "Caller-defined task category exposed through task status."},
		"userResource": boolDef(false), "waitForCompletion": boolDef(true),
	}, "command")
}
