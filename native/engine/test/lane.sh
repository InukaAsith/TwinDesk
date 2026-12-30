#!/bin/sh
# The input lane in C++ (over native/tdfast) against shared/inputlane.js, with the memory checkers; a few seconds.
# A seed as the argument repeats the made-up input. Needs cargo.
set -e
cd "$(dirname "$0")/.."
mkdir -p out/lane
cargo build --quiet --release --manifest-path ../tdfast/Cargo.toml
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
ids=
for f in loop web turn quiet server link upgrade lantype discovery lane test/lane; do $cc -c $f.cpp -o "out/lane/$(echo $f | tr / -).o" & ids="$ids $!"; done
for id in $ids; do wait "$id"; done
$cc out/lane/*.o ../tdfast/target/release/libtdfast.a -o out/lane-test -lssl -lcrypto -lpthread -lm
exec node test/lane.js out/lane-test "$1"
