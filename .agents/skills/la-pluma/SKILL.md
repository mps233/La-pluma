---
name: la-pluma
description: >-
  Control and inspect Arknights / MAA automation through La Pluma via MCP tools (`la_pluma_*`)
  or the HTTP Agent API. Use when checking sanity, emulator/MAA status, live screenshots, logs,
  current event/activity preflight, operator mastery queues, custom tools, or planning and running
  daily flows and stage farming safely with dry-run confirmation.
---

# La Pluma Automation Skill

Operate Arknights / MAA through a running La Pluma instance with strict resource-safety guardrails.

## 1. Transport & Tool Routing

1. **Prefer MCP tools (`la_pluma_*`)** when a La Pluma MCP server is connected in this environment:
   - Call `la_pluma_<operationId>` directly (e.g., `la_pluma_get_status`, `la_pluma_fight`, `la_pluma_get_screenshot`).
   - Read-only MCP resources are also available: `lapluma://manifest`, `lapluma://status`, `lapluma://runs/current`.
2. **Fallback to the bundled CLI helper** `scripts/la_pluma_ctl.py` (Python 3 stdlib only, zero external deps) or `curl` when MCP is unavailable:
   - Endpoint: `$LA_PLUMA_URL` (default `http://127.0.0.1:3000`).
   - Auth: `$LA_PLUMA_TOKEN` (Personal Access Token `lp_...` preferred, or backend `LA_PLUMA_TOKEN`; `$LA_PLUMA_PAT` is also accepted).
   - Never print, log, or commit token values.

```bash
# Quick examples with bundled helper (relative to this skill directory)
python3 scripts/la_pluma_ctl.py status
python3 scripts/la_pluma_ctl.py current
python3 scripts/la_pluma_ctl.py logs --lines 80
python3 scripts/la_pluma_ctl.py call GET /api/agent/logs/maa-callbacks
python3 scripts/la_pluma_ctl.py call POST /api/agent/actions/fight --json '{"stages":["HD-7"],"dryRun":true}'
python3 scripts/la_pluma_ctl.py poll <runId> --interval 3 --timeout 300
```

## 2. Strict Safety Gate (Non-Negotiable)

Matches `docs/SECURITY.md` and `AGENTS.md`:

- **Tier A — Read-only & safe inspection (call freely)**:
  - `get_status` (default `slim: true`; omit `slim` only when ADB/WebRTC/device probes are needed), `get_current_run`, `get_run`, `recent_logs`, `maa_callback_summary`, `get_screenshot`, `webrtc_status`, `webrtc_devices`, `webrtc_snapshot`, `get_current_activity`, `activity_run_preflight`, `activity_copilot_candidates`, `list_custom_tools`, `get_mastery_preflight`, `list_mastery_candidates`, `get_mastery_operator`, `get_mastery_status`, `test_connection`, `discover_devices`.
- **Tier B — Consequential live actions (ALWAYS dry-run/preflight + confirm first)**:
  - `fight`, `run_daily_flow`, `run_task`, `run_custom_tool`, `start_mastery_campaign`, `resume_mastery_campaign`, `run_current_activity_copilots`, `start_game`.
  - These control a real game account/device and consume limited in-game resources (sanity, medicine, originium, mastery materials).
  - **Required workflow**:
    1. Run `dryRun: true` (for `fight`, `run_daily_flow`, `run_custom_tool`, `start_mastery_campaign`) or preflight (`activity_run_preflight`, `get_mastery_preflight`, `get_status`).
    2. Present the exact plan and resource cost (stages, run counts, medicine, originium stone, tasks, or mastery materials) to the user.
    3. **Wait for explicit user confirmation** in the current turn before executing with `dryRun: false`.
- **Tier C — Admin / destructive maintenance (NEVER invoke unless explicitly requested)**:
  - `update_core`, `hot_update_resources`, config writes/deletes, log clears, and external notification tests (`test-notification-channel`).

## 3. Execution, Idempotency & Polling Workflow

