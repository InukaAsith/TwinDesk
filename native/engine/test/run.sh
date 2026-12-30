#!/bin/sh
# The engine's C++ pieces against the JavaScript they're rewrites of, with the memory checkers.
set -e
cd "$(dirname "$0")/.."
mkdir -p out
${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all pairing.cpp test/pairing.cpp -o out/pairing-test -lcrypto
# Four at a time; other conversations every time unless a seed is given.
n=${1:-1200}; seed=${2:-$(date +%s)}; ids=
for k in 0 1 2 3; do node test/pairing.js out/pairing-test $((n / 4)) $((seed + k * n)) & ids="$ids $!"; done
for id in $ids; do wait "$id" || bad=1; done
exit ${bad:-0}
