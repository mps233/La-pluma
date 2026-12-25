#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

BASE_REF="${1:-HEAD}"
FAILED=0

echo "==> La Pluma Automated Review Gate (diff vs $BASE_REF)"

CHANGED_TRACKED="$(git diff --name-only "$BASE_REF" 2>/dev/null || true)"
CHANGED_UNTRACKED="$(git ls-files --others --exclude-standard)"
ALL_CHANGED="$(printf '%s\n%s\n' "$CHANGED_TRACKED" "$CHANGED_UNTRACKED" | sed '/^$/d' | sort -u)"

if [[ -z "$ALL_CHANGED" ]]; then
  echo "[review-check] Working tree is clean against $BASE_REF."
  exit 0
fi

echo "Changed files ($(echo "$ALL_CHANGED" | wc -l | tr -d ' ')):"
echo "$ALL_CHANGED" | sed 's/^/  - /'
echo

# 1. Safety & policy guardrails (AGENTS.md / docs/SECURITY.md)
echo "==> 1. Policy & Secret Hygiene Check"
if echo "$ALL_CHANGED" | grep -q '^\.github/'; then
  echo "[WARN] .github/ files are modified — confirm this was explicitly requested by the user!"
fi

if echo "$ALL_CHANGED" | grep -qE '^(data/|\.env(\.|$))'; then
  echo "[FAIL] Sensitive/runtime path detected in changes (data/ or .env*)!" >&2
  FAILED=1
fi

SECRET_HITS="$(
  git diff "$BASE_REF" -- ':(exclude)*.test.*' ':(exclude)*_test.go' \
    | grep -E '^\+.*(ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|BEGIN (RSA|EC|OPENSSH) PRIVATE KEY)' || true
)"
if [[ -n "$SECRET_HITS" ]]; then
  echo "[FAIL] Possible hardcoded secret detected in diff:" >&2
  echo "$SECRET_HITS" >&2
  FAILED=1
else
  echo "  OK: No hardcoded secret patterns or runtime data leaks detected."
fi

# 2. Subsystem static & boundary checks
HAS_GO=0
HAS_CLIENT=0
HAS_IOS=0
if echo "$ALL_CHANGED" | grep -q '^go/'; then HAS_GO=1; fi
if echo "$ALL_CHANGED" | grep -q '^client/'; then HAS_CLIENT=1; fi
if echo "$ALL_CHANGED" | grep -q '^ios/'; then HAS_IOS=1; fi

if [[ "$HAS_GO" -eq 1 ]]; then
  echo
  echo "==> 2a. Go Review Checks"
  (
    cd "$ROOT_DIR/go"
    UNFMT="$(gofmt -l .)"
    if [[ -n "$UNFMT" ]]; then
      echo "[FAIL] Unformatted Go files:" >&2
      echo "$UNFMT" >&2
      exit 1
    fi
    go vet ./...
    go test ./...
  ) || FAILED=1
fi

if [[ "$HAS_CLIENT" -eq 1 ]]; then
  echo
  echo "==> 2b. Client Review Checks (lint + tsc + boundary tests)"
  npm run lint --prefix "$ROOT_DIR/client" || FAILED=1
  (cd "$ROOT_DIR/client" && ./node_modules/.bin/tsc --noEmit) || FAILED=1
  NODE_OPTIONS=--no-experimental-webstorage npm run test --prefix "$ROOT_DIR/client" -- \
    src/services/apiBoundary.test.ts \
    src/styles/themeColorBoundary.test.ts \
    src/styles/tokenLayerBoundary.test.ts \
    src/styles/designGuardBoundary.test.ts \
    src/styles/controlGeometryBoundary.test.ts \
    src/styles/shellMotionBoundary.test.ts || FAILED=1
fi

if [[ "$HAS_IOS" -eq 1 ]] && command -v swift >/dev/null 2>&1; then
  echo
  echo "==> 2c. iOS Review Checks (LaPlumaCore)"
  swift test --package-path "$ROOT_DIR/ios/Packages/LaPlumaCore" || FAILED=1
fi

echo
if [[ "$FAILED" -ne 0 ]]; then
  echo "[review-check] FAILED — fix issues above before shipping." >&2
  exit 1
fi
echo "[review-check] PASSED."
