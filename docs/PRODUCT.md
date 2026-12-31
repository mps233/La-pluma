# La Pluma Product Principles

La Pluma is a cross-platform control surface for **MaaCore** (Arknights automation), built with:
- **Go 1.27+ backend & desktop helper** (`go/`) — single binary serving HTTP/Agent APIs, native MCP server (`/api/mcp` + `cmd/mcp` stdio bridge), WebSocket/WebRTC scrcpy preview, task orchestration, and macOS / Windows desktop self-update & helper lifecycle.
- **React 19 / TypeScript / Vite Web & Mobile PWA** (`client/`) — unified responsive shell (desktop sidebar + mobile floating Liquid Glass dock).
- **Native SwiftUI macOS & iOS clients + `LaPlumaCore` Swift package** (`ios/`) — native Apple experience sharing the same backend contract.

## Core Product Invariants

1. **Single Source of Truth for Run State**
   - Current running status, step index (`N/M`), elapsed time, recent execution history, dashboard hero/status card, floating status indicator, macOS tray panel, and iOS client MUST read from the same canonical backend run snapshot/event model.
   - Never fabricate or diverge step progress, completion badges, or "no recent runs" empty states across surfaces. While a flow is actively running, never mark it "已完成"; distinguish clearly between `running`, `completed`, `failed`, `stopped`, and `idle`.

2. **Real-Device & Account Safety First**
   - Every destructive or resource-consuming action (starting combat, consuming sanity/medicine/originium, pushing notifications, updating MaaCore or game resources, deleting configs) must require explicit user intent.
   - Automation schedules, chained combat repeats, and recovery flows must preserve user configuration and fail safely rather than retrying blindly.

3. **Zero-Friction Daily Loop**
   - The primary journey is: check sanity & daily/weekly status at a glance → run or monitor today's task flow → inspect live scrcpy preview if needed → review drops/training progress.
   - Secondary workflows (copilot/paradox/SSS, roguelike, mastery & module training, depot/statistics, logs, config, account security, app updates) must stay accessible without cluttering the primary dashboard.

4. **Cross-Platform Parity & Reuse**
   - Prefer reusing shared components, status formatters, and backend DTOs over duplicating ad-hoc implementations per page or platform.
   - When adding a user-facing capability (e.g., status cards, app update trigger, task flow controls), evaluate whether Web desktop, Mobile PWA, macOS tray, and iOS should stay in sync.

5. **Seamless In-App Updates**
   - Desktop app updates should be one-click, self-replacing, and restart cleanly without forcing users to manually drag `.app` bundles into `/Applications`.
   - Version resolution must always check the latest eligible GitHub release rather than stepping sequentially one minor release at a time.
