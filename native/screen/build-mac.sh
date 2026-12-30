#!/bin/sh
# The Mac's native capture, encoder, decoder and viewer with TdStream, and tdloop, which measures them.
set -e
cd "$(dirname "$0")"
export MACOSX_DEPLOYMENT_TARGET=13.0
cargo build --release --lib --manifest-path ../tdstream/Cargo.toml
mkdir -p out
clang++ -std=c++17 -fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter -I../tdstream/include \
  mac/share.mm mac/view.mm mac/loop.mm ../tdstream/target/release/libtdstream.a -o out/tdloop \
  -framework Cocoa -framework Metal -framework QuartzCore -framework CoreMedia -framework CoreVideo \
  -framework VideoToolbox -framework ScreenCaptureKit -framework Security
