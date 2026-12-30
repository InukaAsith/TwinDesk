#!/bin/sh
# One screen shared start to finish between two C++ engines on this computer (both.js), with the memory checkers on the
# engines. Linux: on two virtual X11 screens (Xvfb), the picture read back. A Mac: on its own screen.
set -e
cd "$(dirname "$0")/.."
eng="loop web turn quiet server pairing link upgrade lantype discovery child pcscreen screen screens"
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
pixels=
if [ "$(uname)" = Darwin ]; then ./build-mac.sh
else
  ./build-linux.sh
  ${CXX:-c++} -std=c++17 -O1 -Wall -Wextra test/pixels.cpp -o out/pixels -lX11
  pixels=out/pixels
fi
ids=
for f in $eng; do $cc -c ../engine/$f.cpp -o "out/e-$f.o" & ids="$ids $!"; done
$cc -c test/both.cpp -o out/e-both.o & ids="$ids $!"
for id in $ids; do wait "$id"; done
$cc out/e-*.o -o out/both-test -lssl -lcrypto
node test/both.js out/both-test out/tdscreen $pixels
