#!/bin/sh
# TdStream from C++ over real sockets (tests/real.cpp).
set -e
cd "$(dirname "$0")/.."
cargo build --release --lib
case $(uname) in Darwin) L="-framework Security -framework CoreFoundation" ;; *) L="-lpthread -ldl -lm" ;; esac
${CXX:-c++} -std=c++17 -O2 -Wall -Wextra -Iinclude tests/real.cpp target/release/libtdstream.a $L -o target/real
# Again, twice at most, when the machine itself stood still meanwhile (3).
for k in 1 2 3; do r=0; ./target/real || r=$?; [ $r = 3 ] || exit $r; done
exit 1
