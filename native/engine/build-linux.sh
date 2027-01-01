#!/bin/sh
# TwinDesk without Node.js on Linux (app.cpp): out/twindesk-engine, which the window starts instead of Node:
#   native/shell/out/twindesk-shell --engine=native/engine/out/twindesk-engine --app=linux
# Needs OpenSSL, xcb with xfixes, and libpng (the -dev packages), and cargo.
set -e
cd "$(dirname "$0")"
mkdir -p out/app
cargo build --quiet --release --manifest-path ../tdfast/Cargo.toml
F="-std=c++17 -Os -Wall -Wextra -Wno-missing-field-initializers $CXXFLAGS"
# What a mouse's move, a sound, a picture or a file goes through is built for speed (quick.txt) and linked first, so that what
# others share with it is its copy; the rest, two thirds of the engine, for size.
quick=" $(cat quick.txt) "
# All of the engine but the programs of their own and the other systems' parts; the linker leaves out what isn't used.
rm -f out/app/*.o
for f in *.cpp; do
  case $f in engine.cpp | fullkvmd.cpp | machine.cpp | *_win.cpp | *_mac.cpp) ;; *) echo "${f%.cpp}";; esac
done | xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c 'case "$1" in *" $2 "*) s=-O2;; *) s=;; esac; $0 $s -ffunction-sections -fdata-sections -c $2.cpp -o out/app/$2.o' "${CXX:-c++} $F" "$quick" {}
# QuickJS, for plugins and Drive's names, as its makers build it.
for f in quickjs libregexp libunicode dtoa; do ${CC:-cc} -O2 -w -D_GNU_SOURCE $CFLAGS -ffunction-sections -fdata-sections -c quickjs/$f.c -o out/app/$f.o; done
${CXX:-c++} $F -O2 -w -c ../ada/ada.cpp -o out/app/ada.o
first=$(for f in $quick; do echo out/app/$f.o; done)
${CXX:-c++} $CXXFLAGS -Wl,--gc-sections $first $(ls out/app/*.o | grep -vxF "$(printf '%s\n' $first)") ../tdfast/target/release/libtdfast.a -o out/twindesk-engine -lssl -lcrypto -lpng $(pkg-config --libs xcb xcb-xfixes) -ldl -lpthread -lm
# The Full KVM service (fullkvmd.cpp), a small program of its own that root runs.
mkdir -p out/kvmd
for f in fullkvmd kvmservice unlockservice unlockkeys stream program places disk loop; do echo $f; done | xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} ${CXX:-c++} $F -ffunction-sections -fdata-sections -c {}.cpp -o out/kvmd/{}.o
${CXX:-c++} $CXXFLAGS -Wl,--gc-sections out/kvmd/*.o -o out/twindesk-fullkvmd -lcrypto -lpthread
# The program at the login screen (machine.cpp), which that service starts.
${CXX:-c++} $F -ffunction-sections -fdata-sections -c machine.cpp -o out/kvmd-machine.o
${CXX:-c++} $CXXFLAGS -Wl,--gc-sections out/kvmd-machine.o $first $(ls out/app/*.o | grep -v '/app\.o$' | grep -vxF "$(printf '%s\n' $first)") ../tdfast/target/release/libtdfast.a -o out/twindesk-machine -lssl -lcrypto -lpng $(pkg-config --libs xcb xcb-xfixes) -ldl -lpthread -lm
