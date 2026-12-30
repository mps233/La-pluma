<p align="center">
  <img src="screenshots/hero-light.png" alt="La Pluma Mac console in the light theme" width="100%">
  <br />
  <img src="screenshots/hero-dark.png" alt="La Pluma Mac console in the dark theme" width="100%">
</p>

<h1 align="center">La Pluma</h1>

<p align="center">A local automation console for Arknights (macOS Desktop · Web / PWA · Native iOS App).</p>

<p align="center"><a href="README.md">中文</a></p>

<p align="center">
  <a href="https://hub.docker.com/r/miaona/la-pluma"><img alt="Docker Pulls" src="https://img.shields.io/docker/pulls/miaona/la-pluma"></a>
  <a href="https://hub.docker.com/r/miaona/la-pluma"><img alt="Docker Image Size" src="https://img.shields.io/docker/image-size/miaona/la-pluma/latest"></a>
  <a href="https://github.com/mps233/La-pluma/actions/workflows/docker-publish.yml"><img alt="Docker Build and Push" src="https://github.com/mps233/La-pluma/actions/workflows/docker-publish.yml/badge.svg"></a>
  <a href="https://go.dev/"><img alt="Go 1.27+" src="https://img.shields.io/badge/Go-1.27%2B-00ADD8"></a>
  <a href="https://react.dev/"><img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB"></a>
  <a href="https://github.com/MaaAssistantArknights/MaaAssistantArknights"><img alt="MaaCore" src="https://img.shields.io/badge/MaaCore-Native-111111"></a>
  <a href="https://awesomemygo.dev/apps/la-pluma"><img alt="Listed on Awesome MyGo" src="https://awesomemygo.dev/badge.svg"></a>
</p>

## Overview

La Pluma is a self-hosted automation console for Arknights with a macOS desktop shell, a responsive Web / PWA client, and a native SwiftUI iOS app. It loads `MaaCore` directly from pure Go (via a warm resident worker process with no `maa-cli` dependency) alongside ADB and a Pion WebRTC live preview: compose a daily task flow, run copilot plans and roguelike runs, manage elite promotion and automatic skill mastery queues, schedule routines, and watch or control the emulator from desktop or mobile. Configuration, run history, drop records and operator data stay on the machine that runs the server.

Beyond the UI, `/api/agent` exposes the same capabilities as a semantic manifest and OpenAPI surface, so scripts and AI agents can discover actions, read status, dry-run a plan and follow a run to its terminal state.

The project is named after La Pluma, the five-star Guard in Arknights.

## Features

### Console

