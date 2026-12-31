# La Pluma Agent API & MCP Cheatsheet

Contract version: `2026-07-12` (source of truth: `go/internal/contract/operations.go`).

- **MCP tool naming**: every advertised operation is exposed as `la_pluma_<operationId>`.
- **MCP resources**: `lapluma://manifest`, `lapluma://status`, `lapluma://runs/current`.
- **Base URL**: `$LA_PLUMA_URL` (default `http://127.0.0.1:3000`).

---

## Auth Quickstart

1. Open La Pluma Web UI -> **Settings -> Account Security (设置 -> 账号安全)** -> create a **Personal Access Token (`lp_...`)**.
2. Export environment variables (never commit or log tokens):
   ```bash
   export LA_PLUMA_URL="http://127.0.0.1:3000"
   export LA_PLUMA_TOKEN="lp_xxxxxxxxxxxxxxxx"   # or LA_PLUMA_PAT
   ```
3. Accepted auth headers on `/api/agent/*` and `/api/mcp`:
   - `Authorization: Bearer <lp_PAT_or_LA_PLUMA_TOKEN>` (preferred)
   - `X-La-Pluma-Token: <lp_PAT_or_LA_PLUMA_TOKEN>`
   - Browser cookie `la_pluma_session` (+ `X-CSRF-Token` on mutating HTTP calls)

> Auth is enforced whenever at least one user account has been initialized or `LA_PLUMA_TOKEN` is set on the backend.

---

## Advertised Operations (All 41)

Legend for **Exec Flags**:
- `dryRun`: accepts `dryRun: true` to return a plan without executing
- `wait`: supports `waitForCompletion` (default `true`)
- `idem`: accepts `Idempotency-Key` header (MCP arg `idempotencyKey`); `(live)` means applied when `dryRun: false`
- `run`: produces a tracked `runId` (may return `202 Accepted` with `Location` / `pollUrl` / `X-La-Pluma-Run-Id`)

### Status (3)

| `operationId` | MCP Tool | HTTP | Key Params | Safety | Exec Flags |
| --- | --- | --- | --- | --- | --- |
| `get_status` | `la_pluma_get_status` | `GET /api/agent/status` | Query: `slim` (bool, default `false`), `profileId`, `adbPath`, `address` | `low-risk-write` (idempotent; probes ADB when `slim=false`) | — |
| `get_current_run` | `la_pluma_get_current_run` | `GET /api/agent/runs/current` | — | `read-only` | — |
| `get_run` | `la_pluma_get_run` | `GET /api/agent/runs/{runId}` | Path: `runId` (uuid, req) | `read-only` | — |

### Connection (3)

| `operationId` | MCP Tool | HTTP | Key Params | Safety | Exec Flags |
| --- | --- | --- | --- | --- | --- |
| `test_connection` | `la_pluma_test_connection` | `POST /api/agent/actions/test-connection` | Body: `profileId`, `adbPath`, `address` | `low-risk-write` | — |
| `test_ocr_compatibility` | `la_pluma_test_ocr_compatibility` | `POST /api/agent/actions/test-ocr-compatibility` | Body: `gpuOcr` (optional: `""`, `"0"`, `"directml:0"`, `"webgpu:0"`), `clientType` | `low-risk-write` | — |
| `discover_devices` | `la_pluma_discover_devices` | `GET /api/agent/actions/discover-devices` | Query: `profileId`, `adbPath` | `low-risk-write` | — |

### Logs (2)

| `operationId` | MCP Tool | HTTP | Key Params | Safety | Exec Flags |
| --- | --- | --- | --- | --- | --- |
| `recent_logs` | `la_pluma_recent_logs` | `GET /api/agent/logs/recent` | Query: `lines` (1–500, default `80`), `afterSequence` (default `0`) | `read-only` | — |
| `maa_callback_summary` | `la_pluma_maa_callback_summary` | `GET /api/agent/logs/maa-callbacks` | Query: `lines` (1–5000, default `2000`) | `read-only` | — |

### Preview (7)

