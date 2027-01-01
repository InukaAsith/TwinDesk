#!/bin/sh
# Linux's native capture, encoder, decoder and viewer with TdStream, and tdloop, which measures them.
# Needs libopus, libpulse, libavcodec, libavutil, libswscale, SDL2, Pango, PipeWire 0.3, GLib (gio-unix), wayland-client, OpenSSL, and X11 with Xext, Xdamage, Xfixes, Xcomposite and Xi (the -dev packages).
set -e
cd "$(dirname "$0")"
cargo build --release --lib --manifest-path ../tdstream/Cargo.toml
cargo build --release --lib --manifest-path ../tdvoice/Cargo.toml
mkdir -p out
A="libavcodec libavutil libswscale" # or FFMPEG_STATIC: how to link them (linux/installer/build-programs.sh)
P="sdl2 pangocairo libpipewire-0.3 x11 xext xdamage xfixes xcomposite xi openssl opus libpulse"
S="opus libpulse openssl"
G="gio-unix-2.0 wayland-client" # tdscreen's own
cc="${CXX:-c++} -std=c++17 -O2 -Wall -Wextra -Wno-missing-field-initializers $CXXFLAGS -I../tdstream/include -I../tdvoice/include $(pkg-config --cflags $A $P $G | sed 's/-I/-isystem /g')"
ids=
$cc -c linux/sound.cpp -o out/pulse.o & ids="$ids $!"
for f in linux/share linux/x11 linux/kde kdeframes linux/pipewire linux/portal linux/portalask linux/outputs linux/view linux/fonts linux/framegen overlay linux/program linux/loop tdscreen rtc screensound sound soundouts tdsound linux/mic linux/voice linux/call test/soundreal; do $cc -c $f.cpp -o "out/$(basename $f).o" & ids="$ids $!"; done
for f in tdrtc/peer tdrtc/relay tdrtc/sdp tdrtc/rtp tdrtc/srtp tdrtc/stun engine/loop; do $cc -c ../$f.cpp -o "out/rtc-$(basename $f).o" & ids="$ids $!"; done
for id in $ids; do wait "$id"; done
cd out
for main in "loop.o -o tdloop" "program.o portal.o outputs.o tdscreen.o kde.o kdeframes.o rtc.o screensound.o sound.o soundouts.o pulse.o rtc-peer.o rtc-relay.o rtc-sdp.o rtc-rtp.o rtc-srtp.o rtc-stun.o rtc-loop.o -o tdscreen"; do
  $cc share.o x11.o pipewire.o portalask.o view.o fonts.o framegen.o overlay.o ${main%% -o*} ../../tdstream/target/release/libtdstream.a -o ${main##*-o } ${FFMPEG_STATIC:+-L$(pkg-config --variable=libdir libavcodec) }${FFMPEG_STATIC:-$(pkg-config --libs $A)} $(pkg-config --libs $P) $(case $main in *tdscreen) pkg-config --libs $G;; esac) -lpthread -ldl -lm
done
${CXX:-c++} tdsound.o sound.o soundouts.o pulse.o rtc-*.o mic.o voice.o call.o ../../tdvoice/target/release/libtdvoice.a -o tdsound $CXXFLAGS $(pkg-config --libs $S) -lpthread -ldl -lm
${CXX:-c++} soundreal.o sound.o pulse.o -o soundreal $CXXFLAGS $(pkg-config --libs $S) -lpthread
