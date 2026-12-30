#!/bin/sh
# The engine's C++ pieces against the JavaScript they're rewrites of, with the memory checkers.
set -e
cd "$(dirname "$0")/.."
mkdir -p out
${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all pairing.cpp test/pairing.cpp -o out/pairing-test -lcrypto
node test/pairing.js out/pairing-test "$@"
