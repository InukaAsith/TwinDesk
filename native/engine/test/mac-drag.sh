#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p out
o=$(brew --prefix openssl@3 2>/dev/null || true)
cc -O2 -w -D_GNU_SOURCE -c quickjs/libunicode.c -o out/mac-drag-unicode.o
${CXX:-c++} -std=c++17 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined \
  ${o:+-I$o/include} test/appmacdrag.cpp appmacdrag.cpp nfc.cpp out/mac-drag-unicode.o places.cpp disk.cpp loop.cpp \
  ${o:+-L$o/lib} -lcrypto -lpthread -o out/appmacdrag-test
node test/appmacdrag.js out/appmacdrag-test
