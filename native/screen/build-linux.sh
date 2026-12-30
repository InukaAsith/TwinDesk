#!/bin/sh
# Linux's native capture, encoder, decoder and viewer with TdStream, and tdloop, which measures them.
# Needs libavcodec, libavutil, libswscale, SDL2, PipeWire 0.3, and X11 with Xext, Xdamage and Xfixes (the -dev packages).
set -e
cd "$(dirname "$0")"
cargo build --release --lib --manifest-path ../tdstream/Cargo.toml
mkdir -p out
P="libavcodec libavutil libswscale sdl2 libpipewire-0.3 x11 xext xdamage xfixes"
cc="${CXX:-c++} -std=c++17 -O2 -Wall -Wextra -Wno-missing-field-initializers $CXXFLAGS -I../tdstream/include $(pkg-config --cflags $P | sed 's/-I/-isystem /g')"
ids=
for f in linux/share linux/x11 linux/pipewire linux/view linux/program linux/loop tdscreen; do $cc -c $f.cpp -o "out/$(basename $f).o" & ids="$ids $!"; done
for id in $ids; do wait "$id"; done
cd out
for main in "loop.o -o tdloop" "program.o tdscreen.o -o tdscreen"; do
  $cc share.o x11.o pipewire.o view.o ${main%% -o*} ../../tdstream/target/release/libtdstream.a -o ${main##*-o } $(pkg-config --libs $P) -lpthread -ldl -lm
done
