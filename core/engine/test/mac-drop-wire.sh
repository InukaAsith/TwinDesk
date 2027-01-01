#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
o=$(brew --prefix openssl@3 2>/dev/null || true)
${CXX:-c++} -std=c++17 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined \
  ${o:+-I$o/include} test/appmacfileswire.cpp appmacfileswire.cpp appmacfiles.cpp places.cpp disk.cpp loop.cpp program.cpp \
  ${o:+-L$o/lib} -lcrypto -lpthread -o out/appmacfileswire-test
out/appmacfileswire-test
