#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

MODE="changed"
RUN_GO=0
RUN_CLIENT=0
RUN_IOS=0
RUN_BUILD=0
RUN_FUZZ=0

usage() {
  cat <<'EOF'
Usage: scripts/verify.sh [options]

Options:
  --changed   Verify subsystems touched in git working tree/HEAD diff (default)
  --all       Verify Go, Client, and iOS (LaPlumaCore) + Client production build
  --go        Run Go gofmt, go vet, and go test ./...
  --client    Run Client eslint, tsc --noEmit, and vitest
  --ios       Run Swift tests for ios/Packages/LaPlumaCore
  --build     Also run Client production build (vite build)
  --fuzz      Run quick Go fuzz smoke (3s per fuzz target)
  -h, --help  Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --changed) MODE="changed" ;;
    --all) MODE="all"; RUN_GO=1; RUN_CLIENT=1; RUN_IOS=1; RUN_BUILD=1 ;;
    --go) MODE="explicit"; RUN_GO=1 ;;
    --client) MODE="explicit"; RUN_CLIENT=1 ;;
    --ios) MODE="explicit"; RUN_IOS=1 ;;
    --build) RUN_BUILD=1 ;;
    --fuzz) RUN_FUZZ=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

if [[ "$MODE" == "changed" ]]; then
  CHANGED_FILES="$(git status --porcelain | awk '{print $NF}')"
  if echo "$CHANGED_FILES" | grep -q '^go/'; then RUN_GO=1; fi
  if echo "$CHANGED_FILES" | grep -q '^client/'; then RUN_CLIENT=1; fi
  if echo "$CHANGED_FILES" | grep -q '^ios/'; then RUN_IOS=1; fi
  if [[ "$RUN_GO" -eq 0 && "$RUN_CLIENT" -eq 0 && "$RUN_IOS" -eq 0 ]]; then
    echo "[verify] No go/, client/, or ios/ changes detected; running --go and --client smoke."
    RUN_GO=1
    RUN_CLIENT=1
  fi
fi

step() {
  printf '\n==> %s\n' "$1"
}

if [[ "$RUN_GO" -eq 1 ]]; then
  step "Go: gofmt + go vet + go test ./..."
  (
    cd "$ROOT_DIR/go"
    UNFORMATTED="$(gofmt -l .)"
    if [[ -n "$UNFORMATTED" ]]; then
      echo "Unformatted Go files:" >&2
      echo "$UNFORMATTED" >&2
      exit 1
    fi
    go vet ./...
    go test ./...
  )
fi

if [[ "$RUN_CLIENT" -eq 1 ]]; then
  step "Client: eslint + tsc --noEmit + vitest"
  npm run lint --prefix "$ROOT_DIR/client"
  (cd "$ROOT_DIR/client" && ./node_modules/.bin/tsc --noEmit)
  NODE_OPTIONS=--no-experimental-webstorage npm run test --prefix "$ROOT_DIR/client"
fi

if [[ "$RUN_BUILD" -eq 1 ]]; then
  step "Client: production build"
  npm run build --prefix "$ROOT_DIR/client"
fi

if [[ "$RUN_IOS" -eq 1 ]]; then
  if command -v swift >/dev/null 2>&1; then
    step "iOS: swift test (LaPlumaCore)"
    swift test --package-path "$ROOT_DIR/ios/Packages/LaPlumaCore"
  else
    echo "[verify] Skipping iOS tests: swift toolchain not installed."
  fi
fi

if [[ "$RUN_FUZZ" -eq 1 ]]; then
  step "Go: quick fuzz smoke (3s per target)"
  (
    cd "$ROOT_DIR/go"
    while IFS= read -r line; do
      file="${line%%:*}"
      func_name="$(echo "$line" | sed -E 's/.*func (Fuzz[A-Za-z0-9_]+)\(.*/\1/')"
      pkg="./$(dirname "$file")"
      echo "  - $pkg :: $func_name"
      go test "$pkg" -run='^$' -fuzz="^${func_name}\$" -fuzztime=3s
    done < <(grep -rn 'func Fuzz[A-Za-z0-9_]*(' internal/)
  )
fi

printf '\n[verify] All requested checks passed.\n'
