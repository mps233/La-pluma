# La Pluma

Go 1.27+ backend & MyGo desktop shell in `go/`; React/TypeScript/Vite frontend in `client/`; SwiftUI iOS client and `LaPlumaCore` Swift package in `ios/`.

## Principles & Workflows

- Product, design, and security principles: `docs/PRODUCT.md`, `docs/DESIGN.md`, `docs/SECURITY.md`.
- Project skills (`.agents/skills/`): `verify` (end-to-end verification), `review` (automated diff review), `autonomy-loop` (outcome-driven end-to-end execution).

## Verification

```bash
./scripts/verify.sh                 # auto-detects changed go/, client/, ios/
./scripts/verify.sh --all           # full cross-stack check + client build
./scripts/review-check.sh           # pre-PR policy, secret, and boundary gate
```

Manual equivalents:

```bash
(cd go && test -z "$(gofmt -l .)" && go vet ./... && go test ./...)
npm run lint --prefix client
# required on Node 26: built-in Web Storage breaks jsdom localStorage (CI uses Node 22)
NODE_OPTIONS=--no-experimental-webstorage npm run test --prefix client
(cd client && ./node_modules/.bin/tsc --noEmit)
# when changing ios/:
swift test --package-path ios/Packages/LaPlumaCore
```

## Safety

- Never trigger real combat, consume sanity/medicine/originium, send notifications, update MAA Core/CLI/resources, delete user configs, or run network data-generation scripts unless explicitly requested. These act on a real game account/device, consume limited in-game resources, and may not be undoable.
- Do not commit, push, or modify `.github/` unless explicitly requested. Preserve unrelated dirty worktree changes and never expose secrets or runtime data (`data/`, `.env*`). This repo is public and `.github/` workflows publish the Docker image; the worktree often contains unrelated in-progress edits.
