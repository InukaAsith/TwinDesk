#!/bin/sh
# The engine's C++ pieces against the JavaScript they're rewrites of, with the memory checkers. Takes two minutes.
# A seed as the argument repeats those pairing conversations.
set -e
cd "$(dirname "$0")/.."
mkdir -p out
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
ids=
for f in loop web http pcscreen screen test/pcscreen quiet server pairing link links discovery test/keeper test/finder test/guest test/host test/pairing test/json; do $cc -c $f.cpp -o "out/$(echo $f | tr / -).o" & ids="$ids $!"; done
for id in $ids; do wait "$id"; done
$cc out/loop.o out/web.o out/http.o out/quiet.o out/server.o out/pairing.o out/test-host.o -o out/host-test -lssl -lcrypto
$cc out/loop.o out/pairing.o out/test-pairing.o -o out/pairing-test -lcrypto
$cc out/test-json.o -o out/json-test
$cc out/loop.o out/web.o out/quiet.o out/link.o out/links.o out/test-keeper.o -o out/keeper-test -lssl -lcrypto
$cc out/loop.o out/discovery.o out/test-finder.o -o out/finder-test
$cc out/loop.o out/web.o out/quiet.o out/link.o out/test-guest.o -o out/guest-test -lssl -lcrypto
$cc out/pcscreen.o out/screen.o out/test-pcscreen.o -o out/pcscreen-test
[ -n "$WS_MODULE" ] || [ -d out/node_modules/ws ] || npm install --silent --no-save --prefix out ws@8 >/dev/null

seed=${1:-$(date +%s)}; ids= bad=
sh test/lane.sh "$seed" & ids="$ids $!"
node test/json.js out/json-test & ids="$ids $!"
node test/server.js out/host-test & ids="$ids $!"
node test/link.js out/guest-test $((seed % 1000000)) & ids="$ids $!"
node test/links.js out/keeper-test $((seed % 1000000)) & ids="$ids $!"
node test/discovery.js out/finder-test $((seed % 1000000)) & ids="$ids $!"
node test/pcscreen.js out/pcscreen-test $((seed % 1000000)) & ids="$ids $!"
for k in 0 1 2; do node test/pairing.js out/pairing-test 300 $((seed + k * 300)) & ids="$ids $!"; done
for id in $ids; do wait "$id" || bad=1; done
test/files.sh "$seed" || bad=1 # by itself: it moves a lot, and the ones above look at the clock
exit ${bad:-0}
