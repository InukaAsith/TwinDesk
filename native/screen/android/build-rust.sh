#!/bin/sh
# TdStream (native/tdstream) for Android's three processors, and Opus' source, which the app's build compiles. Before the app's build; without it the app is built
# without TdStream and shows screens through WebRTC, as before. Needs rustup, no NDK.
set -e
cd "$(dirname "$0")"
v=1.5.2; sum=65c1d2f78b9f2fb20082c38cbe47c951ad5839345876e46941612ee87f9a7ce1
if [ ! -f out/opus/CMakeLists.txt ]; then
  mkdir -p out
  curl -fsSL --retry 5 -o out/opus.tar.gz "https://github.com/xiph/opus/releases/download/v$v/opus-$v.tar.gz"
  echo "$sum  out/opus.tar.gz" | sha256sum -c - >/dev/null
  rm -rf "out/opus-$v" && tar xzf out/opus.tar.gz -C out && mv "out/opus-$v" out/opus && rm out/opus.tar.gz
fi
[ "$1" != opus ] || exit 0 # only that (../ios/build.sh)
cd ../../tdstream
T="${*:-aarch64-linux-android armv7-linux-androideabi x86_64-linux-android}"
rustup target add $T
for t in $T; do cargo build --release --lib --target "$t"; done