- **Idempotency-Key**: Always pass an `Idempotency-Key` header (or MCP `idempotencyKey` param, `1–128` chars matching `^[A-Za-z0-9][A-Za-z0-9._~:-]{0,127}$`) when retrying run-producing actions:
  `fight`, `run_daily_flow`, `start_game`, `run_task`, `run_custom_tool`, `run_current_activity_copilots`.
  - Replays reuse the original run (indicated by `Idempotency-Replayed: true`). Keys persist across restarts for up to 24h (500-terminal-run cap); active runs interrupted by a restart become `interrupted` and do not auto-resume.
- **Handling `202 Accepted` (background runs)**:
  - Async actions return `202` with `Location` header, `X-La-Pluma-Run-Id`, and `data.runId` / `data.pollUrl`.
  - Poll `get_run` (`GET /api/agent/runs/{runId}` or `la_pluma_ctl.py poll <runId>`) or `get_current_run` until a terminal state: `succeeded`, `failed`, `stopped`, or `interrupted`.
  - **Note**: Multi-stage `fight` requests (`len(stages) > 1`) always wait for completion even if `waitForCompletion: false` is passed.
- **Safe targeted stopping**:
  - Prefer `stop_run` (`POST /api/agent/runs/{runId}/stop`) or `stop_task` (`POST /api/agent/actions/stop`) with `{"runId": "<uuid>"}` so you never accidentally terminate a different run.

## 4. Common Recipes

### Check Sanity & Runtime Status
1. Call `get_status` with `{"slim": true}` (fast; skips ADB/WebRTC probes) and `maa_callback_summary` (returns latest sanity reading + recent callbacks).
2. If device connectivity is suspect, call `get_status` with `slim: false` or `test_connection`.

### Inspect Emulator Screen
- Call `get_screenshot`. Via MCP (`la_pluma_get_screenshot`), La Pluma returns a native PNG image block directly; via HTTP, `data.image` contains base64 PNG with dimensions and timestamp.

### Run Daily Flow Safely
1. Preview: `run_daily_flow` with `{"dryRun": true}`.
2. Summarize the planned steps/tasks to the user and ask for confirmation.
3. On confirmation, call `run_daily_flow` with `{"dryRun": false}` + `Idempotency-Key`, then poll `get_run` with the returned `runId`.

### Farm a Stage (Including `HD-N` Activity Alias)
- La Pluma resolves `HD-N` (e.g., `HD-7`) automatically to the current event's Nth stage.
1. Preview: `fight` with `{"stages": ["HD-7"], "medicine": 0, "stone": 0, "dryRun": true}` (or per-stage counts: `[{"stage": "CE-6", "times": 3}]`).
2. Confirm exact stages, times, medicine, originium stone, and drop targets with the user.
3. Execute with `dryRun: false` + `Idempotency-Key`. For single-stage async runs, pass `waitForCompletion: false` and poll `get_run`.

### Current Activity Preflight & Copilots
1. Inspect `get_current_activity`, then `activity_run_preflight` (checks home-screen navigation reliability) and `activity_copilot_candidates`.
2. Report readiness and candidate plan; only call `run_current_activity_copilots` (with `Idempotency-Key`) after explicit confirmation and when preflight passes.

### Manage Operator Mastery Queue
1. Inspect `get_mastery_preflight`, `get_mastery_status`, and `list_mastery_candidates` (`status: "eligible"`). Check material gap via `get_mastery_operator`.
2. Queue edits (`add_mastery_targets`, `update_mastery_target`, `remove_mastery_target`, `reorder_mastery_targets`, `update_mastery_settings`) do **not** start in-game training.
3. Before starting, preview with `start_mastery_campaign` (`{"dryRun": true}`), confirm material cost and multi-hour lock with the user, then start and monitor with `get_mastery_status`.

### Run a Custom Tool
1. Call `list_custom_tools` to inspect allowed `toolId` values (`pixel-paint`, `auto-raise-potential`, `material-synthesis`, `cursed-relic`, `event-shop-blacklist`) and params.
2. Preview with `run_custom_tool` (`dryRun: true`), get confirmation, then execute with `dryRun: false` + `Idempotency-Key`.

## 5. Reference

See [references/api-cheatsheet.md](references/api-cheatsheet.md) for the complete 40-operation table, auth setup, run states, and HTTP error recovery.