| `operationId` | MCP Tool | HTTP | Key Params | Safety | Exec Flags |
| --- | --- | --- | --- | --- | --- |
| `get_screenshot` | `la_pluma_get_screenshot` | `POST /api/agent/screen/screenshot` | Body: `profileId`, `adbPath`, `address` | `low-risk-write` | — |
| `webrtc_status` | `la_pluma_webrtc_status` | `GET /api/agent/webrtc/status` | Query: `deviceId` (default `mumu-la-pluma`), `profileId`, `adbPath`, `address` | `read-only` | — |
| `webrtc_devices` | `la_pluma_webrtc_devices` | `GET /api/agent/webrtc/devices` | — | `read-only` | — |
| `webrtc_snapshot` | `la_pluma_webrtc_snapshot` | `GET /api/agent/webrtc/snapshot` | Query: `deviceId` (default `mumu-la-pluma`) | `read-only` | — |
| `webrtc_start` | `la_pluma_webrtc_start` | `POST /api/agent/webrtc/start` | Body: `deviceId` (default `mumu-la-pluma`), `profileId`, `adbPath`, `address` | `low-risk-write` (mutatesDevice) | `long-running` |
| `webrtc_stop` | `la_pluma_webrtc_stop` | `POST /api/agent/webrtc/stop` | Body: `profileId`, `adbPath`, `address` | `low-risk-write` (idempotent, mutatesDevice) | — |
| `preview_orientation` | `la_pluma_preview_orientation` | `POST /api/agent/preview/orientation` | Body: `orientation` (req: `portrait`\|`landscape`\|`auto`), `dryRun`, `profileId`, `adbPath`, `address` | `low-risk-write` (mutatesDevice) | `dryRun` |

### Execution (6)

| `operationId` | MCP Tool | HTTP | Key Params | Safety | Exec Flags |
| --- | --- | --- | --- | --- | --- |
| `start_game` | `la_pluma_start_game` | `POST /api/agent/actions/start-game` | Body: `profileId`, `clientType`, `address`, `accountName`, `startGameEnabled` (default `true`), `waitForCompletion` | `consequential` (confirm) | `wait`, `idem`, `run` |
| `fight` | `la_pluma_fight` | `POST /api/agent/actions/fight` | Body: `stages` (req; strings or `{stage, times}`; supports `HD-N`), `medicine`, `medicineExpireDays`, `expiringMedicine`, `stone`, `series`, `server` (`CN`\|`US`\|`JP`\|`KR`), `drops`, `reportToPenguin`, `penguinId`, `reportToYituliu`, `yituliuId`, `DrGrandet`, `clientType`, `dryRun`, `waitForCompletion` (multi-stage always waits) | `consequential` (confirm) | `dryRun`, `wait`, `idem (live)`, `run` |
| `run_daily_flow` | `la_pluma_run_daily_flow` | `POST /api/agent/actions/run-daily-flow` | Body: `dryRun`, `scheduleId` (default `agent-daily-flow`), `taskFlow` (optional array) | `consequential` (confirm) | `long-running`, `dryRun`, `idem (live)`, `run` |
| `run_task` | `la_pluma_run_task` | `POST /api/agent/actions/run-task` | Body: `command` (req; whitelisted MaaCore command), `args`, `taskConfig`, `taskName`, `taskType`, `userResource`, `waitForCompletion` | `consequential` (confirm) | `wait`, `idem`, `run` |
| `stop_task` | `la_pluma_stop_task` | `POST /api/agent/actions/stop` | Body: `runId` (optional uuid guard) | `low-risk-write` (idempotent, destructive) | — |
| `stop_run` | `la_pluma_stop_run` | `POST /api/agent/runs/{runId}/stop` | Path: `runId` (uuid, req) | `low-risk-write` (idempotent, destructive) | — |

Allowed `run_task` commands: `startup`, `closedown`, `fight`, `infrast`, `recruit`, `mall`, `award`, `copilot`, `ssscopilot`, `paradoxcopilot`, `roguelike`, `reclamation`, `depot`, `operbox`, `activity`, `run`, `list`.

