#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
MYGO_VERSION=${MYGO_VERSION:-v1.0.0-beta.16}

detect_sign_identity() {
  if [ -n "${LA_PLUMA_SIGN_IDENTITY:-}" ]; then
    printf '%s\n' "$LA_PLUMA_SIGN_IDENTITY"
    return
  fi
  if ! command -v security >/dev/null 2>&1; then
    printf '%s\n' "-"
    return
  fi
  IDENTITIES=$(security find-identity -v -p codesigning 2>/dev/null || true)
  for prefix in "Developer ID Application:" "Apple Development:"; do
    HASH=$(printf '%s\n' "$IDENTITIES" | awk -v p="$prefix" 'index($0, p) > 0 && $2 ~ /^[0-9A-F]{40}$/ { print $2; exit }')
    if [ -n "$HASH" ]; then
      printf '%s\n' "$HASH"
      return
    fi
  done
  HASH=$(printf '%s\n' "$IDENTITIES" | awk '$2 ~ /^[0-9A-F]{40}$/ { print $2; exit }')
  if [ -n "$HASH" ]; then
    printf '%s\n' "$HASH"
    return
  fi
  printf '%s\n' "-"
}

SIGN_ID=$(detect_sign_identity)
if [ "$SIGN_ID" = "-" ]; then
  echo "Signing identity: ad-hoc (-)"
else
  echo "Signing identity: keychain certificate ($SIGN_ID)"
fi

cd "$ROOT"
if [ "$#" -eq 0 ]; then
  set -- -skip-dmg
fi
exec go run "github.com/egoist/mygo/cmd/mygo@${MYGO_VERSION}" build -sign "$SIGN_ID" "$@"
