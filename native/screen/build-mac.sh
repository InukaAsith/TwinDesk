#!/bin/sh
# The Mac's native capture, encoder, decoder and viewer with TdStream, and tdloop, which measures them.
set -e
cd "$(dirname "$0")"
export MACOSX_DEPLOYMENT_TARGET=13.0
cargo build --release --lib --manifest-path ../tdstream/Cargo.toml
cargo build --release --lib --manifest-path ../tdvoice/Cargo.toml
mkdir -p out
o=${MAC_LIBS:+$MAC_LIBS/openssl@3}; o=${o:-$(brew --prefix openssl@3)} # inside tdscreen, so a Mac needs none of its own
u=${MAC_LIBS:+$MAC_LIBS/opus}; u=${u:-$(brew --prefix opus)}
snd="mac/sound.mm sound.cpp soundouts.cpp $u/lib/libopus.a"
rtc="rtc.cpp ../tdrtc/peer.cpp ../tdrtc/relay.cpp ../tdrtc/sdp.cpp ../tdrtc/rtp.cpp ../tdrtc/srtp.cpp ../tdrtc/stun.cpp ../engine/loop.cpp $o/lib/libssl.a $o/lib/libcrypto.a"
for main in "mac/loop.mm -o out/tdloop" "mac/program.mm tdscreen.cpp screensound.cpp $snd $rtc -o out/tdscreen"; do
  case $main in *tdloop) flags=${LOOP_FLAGS-$SCREEN_FLAGS};; *) flags=$SCREEN_FLAGS;; esac
  clang++ -std=c++17 -fobjc-arc -O2 -Wall -Wextra -Werror $flags -Wno-unused-parameter -Wno-missing-field-initializers -I../tdstream/include -I$o/include -I$u/include -I$u/include/opus \
    mac/share.mm mac/view.mm mac/fonts.mm overlay.cpp -framework CoreText $main ../tdstream/target/release/libtdstream.a \
    -framework Cocoa -framework Metal -framework QuartzCore -framework CoreMedia -framework CoreVideo \
    -framework VideoToolbox -framework ScreenCaptureKit -framework Security -framework CoreAudio -framework AudioToolbox
done
# The sound's program (test/soundreal.cpp tries its Mac part).
voice="linux/mic.cpp linux/voice.cpp linux/call.cpp ../tdvoice/target/release/libtdvoice.a"
for main in "tdsound.cpp $voice ${rtc#rtc.cpp } -o out/tdsound" "test/soundreal.cpp -o out/soundreal" ${MIC_TEST:+"test/mic-mac.mm $voice ${rtc#rtc.cpp } -framework AVFoundation -o out/mic-mac"}; do
  clang++ -std=c++17 -fobjc-arc -O2 -Wall -Wextra -Werror $SCREEN_FLAGS -Wno-unused-parameter -Wno-missing-field-initializers -I../tdstream/include -I../tdvoice/include -I$o/include -I$u/include -I$u/include/opus \
    $snd $main -framework Cocoa -framework Security -framework CoreAudio -framework AudioToolbox -framework CoreMedia -framework ScreenCaptureKit
done
