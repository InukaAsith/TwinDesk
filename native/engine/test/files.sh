#!/bin/sh
# Files over HTTPS and in ranges, C++ against today's, with the memory checkers. A seed repeats the random parts.
set -e
cd "$(dirname "$0")/.."
mkdir -p out/files
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
ids= o=
for f in loop web disk http files fx2engine fx2 filesmesh places partials transfers receive outbox test/mover test/meshmover test/keeping test/receiving test/queueing; do
  case $f in filesmesh | places | partials | transfers | receive | outbox | test/*) ;; *) o="$o out/files/$f.o";; esac
  $cc -c $f.cpp -o "out/files/$(basename $f).o" & ids="$ids $!"
done
for id in $ids; do wait "$id"; done
$cc $o out/files/mover.o -o out/mover-test -lssl -lcrypto -lpthread
$cc $o out/files/filesmesh.o out/files/meshmover.o -o out/meshmover-test -lssl -lcrypto -lpthread
$cc $o out/files/places.o out/files/partials.o out/files/keeping.o -o out/keeping-test -lssl -lcrypto -lpthread
$cc $o out/files/places.o out/files/partials.o out/files/transfers.o out/files/receive.o out/files/receiving.o -o out/receiving-test -lssl -lcrypto -lpthread
$cc $o out/files/places.o out/files/partials.o out/files/transfers.o out/files/outbox.o out/files/queueing.o -o out/outbox-test -lssl -lcrypto -lpthread

seed=${1:-$(date +%s)}; ids= bad=
cpus=$(getconf _NPROCESSORS_ONLN)
for part in waits moves0 moves1 moves2; do
  node test/files.js out/mover-test $part $((seed % 1000000)) & ids="$ids $!"
  [ "$cpus" -ge 4 ] || [ $part = waits ] || { for id in $ids; do wait "$id" || bad=1; done; ids=; } # a small one: one after the other
done
for id in $ids; do wait "$id" || bad=1; done; ids=
for half in fx2 fx; do # several devices
  node test/filesmesh.js out/meshmover-test $half & ids="$ids $!"
  [ "$cpus" -ge 4 ] || { wait "$!" || bad=1; ids=; }
done
node test/keeping.js out/keeping-test 100 $((seed % 1000000)) & ids="$ids $!" # names, half-received files
node test/receive.js out/receiving-test 30 $((seed % 1000000)) & ids="$ids $!" # who takes them
node test/outbox.js out/outbox-test 200 $((seed % 1000000)) & ids="$ids $!" # what waits to go
for id in $ids; do wait "$id" || bad=1; done
exit ${bad:-0}
