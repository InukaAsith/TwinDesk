#!/bin/sh
# The input lane in C++ (over native/tdfast) against shared/inputlane.js, with the memory checkers; a few seconds.
# A seed as the argument repeats the made-up input. Needs cargo.
set -e
cd "$(dirname "$0")/.."
mkdir -p out/lane
rm -f out/lane/*.o
cargo build --quiet --release --manifest-path ../tdfast/Cargo.toml
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
ids=
for f in loop web turn quiet server link upgrade lantype discovery lane test/lane input test/input http; do $cc -c $f.cpp -o "out/lane/$(echo $f | tr / -).o" & ids="$ids $!"; done
for id in $ids; do wait "$id"; done
# The mouse never waits: whatever the main thread does.
$cc out/lane/loop.o out/lane/lane.o out/lane/input.o out/lane/test-input.o ../tdfast/target/release/libtdfast.a -o out/input-test -lssl -lcrypto -lpthread -lm
out/input-test
rm out/lane/test-input.o
$cc out/lane/*.o ../tdfast/target/release/libtdfast.a -o out/lane-test -lssl -lcrypto -lpthread -lm
$cc out/lane/lane.o out/lane/loop.o test/laneorder.cpp ../tdfast/target/release/libtdfast.a -o out/laneorder-test -lssl -lcrypto -lpthread -lm
out/laneorder-test $1
exec node test/lane.js out/lane-test "$1"
