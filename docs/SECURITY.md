# La Pluma Security & Operational Safety Principles

La Pluma is a **public repository** whose runtime controls real game accounts, Android/emulator devices, local host files, and desktop updates.

## Operational Guardrails (Non-Negotiable)

Unless the user **explicitly** requests the specific action in the current turn, never:
1. Trigger real combat, start automation runs, or consume in-game sanity, medicine, or originium.
2. Send external notifications (webhook, email, PushPlus, Bark, etc.).
3. Update MAA Core, MAA CLI, or game resources on the host.
4. Delete or overwrite user configuration files under `data/`.
5. Run network data-generation or scraping scripts that mutate repository data files.
6. Commit, push, force-push, or modify `.github/` workflows (`.github/` publishes public Docker images and releases).
7. Discard or revert unrelated dirty worktree changes.

## Secrets & Sensitive Data Hygiene

- **Never commit, log, or paste** contents from `data/`, `.env*`, Skland tokens/cookies, auth session secrets, PATs, or personal device identifiers.
- All runtime state, local reports, and user configs must stay inside `/data/` (gitignored) or the agent scratch directory — never tracked in git.

## Backend & Multi-User Security Invariants

1. **Auth & Session Isolation**
   - Protected API endpoints and WebSocket/WebRTC preview endpoints must enforce authentication and role/ownership checks.
   - In multi-user scenarios, live device preview (`scrcpy`/WebRTC) and control actions must be scoped to the run/device owner (or admin) so users cannot view or control another user's game session.
2. **Input Validation & Parser Hardening**
   - Treat all external inputs — copilot JSON, MAA log/result streams, scrcpy binary frames, WebRTC SDP/ICE messages, scheduler cron expressions, uploaded files, and asset paths — as untrusted.
   - Prevent path traversal on file/asset serving (`filepath.Clean` + root containment checks) and keep fuzz tests covering parsers and protocol decoders (`go/internal/.../fuzz*_test.go`).
3. **Desktop Shell & Updater Integrity**
   - Auto-update downloads must verify release asset integrity and avoid executing untrusted shell commands constructed from remote strings.
   - macOS tray/status-bar popovers should operate cleanly without unexpectedly stealing focus or activating the main window when only inspecting status.