- **Today at a glance** — live Skland sanity wave card with recovery ETA, current event with a remaining-time progress bar, today's open resource and chip stages, the current run and last result, training queue, today's drops, and ADB device health (CPU, memory, `/data` disk, battery temperature).
- **One-click routine** — run the saved daily flow from the dashboard, or prepare a matching copilot plan for the current event without starting combat.
- **Optional preview** — keep the preview off, capture single-frame snapshots, or open a live WebRTC view with quality presets, Android navigation controls, emulator clipboard sync and landscape fullscreen. Snapshot mode falls back to ADB screenshots, and the console keeps its last successful data when a refresh fails.
- **Multi-platform native experience** — macOS desktop shell with workspace search, a native menu-bar tray status panel, and one-click in-place auto-updates (which can also be triggered remotely from the mobile PWA or iOS app); responsive Web / PWA shell and native SwiftUI iOS client sharing a Liquid Glass visual language across light, dark and system themes.
- **Live activity island** — a Dynamic Island-style pill in the navbar ([islandcn](https://islandcn.dev)) reports what is running: the automation run with its ring and current step, active skill mastery campaigns, MAA component updates with elapsed time, and the account's sanity regenerating. It expands on long-press for details, surfaces a failed run or update, and is a desktop/tablet surface only: phones keep the workspace title and do not render the island.
- **Operator growth** — plan elite-promotion materials and, in the same 养成 workspace, queue operator skills with a current/target mastery level. The server scheduler starts one OperProgress level at a time, keeps queue state across browser sessions, and can automatically sync missing mastery materials into the daily flow's smart stages (resolving active event stages when available) so targets resume automatically once Skland or depot sync confirms materials are ready. While a campaign runs, the navbar activity island shows the current operator, confirmed-level progress and next check.

### Daily automation

- **Composable flow** — Start Game, Fight, Infrastructure, Auto Recruit, Credit Store, Awards and Close Game. Reorder by drag or keyboard, enable individual tasks, add another instance from the picker, undo deletions, and let the flow auto-save.
- **Fight planning** — multiple stages with per-stage run counts (preserving `--series` alongside `--times`), pinned stages, smart stages generated from the training queue, sanity medicine and expiring medicine, originium, series `-1` to `10`, drop targets, drop server and report upload.
- **Runtime awareness** — resource stages are skipped on closed days, later stages stop when sanity runs out, current event codes replace `HD-N`, and Annihilation is treated as a skip when its entry is unavailable. Expiring-medicine days, a drop server or series 7–10 switch to a dynamic MAA task, where these per-stage checks no longer apply.
- **Per-task options** — base shift modes with facility and drone settings, recruit star/tag/time rules, credit-store priority and blacklist, seven award categories, and an optional depot scan before closing the game.
- **Scheduling** — up to six daily times per flow, each enabled separately, and restored after a restart. Only one flow runs at a time.
- **Run feedback** — live execution summary in the Automation workspace sharing one canonical run snapshot and step progress with the dashboard, activity island and macOS tray panel; stop by `runId`, per-task success/failure/skip counts, and expandable drops, reports, errors and warnings. Ordinary task failures continue the flow; a Start Game failure that exhausts its retries ends it.
- **Resume after a restart** — a scheduled flow cut off by a server or desktop restart continues from its first unfinished top-level task under a new linked Run. Completed tasks are kept, the task that was in flight runs again from its start, and flows the user stopped are not resumed.

### Combat

- **Copilot and copilot sets** — single plans use `prts://<id>`, sets use `prts://s<id>`. Search by link or stage name and preview the stage, squad and recommendation before running.
- **Set progress** — select stages, persist completed stages separately for normal and challenge mode, resume from the next stage, or reset progress.
- **Modes and options** — normal, challenge or both; preset squads are normal-only. Options include loop count, squad 1–4, trust fill, sanity medicine, ignoring level/skill requirements, support mode and a named support operator.
- **Execution feedback** — per-stage status, progress, kill count from battle OCR and elapsed time. Sets can run continuously or pause after each stage; a manual session survives a page refresh.
- **Automatic event navigation and substitution** — ordinary event stages and EX/special stages whose chapter is present in the game data restart the game, open the event and select those stages first, so they can start from a closed game. Each selected copilot is checked against the local operator box; an incompatible stage is replaced by a compatible copilot for the same stage from PRTS, and a stage with no candidate is skipped and left pending while the rest continue. Chapter names come from the game data, so new events only need a data refresh, not code changes.
- **Current event** — discover the best matching set or per-stage fallback, validate MAA navigation resources, filter candidates against the local operator box, and track completion on the dashboard. A plan with two or more missing operators is skipped; a single missing operator can be covered when the support mode allows it.
- **SSS and Paradox Simulation** — run one SSS plan with a loop count, or search Paradox plans by operator with popularity and recommended results.

### Roguelike and Reclamation

- **Six Integrated Strategies themes** — Phantom, Mizuki, Sami, Sarkaz, JieGarden and Blackflow, plus a custom theme code.
- **Theme-aware modes** — score and ingot farming, first-floor reset, monthly squad and deep investigation, with additional modes for Sami, Sarkaz, JieGarden and Blackflow. The mode list follows the selected theme.
- **Starting lineup and strategy** — theme-specific squads and role groups, up to three starting operators with support per slot, difficulty, run count, stop conditions, investment options and theme-specific settings.
- **Reclamation Algorithm** — Tales Within the Sand and Restart Anchor with RA-1, RA-15 and RA-4 modes and their own parameters.
- **Draft-safe editing** — settings save after a short debounce, fall back to a local draft when the server is unavailable, and a running task is restored and polled every two seconds.

### Operators, depot and drops

- **Operator box** — run MAA OperBox recognition and keep owned/all counts, collection rate, elite, level and potential. Filter by ownership, rarity, class, elite and potential; Amiya's three forms count as one owned operator.
- **Depot** — run Depot recognition, see totals and category summaries, and browse the full inventory with icons and quantities.
- **Training plans** — build an elite-promotion and skill-mastery queue (deducting shared depot stock sequentially across queued operators), inspect material gaps, synthesis trees and activity-aware farming plans (prioritizing open event stages and pruning closed stages), and automatically sync smart stages to the daily flow when the queue changes.
- **Drop records** — 3, 7, 14 or 30 day windows with total and average sanity, battle count, medicine, originium, top materials and per-stage details.
- **Material data** — refresh the local material, formula and operator-material JSON from the public ArknightsGameData repository when game data changes; training plans read MaaResource item data separately.

### Custom tools

- **Five focused tools** — pixel-art filling, automatic potential upgrades, missing-material synthesis, Phantom crown farming and event-shop exchange.
- **Pixel editor** — a 24×24 grid with colors 0–39, drag filling, per-cell delay and a confirmed clear.
- **Check before running** — parameter check returns the plan without starting MAA. A real run starts immediately and changes game or account state.

### Notifications and remote control

- **Telegram completion reports** — off by default. Turn on the channel, save a bot token and chat ID, and receive a summary with per-task results, drops, reports, warnings, skips and failures. A screenshot is attached only when the flow ran the Awards step; images over 10 MB or failed image sends fall back to text.
- **Bot commands** — `/status`, `/screenshot`, `/startup`, `/closedown`, `/fight`, `/roguelike`, `/copilot`, `/stop`, `/run` for saved flows, direct `prts://` links, and Chinese keyword aliases. Only the configured chat or user IDs are accepted.
- **Local secrets** — the bot token and chat ID are stored in the local notification config. The desktop app generates and persists an access token (change or copy it under Settings → Access token); set `LA_PLUMA_TOKEN` to override it, and keep the console off untrusted networks when it is reachable beyond localhost.

### Agent API, MCP & Skill

- **Discoverable surface (Agent API)** — `/api/agent/manifest` and `/api/agent/openapi.json` are generated from one registry. The manifest advertises 40 public actions with risk, dry-run, polling and stop metadata; supports session cookie + CSRF, Personal Access Tokens (`lp_...`) and `LA_PLUMA_TOKEN`, with admin role guards on host-level operations.
- **Native MCP Server** — built-in, zero-dependency MCP Streamable HTTP endpoint at `/api/mcp` dynamically exposing all 40 advertised actions as `la_pluma_*` tools (with `readOnlyHint` / `destructiveHint` / `idempotentHint` annotations and MCP `image` blocks for screenshots) plus 3 read-only resources (`lapluma://manifest`, `lapluma://status`, `lapluma://runs/current`), paired with a zero-dependency stdio bridge (`go/cmd/mcp`) for stdio-only clients such as Claude Desktop.
- **Agent Skill** — ships `.agents/skills/la-pluma/` (`SKILL.md`, 40-action cheatsheet, and stdlib-only Python helper `la_pluma_ctl.py`) that prefers MCP tools when connected, falls back to CLI/HTTP otherwise, and enforces dry-run + explicit confirmation before consequential runs.
- **Tracked runs & safe execution** — consequential actions return `runId`, `run`, `pollUrl` and `stopUrl`; background work returns HTTP 202 with a `Location` header; `dryRun` returns the plan without starting MAA; `Idempotency-Key` replays the original run; the shared MAA lease returns HTTP 409 when busy.

### Interface and deployment

- **Stack** — React 19, TypeScript, Vite, Tailwind CSS, Framer Motion and Zustand on the client; Go 1.27 with `net/http`, Pion WebRTC and an embedded TURN server on the backend; native SwiftUI and Metal WebRTC on iOS.
- **Deployment** — a single Go binary, macOS desktop app, or the multi-arch Docker image (`linux/amd64`, `linux/arm64`), optional HTTPS, and subpath hosting.
- **PWA** — installable on HTTPS or localhost, with an offline UI shell. Automation and device control always require the backend.
- **Language** — the interface is currently in Chinese.

## Screenshots

### Mac Desktop · Automation Workspace

<p align="center">
  <img src="screenshots/automation-light.png" alt="Automation workspace in the light theme" width="92%">
  <br />
  <img src="screenshots/automation-dark.png" alt="Automation workspace in the dark theme" width="92%">
  <br />
  <em>The automation workspace in light and dark themes</em>
</p>

### Native iOS App

<p align="center">
  <img src="screenshots/ios-light.png" alt="iOS dashboard, automation and combat screens in the light theme" width="100%">
  <br />
  <img src="screenshots/ios-dark.png" alt="iOS dashboard, automation and combat screens in the dark theme" width="100%">
  <br />
  <em>Native iOS dashboard, automation flow and copilot sets in light and dark themes</em>
</p>

## Quick start

### Requirements

- **Go 1.27+** — builds the backend and the MyGo desktop shell.
- **Node.js 22.12+** — only for the React client build and tests; the running server does not use Node.
- **MaaCore** — no `maa-cli` needed; install or update MaaCore and game resources directly from **Config → Updates** (Docker containers automatically run `--install-core` on first start).
- **ADB** — a system install or the copy bundled with your emulator. Point **Config → Connection** at it; the default path is the macOS Homebrew location.
- **Host** — macOS, Linux or Docker.

### Run locally

```bash
git clone https://github.com/mps233/La-pluma.git
cd La-pluma
npm run install:all

# Terminal 1: Go backend on http://localhost:3000
cd go && go run ./cmd/server

# Terminal 2: Vite client on http://localhost:5173
cd .. && npm run dev:client
```

Open http://localhost:5173. Vite proxies `/api` and `/webrtc-signaling` to the Go server on port 3000.

For a production build served by the Go backend:

```bash
npm run build
cd go
LA_PLUMA_CLIENT_DIST=../client/dist go run ./cmd/server
```

### Run with Docker

```bash
docker pull miaona/la-pluma:latest

docker run -d \
  --name la-pluma \
  -p 3055:3000 \
  -v /path/to/data:/app/data \
  -e ADB_PATH=/usr/bin/adb \
  -e ADB_ADDRESS=192.168.1.10:5555 \
  miaona/la-pluma:latest
```

Open http://localhost:3055. `ADB_ADDRESS` must point at the host or emulator from inside the container; with the default bridge network, `127.0.0.1` refers to the container itself. The image already installs ADB at `/usr/bin/adb` and sets `ADB_PATH` to it; override the variable only when ADB lives elsewhere in the image. The Go image is built from `go/Dockerfile`.

The image installs MaaCore on first start when it is missing. `docker-compose.yml` is also included; edit its host paths and ADB address before running `docker compose up -d` (the image supplies `ADB_PATH`).

## Configuration

Connection settings live in **Config → Connection**: ADB path and address, client type, touch mode, auto-reconnect and connection presets. **Find emulator** scans ADB and common local ports.

Key environment variables:

| Variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | HTTP port | `3000` |
| `LA_PLUMA_MAX_REALTIME_LOGS` | Realtime log in-memory buffer size (100–1000000; latest 1000 entries persist across restarts) | `5000` |
| `LA_PLUMA_HOST` | Listen address (headless; the desktop app also honors it, default `127.0.0.1` — set `0.0.0.0` for LAN access) | `0.0.0.0` headless / `127.0.0.1` desktop |
| `LA_PLUMA_DATA_DIR` | Config, run store and MAA task files | `<working-dir>/server/data` |
| `LA_PLUMA_CLIENT_DIST` | Built React client | `<working-dir>/client/dist` |
| `LA_PLUMA_TOKEN` | Require a bearer token or `X-La-Pluma-Token` on `/api` and the WebRTC ticket endpoint (headless; overrides the desktop token) | empty: auth off for headless, persisted desktop token for the app |
| `LA_PLUMA_BASE_PATH` | Runtime mount path; must match the build-time `VITE_BASE_PATH` | `/` |
| `LA_PLUMA_HTTPS_CERT_PATH` | Certificate chain; set together with the key | empty, HTTP |
| `LA_PLUMA_HTTPS_KEY_PATH` | Private key; set together with the chain | empty, HTTP |
| `ADB_PATH` | ADB executable | platform default (`/opt/homebrew/bin/adb` on macOS, `adb` elsewhere) |
| `ADB_ADDRESS` | Default ADB device address | `127.0.0.1:16384` |
| `LA_PLUMA_WEBRTC_TURN_PORT` | Embedded TURN/STUN UDP port | `3478` |
| `LA_PLUMA_WEBRTC_TURN_PUBLIC_IP` | Relay address advertised to browsers | detected LAN IPv4 |
| `LA_PLUMA_WEBRTC_TURN_USERNAME` / `..._PASSWORD` | TURN credentials | `la-pluma` / generated |
| `LA_PLUMA_WEBRTC_TURN_DISABLED` | Disable the embedded TURN server | unset |

Advanced and integration variables:

| Variable | Purpose | Default |
| --- | --- | --- |
| `LA_PLUMA_CACHE_DIR` | Cache root for assets and conversions | platform cache directory |
| `MAA_DATA_DIR` / `MAA_STATE_DIR` / `MAA_CACHE_DIR` | Override MaaCore data, state and cache roots | unified under `<LA_PLUMA_DATA_DIR>/maa/` |
| `MAA_CLIENT_TYPE` | Default client type for new connections | `Official` |
| `LA_PLUMA_SCRCPY_SERVER_PATH` | scrcpy-server jar path | bundled `go/resources/scrcpy-server` |
| `LA_PLUMA_SCRCPY_SERVER_VERSION` | scrcpy server protocol version | `5.2` |
| `LA_PLUMA_WEBRTC_DEVICE_ID` | Device id the preview negotiates | `mumu-la-pluma` |
| `LA_PLUMA_ASSET_WEBP_GO` | Set `0` to serve original PNGs instead of WebP | enabled |
| `LA_PLUMA_ASSET_WEBP_CONCURRENCY` | Parallel WebP encoders (clamped to 16) | `4` |
| `LA_PLUMA_BATTLE_OCR` | Battle-progress OCR sampling; `0` disables | enabled |
| `LA_PLUMA_BATTLE_OCR_INTERVAL_MS` | Battle OCR interval (2–60 s) | `5000` |
| `LA_PLUMA_MASTERY_TICK_MS` | Mastery scheduler tick | `60000` |
| `LA_PLUMA_DROP_STATS_TTL_MS` | Drop-statistics cache TTL | `30000` |
| `LA_PLUMA_TASK_TIMEOUT_SECONDS` | Default timeout in seconds for ordinary single MAA tasks (`0` disables) | `1800` |
| `LA_PLUMA_LONG_TASK_TIMEOUT_SECONDS` | Timeout in seconds for long-running tasks such as Roguelike/Reclamation (`0` disables) | `0` |
| `LA_PLUMA_UPDATE_REPO` | GitHub repository checked for app updates | `mps233/La-pluma` |
| `TZ` | Business timezone fallback for drop dates | `Asia/Shanghai` |
| `DOCKER_ENV` | Marks a container when `/.dockerenv` is unavailable | unset |
| `VITE_API_TARGET` | Vite dev-server proxy target | `http://localhost:3000` |

<details>
<summary>HTTPS, subpath hosting and WebRTC notes</summary>

**HTTPS.** Set both `LA_PLUMA_HTTPS_CERT_PATH` and `LA_PLUMA_HTTPS_KEY_PATH` to start the server over HTTPS; setting only one aborts startup. PWA installation and offline caching require HTTPS or `localhost`. If TLS terminates at a reverse proxy, forward `/api`, `/health` and `/webrtc-signaling`, including the WebSocket upgrade for the last one.

**Subpath.** Build with `VITE_BASE_PATH=/la-pluma/` and run with `LA_PLUMA_BASE_PATH=/la-pluma/`. Docker accepts the build argument `VITE_BASE_PATH`. The API, health check and signaling gateway stay at the origin root.

**WebRTC.** Browser preview uses the same-origin `/webrtc-signaling` gateway, so the upstream admin credential stays in the backend. The signaling ticket is single-use and expires after 15 seconds. Component install and upgrade download a GitHub release, verify its SHA256, preserve `data/` and `certs/`, and back up the previous directory. Stop the service before installing. Device agents older than `v0.4.3` are reported as outdated.

</details>

## Usage

1. Configure the emulator connection in **Config**.
2. Add tasks to the flow in **Automation**, then run it once or add daily times.
3. Use **Combat** for copilot plans and **Roguelike** for Integrated Strategies or Reclamation.
4. Watch progress in **Logs**, or keep **Console** open for status, drops and the optional preview.

### Agent API

```bash
# Discover actions and read a compact status
curl http://localhost:3000/api/agent/manifest
curl http://localhost:3000/api/agent/status

# Check a fight plan without starting MAA
curl -X POST http://localhost:3000/api/agent/actions/fight \
  -H 'Content-Type: application/json' \
  -d '{"stages":[{"stage":"1-7","times":3}],"dryRun":true}'

# Run the saved daily flow with idempotency
curl -X POST http://localhost:3000/api/agent/actions/run-daily-flow \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: daily-flow-20261104-01' \
  -d '{}'

# Poll the current run, then stop a specific run when needed
curl 'http://localhost:3000/api/agent/runs/current?lines=80'
curl -X POST http://localhost:3000/api/agent/runs/<runId>/stop
```

When user accounts or `LA_PLUMA_TOKEN` are enabled, create a Personal Access Token (`lp_...`) in **Settings → Account Security → Personal Access Tokens** and send `Authorization: Bearer <token>` or `X-La-Pluma-Token`. `/health` and the read-only `/api/maa-assets` image routes stay public so the UI can load item and avatar images.

### One-Click Prompt: Teach Your AI to Install & Use La Pluma

Create a Personal Access Token (`lp_...`) under **Settings → Account Security → Personal Access Tokens**, click **Copy** on the block below, replace the URL and token, and paste it straight to Claude Code, Cursor, Antigravity, Codex, or another AI agent:

```text
Please set up La Pluma's Skill and MCP integration so I can control my Arknights / MAA automation in natural language:

- La Pluma URL: http://127.0.0.1:32123 (use http://127.0.0.1:3000 for headless/Docker)
- Personal Access Token (PAT): lp_replace_with_your_token

Steps:
1. Install the La Pluma Skill: get `.agents/skills/la-pluma` from https://github.com/mps233/La-pluma (or symlink from the local checkout) into `~/.agents/skills/la-pluma` (and `~/.claude/skills/la-pluma` if using Claude Code), then read its `SKILL.md`.
2. Configure the MCP Server:
   - If this client supports Streamable HTTP MCP, register `la-pluma` at `<La Pluma URL>/api/mcp` with header `Authorization: Bearer <PAT>`.
   - If this client only supports stdio MCP, build `cd go && go build -o /usr/local/bin/la-pluma-mcp ./cmd/mcp` and register it with `LA_PLUMA_URL` and `LA_PLUMA_TOKEN`.
   - If MCP is unavailable, set `LA_PLUMA_URL` and `LA_PLUMA_TOKEN` and use the bundled `scripts/la_pluma_ctl.py` helper from the skill.
3. Read-only verification: call `la_pluma_get_status` (`slim: true`) or `GET /api/agent/status?slim=true` and report server health, MAA version, and current task state.
4. Safety rule: before running any consequential action (combat, spending sanity/medicine/originium/materials, daily flow, activity copilots, or mastery campaigns), ALWAYS run `dryRun: true` or preflight first, summarize the plan, and wait for my explicit confirmation.
```

Example prompts once connected:

```text
Use la-pluma to check emulator status, current sanity, today's open resource stages, and current event preflight.
```

```text
Use la-pluma to dry-run my saved daily flow first, summarize the steps, and wait for my confirmation before executing.
```

### MCP Integration (Claude Desktop / Cursor / Claude Code)

La Pluma natively serves an MCP Streamable HTTP endpoint at `/api/mcp` behind the same authentication and RBAC layer (macOS desktop defaults to port `32123`; headless / Docker defaults to `3000`), dynamically exposing all 40 `la_pluma_*` tools and 3 read-only resources:

**Option A: Streamable HTTP (recommended for Cursor / Claude Code / modern MCP clients)**

```json
{
  "mcpServers": {
    "la-pluma": {
      "url": "http://127.0.0.1:3000/api/mcp",
      "headers": {
        "Authorization": "Bearer lp_your_personal_access_token"
      }
    }
  }
}
```

**Option B: stdio bridge (for Claude Desktop and stdio-only MCP clients)**

Build the zero-dependency stdio bridge binary:

```bash
cd go && go build -o /usr/local/bin/la-pluma-mcp ./cmd/mcp
```

Configure your MCP client:

```json
{
  "mcpServers": {
    "la-pluma": {
      "command": "/usr/local/bin/la-pluma-mcp",
      "env": {
        "LA_PLUMA_URL": "http://127.0.0.1:3000",
        "LA_PLUMA_TOKEN": "lp_your_personal_access_token"
      }
    }
  }
}
```

### Agent Skill

The repository bundles a ready-to-use `la-pluma` skill at `.agents/skills/la-pluma/`:

```bash
# Install globally for Antigravity / Codex / generic agents
mkdir -p ~/.agents/skills
ln -s "$(pwd)/.agents/skills/la-pluma" ~/.agents/skills/la-pluma

# Install globally for Claude Code
mkdir -p ~/.claude/skills
ln -s "$(pwd)/.agents/skills/la-pluma" ~/.claude/skills/la-pluma
```

When MCP is not connected, the skill falls back to the stdlib-only Python helper:

```bash
export LA_PLUMA_URL="http://127.0.0.1:3000"
export LA_PLUMA_TOKEN="lp_your_personal_access_token"

python3 .agents/skills/la-pluma/scripts/la_pluma_ctl.py status
python3 .agents/skills/la-pluma/scripts/la_pluma_ctl.py call POST /api/agent/actions/fight \
  --json '{"stages":[{"stage":"1-7","times":2}],"dryRun":true}'
```

See [`docs/AGENT_INTEGRATION.md`](docs/AGENT_INTEGRATION.md) for the full MCP/Skill setup guide, tool catalog, and safety rules.

The Go asset routes negotiate WebP automatically when the client sends `Accept: image/webp`: item icons use lossless WebP, avatars use lossy WebP at Q90 with alpha preserved. Conversions are cached in memory and on disk (`LA_PLUMA_CACHE_DIR/webp`), and any encoding failure falls back to the original PNG. Set `LA_PLUMA_ASSET_WEBP_GO=0` to disable WebP for a deployment.

## Project structure

```text
La-pluma/
├─ client/                 React + TypeScript + Vite frontend
│  ├─ src/components/      Dashboard, automation, combat, roguelike, training, data, tools
│  ├─ src/components/islandcn/  Activity island content kit (islandcn)
│  ├─ src/lib/island/      Activity island engine (islandcn)
│  ├─ src/hooks/           Backend, run, preview, sanity and update monitors
│  ├─ src/services/api.ts  /api/agent client
│  ├─ src/state/           Zustand stores
│  └─ public/              PWA icons and logo
├─ go/                     Go backend and MyGo desktop shell
│  ├─ cmd/server/          headless HTTP server
│  ├─ cmd/mcp/             zero-dependency MCP stdio-to-HTTP bridge
│  ├─ main.go              MyGo desktop entry
│  ├─ internal/app/        MAA, scheduler, runs, WebRTC, training, notifications
│  ├─ internal/infra/      ADB, MAA, scrcpy and WebRTC adapters
│  └─ internal/transport/  HTTP, Agent API, MCP server and signaling
├─ .agents/skills/la-pluma/  La Pluma control skill and Python helper script
├─ ios/                    Native SwiftUI iOS / macOS client
├─ screenshots/            README images
├─ docs/                   Product, design, security principles and AI integration guide
├─ go/Dockerfile
├─ docker-compose.yml
└─ package.json            client build/test scripts only
```

## Documentation

| Document | Contents |
| --- | --- |
| `README.md` | Chinese overview, setup, deployment and Agent API (default) |
| `README.en.md` | English version (this file) |
| `AGENTS.md` | Repository rules and verification commands for coding agents |
| `docs/PRODUCT.md` | Product principles and cross-platform run-state invariants |
| `docs/DESIGN.md` | Liquid Glass visual, motion and CSS boundary guidelines |
| `docs/SECURITY.md` | Security invariants and operational safety guardrails |
| `docs/AGENT_INTEGRATION.md` | Agent API, MCP (Streamable HTTP / stdio) and Skill integration guide |
| `go/README.md` | Go backend, MyGo desktop shell build and verification guide |

## License

MIT License.

## Acknowledgements

- [MAA (MaaAssistantArknights)](https://github.com/MaaAssistantArknights/MaaAssistantArknights) — the automation engine (`MaaCore` and `MaaResource`).
- [purego](https://github.com/ebitengine/purego) — CGO-free native dynamic library bindings used to load `MaaCore` directly from Go.
- [La-pluma-next](https://github.com/dongwlin/La-pluma-next) — inspired La Pluma's move away from `maa-cli` toward direct `MaaCore` integration.
- [Pion WebRTC](https://github.com/pion/webrtc) — browser preview transport; scrcpy provides the device stream.
- [PenguinStats](https://penguin-stats.io/) and [PRTS](https://prts.maa.plus/) — drop data and copilot plans.
