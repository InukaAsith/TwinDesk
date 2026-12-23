#!/bin/sh
# TwinDesk Drive's engine on the iPhone (Core/Sync*.swift), run on a computer: on its own, against
# shared/test/drive-vectors.json, and against the real shared/drive.js in Node over HTTPS (main.swift).
# Needs swiftc, node, openssl and curl; a Mac has CryptoKit, elsewhere CryptoKit.swift stands in for it.
#   sh ios/tests/drive/run.sh          TD_TMP=<folder>: where the test folders go (a case-insensitive
#                                      disk runs the tests about names that differ only in case)
set -e
cd "$(dirname "$0")"
CORE=../../TwinDesk/Core
OUT=${TD_OUT:-$(mktemp -d)}
if [ "$(uname)" != Darwin ]; then
  swiftc -O -parse-as-library -emit-module -emit-library -static -module-name CryptoKit -o "$OUT/libCryptoKit.a" -emit-module-path "$OUT/CryptoKit.swiftmodule" CryptoKit.swift
  EXTRA="-I $OUT -L $OUT -lCryptoKit"
fi
swiftc -O -swift-version 5 $EXTRA -o "$OUT/drive-tests" main.swift Support.swift $CORE/SyncIndex.swift $CORE/SyncDisk.swift $CORE/SyncEngine.swift $CORE/SyncLink.swift
# The groups share nothing: side by side.
"$OUT/drive-tests" engine & A=$!
"$OUT/drive-tests" link1 & B=$!
"$OUT/drive-tests" link2 & C=$!
"$OUT/drive-tests" cost & D=$!
fail=0
for p in $A $B $C $D; do wait $p || fail=1; done
exit $fail
