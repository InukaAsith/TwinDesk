#!/bin/sh
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Builds the Mac unlock service and its lock screen add-on (docs/mac-unlock.md) for both kinds of Mac. It installs
# nothing, and neither is in TwinDesk.app yet. Output: ../.build/unlock/
#   build.sh          the real ones, signed ad hoc (or with SIGN_ID, from SIGN_KEYCHAIN)
#   build.sh test     the test build: touches no system file, needs no root, never to be installed (test/unit.js)
set -e
cd "$(dirname "$0")"
KIND=${1:-real}
OUT=../.build/unlock
FLAGS=""; CFLAGS=""; ARCHS="arm64 x86_64"
case "$KIND" in
  real) ;;
  test) OUT=../.build/unlock-test; FLAGS="-D TD_TEST"; CFLAGS="-DTD_TEST"; ARCHS=$(uname -m) ;;
  *) echo "build.sh [test]" >&2; exit 2 ;;
esac
rm -rf "$OUT"; mkdir -p "$OUT"
B=$OUT/TwinDeskUnlock.bundle; mkdir -p "$B/Contents/MacOS"; cp plugin/Info.plist "$B/Contents/"
S=""; P=""
for A in $ARCHS; do
  # shellcheck disable=SC2086
  swiftc -O -swift-version 5 -target "$A-apple-macos13.0" $FLAGS -module-name twindesk_unlockd -import-objc-header service/bridge.h service/*.swift -o "$OUT/service-$A"
  # shellcheck disable=SC2086
  clang -O2 -Wall -Wextra -Wno-unused-parameter -fobjc-arc -fvisibility=hidden -bundle -target "$A-apple-macos13.0" $CFLAGS \
    -framework Foundation -framework Security plugin/plugin.m -o "$OUT/plugin-$A"
  S="$S $OUT/service-$A"; P="$P $OUT/plugin-$A"
done
# shellcheck disable=SC2086
lipo -create $S -output "$OUT/twindesk-unlockd" && lipo -create $P -output "$B/Contents/MacOS/TwinDeskUnlock"
# shellcheck disable=SC2086
rm $S $P
for F in "$OUT/twindesk-unlockd" "$B"; do
  codesign --force ${SIGN_KEYCHAIN:+--keychain "$SIGN_KEYCHAIN"} --sign "${SIGN_ID:--}" "$F" 2>/dev/null
  codesign --verify --strict "$F"
done
echo "built $OUT ($KIND)"
