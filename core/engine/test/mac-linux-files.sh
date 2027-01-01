#!/bin/sh
# After build-linux.sh. Only the Mac peer's session identity and file stack
# change. Both processes use the Linux system services and the test window.
set -eu
cd "$(dirname "$0")/.."
cxx=${CXX:-c++}
$cxx -std=c++17 -Wall -Wextra -Werror -Wno-missing-field-initializers -O0 -ffunction-sections -fdata-sections \
  -DTD_TEST_MAC_FILES -c app.cpp -o out/mac-files.o
set -- out/mac-files.o
for obj in out/app/*.o; do
  if [ "$obj" != out/app/app.o ]; then set -- "$@" "$obj"; fi
done
$cxx -Wl,--gc-sections "$@" ../tdfast/target/release/libtdfast.a -o out/mac-files-engine \
  -lssl -lcrypto -lpng $(pkg-config --libs xcb xcb-xfixes) -ldl -lpthread -lm
timeout 65 node test/app-macpair.js --mixed
