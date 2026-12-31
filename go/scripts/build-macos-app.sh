#!/bin/sh
set -eu

GO_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
REPO_ROOT=$(CDPATH= cd -- "$GO_ROOT/.." && pwd)
XCODE_PROJECT="$REPO_ROOT/ios/LaPluma.xcodeproj"
ENTITLEMENTS="$GO_ROOT/entitlements.plist"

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

detect_version() {
  if [ -n "${LA_PLUMA_VERSION:-}" ]; then
    printf '%s\n' "${LA_PLUMA_VERSION#v}"
    return
  fi
  if [ -f "$GO_ROOT/mygo.json" ]; then
    VER=$(awk -F'"' '/"version"[[:space:]]*:/ { print $4; exit }' "$GO_ROOT/mygo.json")
    if [ -n "$VER" ]; then
      printf '%s\n' "${VER#v}"
      return
    fi
  fi
  printf '%s\n' "1.3.10"
}

HOST_ARCH=$(uname -m)
if [ "$HOST_ARCH" = "arm64" ]; then
  GO_ARCH="arm64"
  XCODE_ARCH="arm64"
else
  GO_ARCH="amd64"
  XCODE_ARCH="x86_64"
fi

SKIP_DMG=0
MAKE_ZIP=0
SIGN_ID=""
APP_VERSION=$(detect_version)
BUILD_CONFIG="${LA_PLUMA_BUILD_CONFIG:-Release}"

if [ "$#" -eq 0 ]; then
  SKIP_DMG=1
fi

while [ "$#" -gt 0 ]; do
  case "$1" in
    -skip-dmg|--skip-dmg)
      SKIP_DMG=1
      shift
      ;;
    -dmg|--dmg)
      SKIP_DMG=0
      shift
      ;;
    -zip|--zip)
      MAKE_ZIP=1
      shift
      ;;
    -sign|--sign)
      SIGN_ID="$2"
      shift 2
      ;;
    -arch|--arch)
      GO_ARCH="$2"
      if [ "$GO_ARCH" = "arm64" ]; then
        XCODE_ARCH="arm64"
      else
        XCODE_ARCH="x86_64"
      fi
      shift 2
      ;;
    -version|--version)
      APP_VERSION="${2#v}"
      shift 2
      ;;
    *)
      shift
      ;;
  esac
done

if [ -z "$SIGN_ID" ]; then
  SIGN_ID=$(detect_sign_identity)
fi

if [ "$SIGN_ID" = "-" ]; then
  echo "Signing identity: ad-hoc (-)"
  RUNTIME_FLAGS=""
else
  echo "Signing identity: keychain certificate ($SIGN_ID)"
  RUNTIME_FLAGS="--options runtime"
fi

echo "Building native macOS La Pluma v${APP_VERSION} (${GO_ARCH}, ${BUILD_CONFIG})..."

# 1. Ensure Web client dist exists (still bundled & served for LAN / browser clients)
if [ ! -f "$REPO_ROOT/client/dist/index.html" ]; then
  echo "Building client/dist..."
  npm run build --prefix "$REPO_ROOT/client"
fi

WORK_TMP=$(mktemp -d "${TMPDIR:-/tmp}/la-pluma-macos-build.XXXXXX")
trap 'rm -rf "$WORK_TMP"' EXIT

# 2. Build embedded Go backend Helper (pure Go, zero CGO)
HELPER_BIN="$WORK_TMP/la-pluma-server"
echo "Building Go backend helper (darwin/${GO_ARCH})..."
(
  cd "$GO_ROOT"
  CGO_ENABLED=0 GOOS=darwin GOARCH="$GO_ARCH" \
    go build -trimpath \
    -ldflags "-s -w -X github.com/mps233/la-pluma/go/internal/util/version.Version=${APP_VERSION}" \
    -o "$HELPER_BIN" \
    ./cmd/server
)
chmod 755 "$HELPER_BIN"

