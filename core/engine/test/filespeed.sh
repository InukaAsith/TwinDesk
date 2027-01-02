#!/bin/sh
# How fast files go (filespeed.js), with the engine built as for speed.  filespeed.sh [MB] [files]
# RATE=800mbit: on a line of that rate. Linux, as root, with tc (iproute2).
set -e
cd "$(dirname "$0")/.."
mkdir -p out/filespeed
for f in loop web disk http files fx2engine fx2 test/mover; do
  ${CXX:-c++} -std=c++17 -O2 -c $f.cpp -o "out/filespeed/$(echo $f | tr / -).o"
done
${CXX:-c++} out/filespeed/*.o -o out/filespeed/mover -lssl -lcrypto -lpthread
if [ -n "$RATE" ]; then
  exec unshare -n sh -c 'ip link set lo up mtu 1500; tc qdisc add dev lo root tbf rate '"$RATE"' burst 128k latency 20ms; exec node test/filespeed.js out/filespeed/mover "$@"' sh "$@"
fi
exec node test/filespeed.js out/filespeed/mover "$@"
