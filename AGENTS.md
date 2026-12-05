# La Pluma

Go 1.27+ backend & MyGo desktop shell in `go/`; React/TypeScript/Vite frontend in `client/`.

## Verification

```bash
cd go && gofmt -l . && go vet ./... && go test ./...
npm run lint --prefix client
NODE_OPTIONS=--no-experimental-webstorage npm run test --prefix client
cd client && ./node_modules/.bin/tsc --noEmit
```

## Safety

- Never trigger real combat, consume sanity/medicine/originium, send notifications, update MAA Core/CLI/resources, delete user configs, or run network data-generation scripts unless explicitly requested.
- Do not commit, push, or modify `.github/` unless explicitly requested. Preserve unrelated dirty worktree changes and never expose secrets or runtime data (`data/`, `.env*`).
