# La Pluma Go backend

This module is the Go backend and desktop shell. It builds as two entry points:

- `cmd/server`: headless HTTP service for Docker/NAS/PWA.
- `.` / `MyGo` (`main.go`): desktop app (form 2/3) with the backend in-process.

The React client in `../client` is served unchanged. The former Node backend was
archived and removed after parity was proven; its golden contract fixtures remain
under `internal/contract/testdata`.

## Status

- Agent API: all 105 legacy route paths registered; contract has 46 operations
  (40 advertised), manifest/OpenAPI generated from one Go registry.
- Device preview/control: Pion WebRTC + scrcpy protocol, including touch, scroll,
  key/text and clipboard; an embedded Pion TURN/STUN server is advertised over
  signaling. The external preview service is not used by this backend.
- MAA: direct pure-Go `MaaCore` FFI (`internal/infra/maacore`) via a warm resident worker (`internal/infra/maaworker`) and native `MaaCore`/resource updater (`internal/infra/maaupdate`, no `maa-cli` dependency); supports start-game, dynamic run-task, scheduler task flows, fight, activity copilot, depot/OperBox recognition, and operator mastery.
- Data: config/profile storage, training, copilot, activity, drops, assets,
  quotes, notifications/Telegram, persisted realtime & debug logs, generated game data tools. The
  data directory is guarded by a cross-process lock (`la-pluma.instance.lock`);
  a second instance fails with `LA_PLUMA_INSTANCE_LOCKED` instead of racing on
  the single-process Agent run store.
- Desktop: `./scripts/build-macos-app.sh` (or `mygo build`) produces a signed `.app` (DMG optional); native menu-bar tray status panel (`tray_panel.go`), in-place macOS self-update with remote trigger support from mobile PWA and iOS (`self_update*.go`), single-instance lock, loopback server, native bindings, PWA gating and file logging.

## Run

```bash
# from the repository root; defaults resolve from the cwd after cd (go/)
cd go
go run ./cmd/server

# or with explicit roots
LA_PLUMA_HOST=127.0.0.1 \
LA_PLUMA_DATA_DIR=/tmp/la-pluma-data \
LA_PLUMA_CLIENT_DIST=../client/dist \
go run ./cmd/server
```

For the desktop app, set `LA_PLUMA_HOST=0.0.0.0` to allow a phone on the same LAN to open `http://<mac-lan-ip>:32123`; the default bind is `127.0.0.1`.

Open `http://localhost:3000`. Set `LA_PLUMA_TOKEN` to require the existing
bearer/`X-La-Pluma-Token` auth contract.

Desktop development:

```bash
cd go
go run .                       # MyGo window loads the in-process loopback server
./scripts/build-macos-app.sh   # or: go run github.com/egoist/mygo/cmd/mygo@v1.0.0-beta.16 build -skip-dmg
```

The desktop build embeds `web/dist` (built by `scripts/build-web.sh`) and copies
`resources/` (including the pinned `scrcpy-server`). Static seed data under
`resources/seed` is copied into the user data directory on first run.

## Data tools

```bash
go run ./cmd/tools seed       # stages, paradox, operator materials, mastery
go run ./cmd/tools materials  # material table + formulas
```

The desktop/`mygo build` script runs `seed` when no seed snapshot is present.
The default data directory is `server/data` relative to the working directory; it is user data and is never committed.

## Docker

```bash
docker build -f go/Dockerfile -t la-pluma-go .
docker run --rm -p 3055:3000 -p 3478:3478/udp \
  -e LA_PLUMA_WEBRTC_TURN_PUBLIC_IP=<host-lan-ip> \
  -v "$PWD/la-pluma-data:/app/data" \
  la-pluma-go
```

The image installs ADB and runtime libraries, runs `/app/la-pluma --install-core` if MaaCore is missing,
and serves the React PWA from the same Go process.

## Verify

```bash
go test ./...
go vet ./...
npm run lint --prefix ../client
npm run type-check --prefix ../client
NODE_OPTIONS=--no-experimental-webstorage npm run test --prefix ../client
npm run build --prefix ../client
```

The `NODE_OPTIONS` flag is required on Node.js 26, whose built-in Web Storage
breaks jsdom's `localStorage`.

Real-device smoke tests were run against MuMu (`127.0.0.1:16384`) for Pion
video/touch/key, MAA startup from a closed game, one fight, activity copilot,
depot/OperBox recognition, and mastery scheduling.

## Known gaps

- Developer ID signing and notarization are not configured by default (`scripts/build-macos-app.sh` auto-selects a local keychain signing identity or falls back to ad-hoc signing).
- Embedded TURN uses UDP 3478 and needs `LA_PLUMA_WEBRTC_TURN_PUBLIC_IP` plus a published port behind Docker/NAT. If 3478 is occupied, set `LA_PLUMA_WEBRTC_TURN_PORT`.
- Phone PWA install, multi-touch, Windows/Linux runtime and broader destructive flows still need verification.
- Battle progress follows MaaCore's own counter OCR in `asst.log`; a live battle on a real device is still the remaining verification for that path.

## Single-instance lock

The Go server takes
`<data-dir>/la-pluma.instance.lock` for its lifetime, so two Go instances can
never write the same Agent run store or MAA lease. MAA runs from a different
install with a different data root are not coordinated.