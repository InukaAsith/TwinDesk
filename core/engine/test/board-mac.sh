#!/bin/sh
# On a Mac: JSON and the clipboard's rules as run.sh has them, then board_mac.mm against Electron's clipboard and today's watcher, on the real pasteboard (what's on it is lost).
# ELECTRON=<path to electron>; CXX with the way to OpenSSL.
set -e
cd "$(dirname "$0")/.."
export MACOSX_DEPLOYMENT_TARGET=13.0
mkdir -p out
cc="${CXX:-clang++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
ids=
for f in loop clip clipone cliprules history disk safe keyring fclip test/board test/json test/clip test/clipone test/fclip; do $cc -c $f.cpp -o "out/$(echo $f | tr / -).o" & ids="$ids $!"; done
$cc -fobjc-arc -c board_mac.mm -o out/board.o & ids="$ids $!"
cp test/board-watch.swift out/main.swift
swiftc -O out/main.swift ../../mac-helper/Sources/macshare-helper/Pasteboard.swift -o out/board-watch & ids="$ids $!"
for id in $ids; do wait "$id"; done
$cc out/loop.o out/clip.o out/cliprules.o out/board.o out/test-board.o -o out/board-test -lcrypto -framework Cocoa
$cc out/test-json.o -o out/json-test
$cc out/clip.o out/cliprules.o out/history.o out/disk.o out/loop.o out/safe.o out/keyring.o out/test-clip.o -o out/clip-test -lcrypto -framework Security -framework CoreFoundation
$cc out/clip.o out/clipone.o out/cliprules.o out/history.o out/disk.o out/loop.o out/safe.o out/keyring.o out/test-clipone.o -o out/clipone-test -lcrypto -framework Security -framework CoreFoundation
$cc out/fclip.o out/cliprules.o out/test-fclip.o -o out/fclip-test -lcrypto
node test/json.js out/json-test & ids=$!
node test/clip.js out/clip-test 150 & ids="$ids $!"
node test/clipone.js out/clipone-test 150 & ids="$ids $!"
node test/fclip.js out/fclip-test 150 & ids="$ids $!"
for id in $ids; do wait "$id"; done
node test/board.js out/board-test out/board-watch