### Activity (4)

| `operationId` | MCP Tool | HTTP | Key Params | Safety | Exec Flags |
| --- | --- | --- | --- | --- | --- |
| `get_current_activity` | `la_pluma_get_current_activity` | `GET /api/agent/activity` | Query: `profileId`, `clientType` | `read-only` | — |
| `activity_run_preflight` | `la_pluma_activity_run_preflight` | `GET /api/agent/activity/preflight` | Query: `profileId`, `clientType` | `read-only` | — |
| `activity_copilot_candidates` | `la_pluma_activity_copilot_candidates` | `GET /api/agent/activity/copilot-candidates` | Query: `profileId`, `clientType` | `read-only` | — |
| `run_current_activity_copilots` | `la_pluma_run_current_activity_copilots` | `POST /api/agent/activity/run` | Body: `profileId`, `clientType` | `consequential` (confirm) | `long-running`, `idem`, `run`, preflight: `activity_run_preflight` |

### Tools (2)

| `operationId` | MCP Tool | HTTP | Key Params | Safety | Exec Flags |
| --- | --- | --- | --- | --- | --- |
| `list_custom_tools` | `la_pluma_list_custom_tools` | `GET /api/agent/custom-tools` | — | `read-only` | — |
| `run_custom_tool` | `la_pluma_run_custom_tool` | `POST /api/agent/actions/run-custom-tool` | Body: `toolId` (req: `pixel-paint`\|`auto-raise-potential`\|`material-synthesis`\|`cursed-relic`\|`event-shop-blacklist`\|`green-ticket-store`\|`yellow-ticket-store`\|`red-ticket-store`), `params`, `dryRun`, `waitForCompletion`, `profileId` | `consequential` (confirm) | `dryRun`, `wait`, `idem`, `run` |

### Training / Operator Mastery (14)

| `operationId` | MCP Tool | HTTP | Key Params | Safety | Exec Flags |
| --- | --- | --- | --- | --- | --- |
| `get_mastery_preflight` | `la_pluma_get_mastery_preflight` | `GET /api/agent/operator-mastery/preflight` | Query: `profileId`, `clientType` | `read-only` | — |
| `list_mastery_candidates` | `la_pluma_list_mastery_candidates` | `GET /api/agent/operator-mastery/catalog` | Query: `search`, `rarity`, `clientType`, `status` (`eligible`\|`owned`\|`all`), `limit` (1–1000, default `500`) | `read-only` | — |
| `get_mastery_operator` | `la_pluma_get_mastery_operator` | `GET /api/agent/operator-mastery/operators/{operatorId}` | Path: `operatorId` (req); Query: `declaredLevel` (0–3), `clientType` | `read-only` | — |
| `get_mastery_status` | `la_pluma_get_mastery_status` | `GET /api/agent/operator-mastery/status` | — | `read-only` | — |
| `add_mastery_targets` | `la_pluma_add_mastery_targets` | `POST /api/agent/operator-mastery/items` | Body: `items` (req array of `{operatorId, skillIndex (1–3), targetLevel (1–3), declaredLevel (0–2)}`) | `low-risk-write` | — |
| `update_mastery_target` | `la_pluma_update_mastery_target` | `PATCH /api/agent/operator-mastery/items/{id}` | Path: `id` (req); Body: `targetLevel` (1–3), `enabled` (bool) | `low-risk-write` | — |
| `remove_mastery_target` | `la_pluma_remove_mastery_target` | `DELETE /api/agent/operator-mastery/items/{id}` | Path: `id` (req) | `low-risk-write` | — |
| `reorder_mastery_targets` | `la_pluma_reorder_mastery_targets` | `PUT /api/agent/operator-mastery/items/order` | Body: `order` (req string array of ids) | `low-risk-write` | — |
| `update_mastery_settings` | `la_pluma_update_mastery_settings` | `PUT /api/agent/operator-mastery/settings` | Body: `probeIntervalMinutes` (`60`\|`120`\|`360`), `onItemBlocked` (`skip`\|`pause`), `autoStartGame`, `notifyOnComplete`, `notifyOnBlocked` | `low-risk-write` | — |
| `start_mastery_campaign` | `la_pluma_start_mastery_campaign` | `POST /api/agent/operator-mastery/start` | Body: `profileId`, `clientType`, `dryRun` (bool, default `false`) | `consequential` (confirm) | `sync-or-background`, `dryRun` (in body), poll `get_mastery_status` |
| `pause_mastery_campaign` | `la_pluma_pause_mastery_campaign` | `POST /api/agent/operator-mastery/pause` | Body: `reason` | `low-risk-write` | — |
| `resume_mastery_campaign` | `la_pluma_resume_mastery_campaign` | `POST /api/agent/operator-mastery/resume` | Body: `{}` | `consequential` (confirm) | `sync-or-background`, poll `get_mastery_status` |
| `stop_mastery_campaign` | `la_pluma_stop_mastery_campaign` | `POST /api/agent/operator-mastery/stop` | Body: `{}` | `low-risk-write` | — |
| `retry_mastery_target` | `la_pluma_retry_mastery_target` | `POST /api/agent/operator-mastery/items/{id}/retry` | Path: `id` (req) | `low-risk-write` | — |

