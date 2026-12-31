<p align="center">
  <img src="screenshots/hero-light.png" alt="La Pluma Mac console in light theme" width="100%">
  <br />
  <img src="screenshots/hero-dark.png" alt="La Pluma Mac console in dark theme" width="100%">
</p>

<h1 align="center">La Pluma</h1>

<p align="center">Self-hosted Arknights automation console (macOS &amp; Windows Desktop · Web / PWA · native iOS · MCP / Skill).</p>

<p align="center"><a href="README.md">中文</a></p>

<p align="center">
  <a href="https://github.com/mps233/La-pluma/releases"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/mps233/La-pluma"></a>
  <a href="https://hub.docker.com/r/miaona/la-pluma"><img alt="Docker Pulls" src="https://img.shields.io/docker/pulls/miaona/la-pluma"></a>
  <a href="https://hub.docker.com/r/miaona/la-pluma"><img alt="Docker Image Size" src="https://img.shields.io/docker/image-size/miaona/la-pluma/latest"></a>
  <a href="https://github.com/mps233/La-pluma/actions/workflows/docker-publish.yml"><img alt="Docker Build and Push" src="https://github.com/mps233/La-pluma/actions/workflows/docker-publish.yml/badge.svg"></a>
  <a href="https://go.dev/"><img alt="Go 1.27+" src="https://img.shields.io/badge/Go-1.27%2B-00ADD8"></a>
  <a href="https://github.com/MaaAssistantArknights/MaaAssistantArknights"><img alt="MaaCore" src="https://img.shields.io/badge/MaaCore-Native-111111"></a>
  <a href="https://awesomemygo.dev/apps/la-pluma"><img alt="Listed on Awesome MyGo" src="https://awesomemygo.dev/badge.svg" height="20"></a>
</p>

## Overview

La Pluma is a self-hosted Arknights automation console powered by a pure-Go resident `MaaCore` worker (no `maa-cli` required), with native macOS/iOS clients and a responsive Web/PWA interface. All configs, run history, and game data stay on your host. Alongside the UI, La Pluma exposes a semantic **Agent API**, a built-in zero-dependency **MCP Server (`/api/mcp` + stdio bridge)**, and a reusable **Agent Skill** so AI assistants can safely inspect status, dry-run plans, and drive automation.

Named after the 5-star Reaper Guard operator La Pluma.

## Highlights

- **Cross-platform native UI** — Native SwiftUI macOS/iOS apps, Windows desktop client, and React Web/PWA sharing a Liquid Glass design, Dynamic Island progress capsule, menu-bar controls, and in-app auto-updates on macOS and Windows.
- **Daily automation & crash recovery** — Composable flows (StartUp, Fight with `HD-N` aliases / smart stages / drop targets / series, Infrast, Recruit, Mall, Awards), multi-time daily schedules, and automatic resume after restarts.
- **Copilots, Roguelike & Reclamation** — Single `prts://` copilots and sets (normal/raid progress, event auto-navigation, box-aware replacement, SSS & Paradox), plus all six Integrated Strategies themes and Reclamation Algorithm.
- **Operator training, mastery & modules** — Unified elite, skill mastery, and module queues synced with Skland and MAA recognition, automatic material/crafting trees, event stage matching, and automated mastery/module mission execution.
- **Live WebRTC preview & focused tools** — Embedded Pion WebRTC + TURN and scrcpy for low-latency 16:9 preview, navigation keys, clipboard sync, plus pixel-art, potential, synthesis, Phantom crown, event/green/yellow/red-ticket store exchange, and Stronghold Protocol tools.
- **Notifications & access control** — Telegram completion reports and remote bot commands, multi-user accounts, session management, and Personal Access Tokens (`lp_...`).
- **AI-native control (MCP · Skill · Agent API)** — 41 advertised actions (including offline OCR compatibility testing) shared across `/api/agent` and `/api/mcp` with safety annotations, `dryRun`, `Idempotency-Key`, `202` polling, and the bundled `.agents/skills/la-pluma/` skill.

<details>
<summary>More screenshots (Mac automation workspace · iOS client)</summary>

<p align="center">
  <img src="screenshots/automation-light.png" alt="Automation workspace in light theme" width="92%">
  <br />
  <img src="screenshots/automation-dark.png" alt="Automation workspace in dark theme" width="92%">
  <br />
  <img src="screenshots/ios-light.png" alt="iOS client in light theme" width="100%">
  <br />
  <img src="screenshots/ios-dark.png" alt="iOS client in dark theme" width="100%">
</p>

</details>

## Quick Start

### 1. macOS / Windows / iOS Apps (Recommended)

