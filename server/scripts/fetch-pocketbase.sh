#!/usr/bin/env sh
# Downloads the pinned PocketBase binary into server/bin/ (gitignored).
# Usage: server/scripts/fetch-pocketbase.sh [os] [arch]
#   os:   darwin | linux        (default: detected)
#   arch: arm64 | amd64         (default: detected)
# Env: PB_BIN_DIR overrides the target directory, FORCE=1 re-downloads.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SERVER_DIR=$(dirname "$SCRIPT_DIR")
VERSION=$(tr -d ' \n\r' < "$SERVER_DIR/POCKETBASE_VERSION")
BIN_DIR=${PB_BIN_DIR:-"$SERVER_DIR/bin"}

OS=${1:-$(uname -s | tr '[:upper:]' '[:lower:]')}
ARCH=${2:-$(uname -m)}
case "$ARCH" in
  x86_64 | amd64) ARCH=amd64 ;;
  aarch64 | arm64) ARCH=arm64 ;;
  *) echo "Unsupported architecture: $ARCH" >&2; exit 1 ;;
esac
case "$OS-$ARCH" in
  darwin-arm64 | linux-amd64 | linux-arm64) ;;
  *) echo "Unsupported platform: $OS-$ARCH (supported: darwin-arm64, linux-amd64, linux-arm64)" >&2; exit 1 ;;
esac

TARGET="$BIN_DIR/pocketbase"
if [ -x "$TARGET" ] && [ "${FORCE:-0}" != "1" ]; then
  if "$TARGET" --version 2>/dev/null | grep -q "$VERSION"; then
    echo "PocketBase $VERSION already present at $TARGET"
    exit 0
  fi
fi

ASSET="pocketbase_${VERSION}_${OS}_${ARCH}.zip"
BASE_URL="https://github.com/pocketbase/pocketbase/releases/download/v${VERSION}"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "Downloading $ASSET ..."
if command -v curl >/dev/null 2>&1; then
  curl -fsSL -o "$TMP/$ASSET" "$BASE_URL/$ASSET"
  curl -fsSL -o "$TMP/checksums.txt" "$BASE_URL/checksums.txt"
else
  wget -q -O "$TMP/$ASSET" "$BASE_URL/$ASSET"
  wget -q -O "$TMP/checksums.txt" "$BASE_URL/checksums.txt"
fi

EXPECTED=$(grep " $ASSET\$" "$TMP/checksums.txt" | awk '{print $1}')
if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL=$(sha256sum "$TMP/$ASSET" | awk '{print $1}')
else
  ACTUAL=$(shasum -a 256 "$TMP/$ASSET" | awk '{print $1}')
fi
if [ -z "$EXPECTED" ] || [ "$EXPECTED" != "$ACTUAL" ]; then
  echo "Checksum mismatch for $ASSET (expected '$EXPECTED', got '$ACTUAL')" >&2
  exit 1
fi

mkdir -p "$BIN_DIR"
# Atomic install: tests fetch in parallel (one per migration test file), and running a binary that
# another process is still writing fails with ETXTBSY. Unzip into the temp dir, then rename.
unzip -o -q "$TMP/$ASSET" pocketbase -d "$TMP"
chmod +x "$TMP/pocketbase"
mv -f "$TMP/pocketbase" "$TARGET.tmp.$$"
mv -f "$TARGET.tmp.$$" "$TARGET"
echo "PocketBase $VERSION installed at $TARGET"