### Non-Advertised (Hidden) Contract Endpoints (HTTP Only, Not in MCP `tools/list`)

- Discovery (read-only): `get_manifest` (`GET /api/agent/manifest`), `get_openapi` (`GET /api/agent/openapi.json`).
- Data cache refresh (low-risk-write, `dryRun` + `idem`): `depot_recognition` (`POST /api/agent/actions/depot-recognition`), `operbox_recognition` (`POST /api/agent/actions/operbox-recognition`).
- Admin maintenance (**forbidden unless user explicitly requests**): `update_core` (`POST /api/agent/actions/update-core`, admin-only), `hot_update_resources` (`POST /api/agent/actions/hot-update-resources`, admin-only).

---

## Run States

- **Active**: `accepted`, `waiting`, `running`, `stopping`
- **Terminal**: `succeeded`, `failed`, `stopped`, `interrupted`

---

## Common HTTP Status & Error Recovery

| HTTP | Meaning | Recovery Action |
| --- | --- | --- |
| `400` | Validation error (`AGENT_VALIDATION_*`, malformed JSON, bad enum/path/ADB value) | Inspect `error.code` and `error.details`, fix parameters against this cheatsheet or `/api/agent/manifest`. |
| `401` | Missing or invalid PAT / `LA_PLUMA_TOKEN` / session cookie | Verify `LA_PLUMA_TOKEN` (`lp_...`) is set, active, and not revoked in Settings -> Account Security. |
| `403` | Authenticated user lacks `admin` role (`AGENT_FORBIDDEN`) | Operation is admin-only (config writes, MaaCore updates, log files/clear, notifications). Stop and inform the user. |
| `409` | Execution conflict (another MAA run active, `AGENT_RUN_NOT_CURRENT`, `AGENT_RUN_NOT_STARTED`, or idempotency key reused with different payload) | Poll `get_current_run` to inspect active work; wait or perform targeted `stop_run` if user asks; use a fresh `Idempotency-Key` for a different request. |
| `413` | Request body exceeds 4 MiB limit (`AGENT_REQUEST_BODY_TOO_LARGE`) | Trim oversized payloads (e.g., `taskConfig` / `taskFlow`) below 4 MiB. |
| `422` | Request was syntactically valid, but automation could not complete (e.g., preflight failed, stage/activity unavailable, MAA failure) | Inspect `error.message`, `error.details`, `recent_logs`, or `maa_callback_summary`; resolve game/emulator state before retrying. |
| `503` | Required runtime dependency unavailable (e.g., MaaCore missing, emulator/ADB offline, service not ready) | Check `get_status` (full) and `test_connection` / `discover_devices`; ensure emulator and MaaCore are ready. |