# 3. Build native SwiftUI macOS app via Xcode
echo "Building native SwiftUI LaPlumaMac target..."
xcodebuild \
  -project "$XCODE_PROJECT" \
  -scheme LaPlumaMac \
  -configuration "$BUILD_CONFIG" \
  -sdk macosx \
  ARCHS="$XCODE_ARCH" \
  ONLY_ACTIVE_ARCH=NO \
  MARKETING_VERSION="$APP_VERSION" \
  CODE_SIGNING_ALLOWED=NO \
  build >/dev/null

BUILT_PRODUCTS_DIR=$(
  xcodebuild \
    -project "$XCODE_PROJECT" \
    -scheme LaPlumaMac \
    -configuration "$BUILD_CONFIG" \
    -sdk macosx \
    ARCHS="$XCODE_ARCH" \
    ONLY_ACTIVE_ARCH=NO \
    MARKETING_VERSION="$APP_VERSION" \
    CODE_SIGNING_ALLOWED=NO \
    -showBuildSettings 2>/dev/null \
    | awk -F' = ' '/^[[:space:]]*BUILT_PRODUCTS_DIR = / { print $2; exit }'
)

XCODE_APP="$BUILT_PRODUCTS_DIR/La Pluma.app"
if [ ! -d "$XCODE_APP" ]; then
  echo "Error: built app not found at $XCODE_APP" >&2
  exit 1
fi

# 4. Assemble final app bundle
OUT_DIR="$GO_ROOT/build/darwin-${GO_ARCH}"
OUT_APP="$OUT_DIR/La Pluma.app"
mkdir -p "$OUT_DIR"
rm -rf "$OUT_APP"
ditto "$XCODE_APP" "$OUT_APP"

mkdir -p "$OUT_APP/Contents/Helpers" "$OUT_APP/Contents/Resources"
cp "$HELPER_BIN" "$OUT_APP/Contents/Helpers/la-pluma-server"
chmod 755 "$OUT_APP/Contents/Helpers/la-pluma-server"

rm -rf "$OUT_APP/Contents/Resources/dist" "$OUT_APP/Contents/Resources/seed" "$OUT_APP/Contents/Resources/scrcpy-server" "$OUT_APP/Contents/Resources/adb"
ditto "$REPO_ROOT/client/dist" "$OUT_APP/Contents/Resources/dist"
if [ -f "$GO_ROOT/resources/scrcpy-server" ]; then
  cp "$GO_ROOT/resources/scrcpy-server" "$OUT_APP/Contents/Resources/scrcpy-server"
  chmod 644 "$OUT_APP/Contents/Resources/scrcpy-server"
fi
if [ -d "$GO_ROOT/resources/seed" ]; then
  ditto "$GO_ROOT/resources/seed" "$OUT_APP/Contents/Resources/seed"
fi

# 4b. Bundle official macOS ADB binary (thinned to target architecture when universal)
ADB_SRC=""
if [ -n "${LA_PLUMA_BUNDLED_ADB:-}" ] && [ -f "$LA_PLUMA_BUNDLED_ADB" ]; then
  ADB_SRC="$LA_PLUMA_BUNDLED_ADB"
elif command -v adb >/dev/null 2>&1; then
  ADB_SRC=$(command -v adb)
elif [ -f "/opt/homebrew/bin/adb" ]; then
  ADB_SRC="/opt/homebrew/bin/adb"
elif [ -f "/usr/local/bin/adb" ]; then
  ADB_SRC="/usr/local/bin/adb"
else
  echo "Downloading official macOS platform-tools ADB..."
  ADB_ZIP="$WORK_TMP/platform-tools-darwin.zip"
  curl -fsSL "https://dl.google.com/android/repository/platform-tools-latest-darwin.zip" -o "$ADB_ZIP"
  unzip -qo "$ADB_ZIP" "platform-tools/adb" -d "$WORK_TMP"
  ADB_SRC="$WORK_TMP/platform-tools/adb"
