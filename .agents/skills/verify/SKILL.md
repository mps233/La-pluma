---
name: verify
description: >-
  End-to-end verification workflow for La Pluma across Go backend, React/Vite client,
  Swift LaPlumaCore package, live browser UI checks (ego-browser), and macOS .app rebuild.
  Use before reporting any code change complete.
---

# La Pluma Verification Workflow

Never claim a change is complete without proving it end-to-end. Always respect `AGENTS.md` and `docs/SECURITY.md` (never trigger real combat, consume sanity, send notifications, update MAA, or delete user configs during verification).

## 1. Automated Static, Unit & Build Checks

Run the verification commands for changed subsystems from the repository root:

```bash
# Go backend
(cd go && test -z "$(gofmt -l .)" && go vet ./... && go test ./...)

# Client (lint, typecheck, unit & boundary tests, production build)
npm run lint --prefix client
(cd client && ./node_modules/.bin/tsc --noEmit)
NODE_OPTIONS=--no-experimental-webstorage npm run test --prefix client
npm run build --prefix client

# iOS package (when changing ios/)
swift test --package-path ios/Packages/LaPlumaCore
```

Notes:
- On Node 26, `NODE_OPTIONS=--no-experimental-webstorage` is required for `vitest`.
- All 6 frontend design/architecture boundary suites (`apiBoundary`, `themeColorBoundary`, `tokenLayerBoundary`, `designGuardBoundary`, `controlGeometryBoundary`, `shellMotionBoundary`) run automatically under `client` tests.

## 2. Live UI & Visual Verification (When Changing Frontend / Layout / Animations)

When modifying UI layout, Liquid Glass surfaces, animations, or responsive behavior:
1. Build or serve the client cleanly (`npm run build --prefix client` or local app server on `http://127.0.0.1:32123`).
2. Use `ego-browser` to inspect both **desktop** (e.g., `1280×800`) and **mobile PWA** (`390×844`, dark & light modes):
   - Confirm zero console errors and zero uncaught page errors.
   - Verify alignment across variable-length labels, popover backdrop alignment, and zero vertical jump on initial route entry.
   - Verify `prefers-reduced-motion: reduce` does not leave elements invisible or stuck.
3. Clean up any temporary browser task spaces when finished.

## 3. macOS Desktop App Rebuild & Smoke (When Requested or Shipping Local `.app`)

**Important**: Always build `client/dist/` BEFORE running `build-macos-app.sh` (`go/scripts/build-web.sh` copies `client/dist/`).

```bash
npm run build --prefix client && \
(cd go && ./scripts/build-macos-app.sh) && \
(osascript -e 'quit app "La Pluma"' || true) && \
sleep 1 && (pkill -x "La Pluma" 2>/dev/null || true) && sleep 0.5 && \
rm -rf "/Applications/La Pluma.app" && \
ditto "go/build/darwin-arm64/La Pluma.app" "/Applications/La Pluma.app" && \
open -a "/Applications/La Pluma.app" && \
sleep 1 && pgrep -fl "La Pluma"
```
