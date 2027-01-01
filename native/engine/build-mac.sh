#!/bin/sh
# TwinDesk without Node.js on the Mac (app.cpp): out/twindesk-engine, which the window starts instead of Node:
#   native/shell/out/TwinDesk.app/Contents/MacOS/twindesk-shell --engine=native/engine/out/twindesk-engine --app=mac
# Needs Homebrew's openssl@3 and libpng (both go inside, so a Mac needs none of its own), and cargo.
set -e
cd "$(dirname "$0")"
export MACOSX_DEPLOYMENT_TARGET=13.0
mkdir -p out/app
cargo build --quiet --release --manifest-path ../tdfast/Cargo.toml
o=${MAC_LIBS:+$MAC_LIBS/openssl@3}; o=${o:-$(brew --prefix openssl@3)} # MAC_LIBS: ../mac-libs.sh
p=${MAC_LIBS:+$MAC_LIBS/libpng}; p=${p:-$(brew --prefix libpng)}
F="-std=c++17 -Os -Wall -Wextra -Wno-missing-field-initializers -I$o/include -I$p/include $CXXFLAGS"
quick=" $(cat quick.txt) " # built for speed and linked first, the rest for size: see build-linux.sh
# All of the engine but the programs of their own and the other systems' parts; the linker leaves out what isn't used.
rm -f out/app/*.o
for f in *.cpp *.mm; do
  case $f in engine.cpp | fullkvmd.cpp | machine.cpp | *_win.cpp | *_linux.cpp | fetch_curl.cpp | board_x11.cpp | board_wl.cpp | kvmservice.cpp) ;; *) echo "$f";; esac
done | xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c 'case $1 in *.mm) a=-fobjc-arc;; esac; case "$2" in *" ${1%.*} "*) a="$a -O2";; esac; clang++ $0 $a -c "$1" -o "out/app/${1%.*}.o"' "$F" {} "$quick"
# QuickJS, for plugins and Drive's names, as its makers build it.
for f in quickjs libregexp libunicode dtoa; do clang -O2 -w -D_GNU_SOURCE $CFLAGS -c quickjs/$f.c -o out/app/$f.o; done
clang++ $F -O2 -w -c ../ada/ada.cpp -o out/app/ada.o
first=$(for f in $quick; do echo out/app/$f.o; done)
clang++ $CXXFLAGS -Wl,-dead_strip $first $(ls out/app/*.o | grep -vxF "$(printf '%s\n' $first)") ../tdfast/target/release/libtdfast.a "$o/lib/libssl.a" "$o/lib/libcrypto.a" "$p/lib/libpng.a" -lz \
  -framework Cocoa -framework Security -framework CoreFoundation -framework SystemConfiguration -framework IOKit -o out/twindesk-engine