fi
if [ -n "$ADB_SRC" ] && [ -f "$ADB_SRC" ]; then
  mkdir -p "$OUT_APP/Contents/Resources/adb"
  ADB_DST="$OUT_APP/Contents/Resources/adb/adb"
  if command -v lipo >/dev/null 2>&1 && lipo -archs "$ADB_SRC" 2>/dev/null | grep -qw "$XCODE_ARCH" && [ "$(lipo -archs "$ADB_SRC" 2>/dev/null | wc -w | tr -d ' ')" -gt 1 ]; then
    lipo -thin "$XCODE_ARCH" "$ADB_SRC" -output "$ADB_DST"
  else
    cp -L "$ADB_SRC" "$ADB_DST"
  fi
  chmod 755 "$ADB_DST"
  echo "Bundled ADB (${XCODE_ARCH}): $(du -h "$ADB_DST" | awk '{print $1}')"
fi

# 5. Generate AppIcon.icns from go/resources/icon.png for sharp macOS Dock & Finder icon
if [ -f "$GO_ROOT/resources/icon.png" ] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  ICONSET="$WORK_TMP/AppIcon.iconset"
  mkdir -p "$ICONSET"
  for sz in 16 32 128 256 512; do
    sips -z "$sz" "$sz" "$GO_ROOT/resources/icon.png" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null
    sz2=$((sz * 2))
    sips -z "$sz2" "$sz2" "$GO_ROOT/resources/icon.png" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$OUT_APP/Contents/Resources/AppIcon.icns"
fi

# 6. Sign nested frameworks, embedded Go helper, and outer .app bundle
echo "Signing app bundle..."
if [ -d "$OUT_APP/Contents/Frameworks" ]; then
  for fw in "$OUT_APP"/Contents/Frameworks/*.framework "$OUT_APP"/Contents/Frameworks/*.dylib; do
    if [ -e "$fw" ]; then
      codesign --force --sign "$SIGN_ID" $RUNTIME_FLAGS "$fw"
    fi
  done
fi

if [ -f "$OUT_APP/Contents/Resources/adb/adb" ]; then
  codesign --force --sign "$SIGN_ID" $RUNTIME_FLAGS "$OUT_APP/Contents/Resources/adb/adb"
fi
codesign --force --sign "$SIGN_ID" $RUNTIME_FLAGS --entitlements "$ENTITLEMENTS" "$OUT_APP/Contents/Helpers/la-pluma-server"
codesign --force --sign "$SIGN_ID" $RUNTIME_FLAGS --entitlements "$ENTITLEMENTS" "$OUT_APP"
codesign --verify --deep --strict "$OUT_APP"

echo "Built and signed: $OUT_APP"

# 7. Optional release archives (.dmg / .zip)
if [ "$SKIP_DMG" -eq 0 ]; then
  DMG_PATH="$OUT_DIR/La-Pluma-macos-${GO_ARCH}.dmg"
  DMG_STAGE="$WORK_TMP/dmg-stage"
  mkdir -p "$DMG_STAGE"
  ditto "$OUT_APP" "$DMG_STAGE/La Pluma.app"
  ln -s /Applications "$DMG_STAGE/Applications"
  rm -f "$DMG_PATH"
  hdiutil create -volname "La Pluma" -srcfolder "$DMG_STAGE" -ov -format UDZO "$DMG_PATH" >/dev/null
  echo "Created DMG: $DMG_PATH"
fi

if [ "$MAKE_ZIP" -eq 1 ]; then
  ZIP_PATH="$OUT_DIR/La-Pluma-macos-${GO_ARCH}.zip"
  rm -f "$ZIP_PATH"
  ditto -c -k --keepParent "$OUT_APP" "$ZIP_PATH"
  echo "Created ZIP: $ZIP_PATH"
fi
