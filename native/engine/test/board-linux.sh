#!/bin/sh
# On Linux: board_x11.cpp against Electron's clipboard, on an X server of its own (Xvfb). ELECTRON=<path to electron>
set -e
cd "$(dirname "$0")/.."
mkdir -p out
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
ids=
for f in loop clip cliprules png board_x11 test/board; do $cc -c $f.cpp -o "out/$(echo $f | tr / -)-x.o" & ids="$ids $!"; done
for id in $ids; do wait "$id"; done
$cc out/loop-x.o out/clip-x.o out/cliprules-x.o out/png-x.o out/board_x11-x.o out/test-board-x.o -o out/board-test -lcrypto -lxcb -lpng -lpthread
env -u WAYLAND_DISPLAY xvfb-run -a node test/board.js out/board-test
