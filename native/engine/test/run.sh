#!/bin/sh
# The engine's C++ pieces against the JavaScript they're rewrites of, with the memory checkers. Takes half a minute.
# A seed as the argument repeats those pairing conversations.
set -e
cd "$(dirname "$0")/.."
mkdir -p out
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
ids=
for f in loop web quiet server pairing link links meshstore meshpairing meshserver discovery clip cliprules test/clip test/keeper test/finder test/guest test/host test/pairing test/meshhost test/meshpair test/json; do $cc -c $f.cpp -o "out/$(echo $f | tr / -).o" & ids="$ids $!"; done
for id in $ids; do wait "$id"; done
$cc out/loop.o out/web.o out/quiet.o out/server.o out/pairing.o out/test-host.o -o out/host-test -lssl -lcrypto
$cc out/loop.o out/pairing.o out/test-pairing.o -o out/pairing-test -lcrypto
$cc out/loop.o out/web.o out/quiet.o out/meshserver.o out/meshpairing.o out/meshstore.o out/pairing.o out/test-meshhost.o -o out/meshhost-test -lssl -lcrypto
$cc out/loop.o out/meshpairing.o out/meshstore.o out/pairing.o out/test-meshpair.o -o out/meshpair-test -lcrypto
$cc out/test-json.o -o out/json-test
$cc out/loop.o out/web.o out/quiet.o out/link.o out/links.o out/meshstore.o out/test-keeper.o -o out/keeper-test -lssl -lcrypto
$cc out/clip.o out/cliprules.o out/test-clip.o -o out/clip-test -lcrypto
$cc out/loop.o out/discovery.o out/test-finder.o -o out/finder-test
$cc out/loop.o out/web.o out/quiet.o out/link.o out/test-guest.o -o out/guest-test -lssl -lcrypto
[ -n "$WS_MODULE" ] || [ -d out/node_modules/ws ] || npm install --silent --no-save --prefix out ws@8 >/dev/null

seed=${1:-$(date +%s)}; ids= bad=
sh test/lane.sh "$seed" & ids="$ids $!"
node test/json.js out/json-test & ids="$ids $!"
node test/server.js out/host-test & ids="$ids $!"
node test/link.js out/guest-test $((seed % 1000000)) & ids="$ids $!"
node test/links.js out/keeper-test $((seed % 1000000)) & ids="$ids $!"
node test/discovery.js out/finder-test $((seed % 1000000)) & ids="$ids $!"
for k in 0 1; do node test/clip.js out/clip-test 200 $((seed % 1000000 + k * 200)) & ids="$ids $!"; done
for k in 0 1 2; do node test/pairing.js out/pairing-test 300 $((seed + k * 300)) & ids="$ids $!"; done
for id in $ids; do wait "$id" || bad=1; done
# The ones with several devices after those: both look at how long things take.
ids=
node test/meshserver.js out/meshhost-test "" $((seed % 1000000)) & ids="$ids $!"
for k in 0 1; do node test/pairing.js out/meshpair-test 300 $((seed + k * 300)) mesh & ids="$ids $!"; done
for id in $ids; do wait "$id" || bad=1; done
exit ${bad:-0}
