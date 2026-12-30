#!/bin/sh
# The Mac's native capture, encoder, decoder and viewer with TdStream, and tdloop, which measures them.
set -e
cd "$(dirname "$0")"
export MACOSX_DEPLOYMENT_TARGET=13.0
cargo build --release --lib --manifest-path ../tdstream/Cargo.toml
mkdir -p out
o=$(brew --prefix openssl@3) # inside tdscreen, so a Mac needs none of its own
rtc="rtc.cpp ../tdrtc/peer.cpp ../tdrtc/sdp.cpp ../tdrtc/rtp.cpp ../tdrtc/srtp.cpp ../tdrtc/stun.cpp ../engine/loop.cpp $o/lib/libssl.a $o/lib/libcrypto.a"
for main in "mac/loop.mm -o out/tdloop" "mac/program.mm tdscreen.cpp $rtc -o out/tdscreen"; do
  clang++ -std=c++17 -fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter -Wno-missing-field-initializers -I../tdstream/include -I$o/include \
    mac/share.mm mac/view.mm $main ../tdstream/target/release/libtdstream.a \
    -framework Cocoa -framework Metal -framework QuartzCore -framework CoreMedia -framework CoreVideo \
    -framework VideoToolbox -framework ScreenCaptureKit -framework Security
done
