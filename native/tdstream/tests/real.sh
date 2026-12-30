#!/bin/sh
# TdStream from C++ over real sockets (tests/real.cpp).
set -e
cd "$(dirname "$0")/.."
cargo build --release --lib
case $(uname) in Darwin) L="-framework Security -framework CoreFoundation" ;; *) L="-lpthread -ldl -lm" ;; esac
${CXX:-c++} -std=c++17 -O2 -Wall -Wextra -Iinclude tests/real.cpp target/release/libtdstream.a $L -o target/real
./target/real
