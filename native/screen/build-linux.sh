#!/bin/sh
# Linux's native capture, encoder, decoder and viewer with TdStream, and tdloop, which measures them.
# Needs libavcodec, libavutil, libswscale, SDL2, PipeWire 0.3, and X11 with Xext, Xdamage and Xfixes (the -dev packages).
set -e
cd "$(dirname "$0")"
cargo build --release --lib --manifest-path ../tdstream/Cargo.toml
mkdir -p out
P="libavcodec libavutil libswscale sdl2 libpipewire-0.3 x11 xext xdamage xfixes"
${CXX:-c++} -std=c++17 -O2 -Wall -Wextra -Wno-missing-field-initializers $CXXFLAGS -I../tdstream/include $(pkg-config --cflags $P | sed 's/-I/-isystem /g') \
  linux/share.cpp linux/x11.cpp linux/pipewire.cpp linux/view.cpp linux/loop.cpp ../tdstream/target/release/libtdstream.a -o out/tdloop \
  $(pkg-config --libs $P) -lpthread -ldl -lm
