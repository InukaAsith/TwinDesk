#!/bin/sh
# TdStream (native/tdstream) for Android's three processors. Before the app's build; without it the app is built
# without TdStream and shows screens through WebRTC, as before. Needs rustup, no NDK.
set -e
cd "$(dirname "$0")/../../tdstream"
T="${*:-aarch64-linux-android armv7-linux-androideabi x86_64-linux-android}"
rustup target add $T
for t in $T; do cargo build --release --lib --target "$t"; done
