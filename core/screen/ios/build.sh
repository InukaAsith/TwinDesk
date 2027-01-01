#!/bin/sh
# TdStream's viewer for the iPhone app: out/<sdk>/libtdview.a (TdStream, Opus and view.mm in one), for a real iPhone or iPad and
# for the simulator. Before ios/build.sh; without it the app is built without TdStream and shows screens through WebRTC, as before.
# Needs a Mac with Xcode, rustup and cmake.   build.sh [iphoneos] [iphonesimulator]
set -e
cd "$(dirname "$0")"
export IPHONEOS_DEPLOYMENT_TARGET=16.0
opus=../android/out/opus tds=../../tdstream
../android/build-rust.sh opus
for sdk in ${*:-iphoneos iphonesimulator}; do
  case $sdk in iphoneos) rust=aarch64-apple-ios target=arm64-apple-ios16.0;; *) rust=aarch64-apple-ios-sim target=arm64-apple-ios16.0-simulator;; esac
  out=out/$sdk; mkdir -p "$out"
  rustup target add $rust
  cargo build --release --lib --manifest-path $tds/Cargo.toml --target $rust
  cmake -S $opus -B "$out/opus" -DCMAKE_SYSTEM_NAME=iOS -DCMAKE_OSX_SYSROOT=$sdk -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET=16.0 \
    -DCMAKE_BUILD_TYPE=Release -DOPUS_BUILD_PROGRAMS=OFF -DOPUS_BUILD_TESTING=OFF -DBUILD_TESTING=OFF >/dev/null
  cmake --build "$out/opus" --target opus -j4 >/dev/null
  all=
  for f in view.mm sound.mm ../sound.cpp ../screensound.cpp; do
    arc= o=$out/mix-$(basename $f).o; case $f in *.mm) arc=-fobjc-arc o=$out/$(basename $f).o;; esac
    xcrun --sdk $sdk clang++ -target $target -std=c++17 $arc -O2 -Wall -Wextra -Werror -Wno-unused-parameter -Wno-missing-field-initializers -fvisibility=hidden \
      -I$tds/include -I$opus/include -c $f -o "$o"
    all="$all $o"
  done
  xcrun --sdk $sdk libtool -static -no_warning_for_no_symbols -o "$out/libtdview.a" $all "$out/opus/libopus.a" "$tds/target/$rust/release/libtdstream.a"
  ls -l "$out/libtdview.a"
done
