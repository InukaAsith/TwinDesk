#!/bin/sh
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Builds the Mac unlock service and its lock screen add-on (docs/mac-unlock.md) for both kinds of Mac. It installs
# nothing: setup.sh does, with the checksums made here (files.sha256). Output: ../.build/unlock/
#   build.sh          the real ones, signed ad hoc (or with SIGN_ID, from SIGN_KEYCHAIN, with SIGN_OPTS)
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
# shellcheck disable=SC2086
for F in "$OUT/twindesk-unlockd" "$B"; do
  codesign --force ${SIGN_KEYCHAIN:+--keychain "$SIGN_KEYCHAIN"} ${SIGN_OPTS:-} --sign "${SIGN_ID:--}" "$F" 2>/dev/null
  codesign --verify --strict "$F"
done
cp setup.sh org.twindesk.unlock.plist "$OUT/"
# What setup.sh checks after its copy, in its order (FILES).
(cd "$OUT" && shasum -a 256 $(sed -n 's/^FILES="\(.*\)"$/\1/p' setup.sh | sed 's/\$NAME/twindesk-unlockd/; s/\$LABEL/org.twindesk.unlock/; s/\$BUNDLE/TwinDeskUnlock.bundle/g') > files.sha256)
[ "$(wc -l < "$OUT/files.sha256")" -eq 6 ]
echo "built $OUT ($KIND)"