Download from [GitHub Releases](https://github.com/mps233/La-pluma/releases):
- **macOS (Apple Silicon)**: `La-Pluma-<version>-macOS-arm64.dmg` (embeds the Go backend & web UI on `127.0.0.1:32123`; install MaaCore on first launch under **Settings → Updates**).
- **Windows (amd64)**: `La-Pluma-<version>-Windows-amd64-Setup.exe` (NSIS installer with silent self-update) or `La-Pluma-<version>-Windows-amd64.zip` (portable bundle with bundled ADB and seed data).
- **iOS**: `LaPluma-iOS-<version>.ipa` (unsigned Release archive for sideloading against your host).

### 2. Docker

```bash
docker run -d \
  --name la-pluma \
  -p 3055:3000 \
  -v /path/to/data:/app/data \
  -e ADB_ADDRESS=192.168.1.10:5555 \
  miaona/la-pluma:latest
```

Open `http://localhost:3055`. The image includes ADB (`/usr/bin/adb`) and auto-installs MaaCore on first run. A `docker-compose.yml` is also included.

### 3. Local Development

Requires **Go 1.27+** and **Node.js 22.12+** (Node is only needed to build the web client):

```bash
git clone https://github.com/mps233/La-pluma.git
cd La-pluma && npm run install:all

# Terminal 1: Go backend (http://localhost:3000)
cd go && go run ./cmd/server

# Terminal 2: Vite client (http://localhost:5173)
npm run dev:client
```

## AI Integration (MCP · Skill · Agent API)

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

### Manual MCP Setup (Streamable HTTP)

```json
{
  "mcpServers": {
    "la-pluma": {
      "url": "http://127.0.0.1:32123/api/mcp",
      "headers": {
        "Authorization": "Bearer lp_your_personal_access_token"
      }
    }
  }
}
```

> Use port `3000` for headless / Docker deployments. See [`docs/AGENT_INTEGRATION.md`](docs/AGENT_INTEGRATION.md) for the **stdio bridge (Claude Desktop), Python CLI helper, full 41-tool catalog, and Agent API reference**.

## Configuration

Connection settings are managed in **Settings → Connection**. Core environment variables:

| Variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | HTTP port | `3000` (`32123` on desktop) |
| `LA_PLUMA_HOST` | Bind address (`0.0.0.0` for LAN access) | `0.0.0.0` headless / `127.0.0.1` desktop |
| `LA_PLUMA_DATA_DIR` | Config, run store, and MAA data directory | `<cwd>/server/data` |
| `LA_PLUMA_TOKEN` | Optional static token (PATs from UI recommended) | empty |
| `ADB_PATH` | ADB executable path | `/opt/homebrew/bin/adb` on macOS, `adb` elsewhere |
| `ADB_ADDRESS` | Default ADB device address | `127.0.0.1:16384` |

<details>
<summary>Advanced environment variables, HTTPS, subpath & WebRTC</summary>

- **HTTPS / Subpath**: Set both `LA_PLUMA_HTTPS_CERT_PATH` and `LA_PLUMA_HTTPS_KEY_PATH` to enable TLS. For subpath hosting, match build-time `VITE_BASE_PATH` with runtime `LA_PLUMA_BASE_PATH`. Reverse proxies must forward `/api`, `/health`, and `/webrtc-signaling` (with WebSocket Upgrade).
- **WebRTC / TURN**: `LA_PLUMA_WEBRTC_TURN_PORT` (default `3478`), `LA_PLUMA_WEBRTC_TURN_PUBLIC_IP`, `LA_PLUMA_WEBRTC_TURN_DISABLED`, `LA_PLUMA_SCRCPY_SERVER_PATH`.
- **Paths & tuning**: `LA_PLUMA_CLIENT_DIST`, `LA_PLUMA_CACHE_DIR`, `MAA_DATA_DIR`, `MAA_CLIENT_TYPE` (`Official`), `LA_PLUMA_MAX_REALTIME_LOGS` (`5000`), `LA_PLUMA_TASK_TIMEOUT_SECONDS` (`1800`), `LA_PLUMA_LONG_TASK_TIMEOUT_SECONDS` (`0`), `LA_PLUMA_BATTLE_OCR`, `LA_PLUMA_ASSET_WEBP_GO`, `TZ` (`Asia/Shanghai`).

</details>

## Documentation

| Document | Contents |
| --- | --- |
| [`docs/AGENT_INTEGRATION.md`](docs/AGENT_INTEGRATION.md) | Full Agent API, MCP (Streamable HTTP / stdio), and Skill guide |
| [`docs/PRODUCT.md`](docs/PRODUCT.md) | Product principles and cross-platform run-state invariants |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Liquid Glass visual, motion, and styling guidelines |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Security boundaries and operational guardrails |
| [`go/README.md`](go/README.md) | Go backend and desktop shell build guide |
| [`AGENTS.md`](AGENTS.md) | Repository rules and verification commands for coding agents |

## License & Acknowledgements

MIT License.

Built with [MAA](https://github.com/MaaAssistantArknights/MaaAssistantArknights), [purego](https://github.com/ebitengine/purego), [La-pluma-next](https://github.com/dongwlin/La-pluma-next), [Pion WebRTC](https://github.com/pion/webrtc), [PenguinStats](https://penguin-stats.io/), and [PRTS](https://prts.maa.plus/).
