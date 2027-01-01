#!/bin/sh
# Files over HTTPS and in ranges, C++ against today's, with the memory checkers. A seed repeats the random parts.
set -e
cd "$(dirname "$0")/.."
mkdir -p out/files
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
ids= o=
watching() { [ "$(uname)" != Darwin ] || echo "-framework CoreServices -framework CoreFoundation"; } # plugwatch: folders, on Mac
for f in loop web disk http files fx2engine fx2 filesmesh places partials transfers receive outbox drop dragin program fm identity safe test/dragging test/queueing test/sending test/joined test/mover test/meshmover test/keeping test/receiving nfc plugwatch drive drivelink drivehost test/drive smb test/smb; do
  case $f in filesmesh | places | partials | transfers | receive | outbox | drop | dragin | program | fm | identity | safe | nfc | plugwatch | drive* | smb | test/*) ;; *) o="$o out/files/$f.o";; esac
  $cc -c $f.cpp -o "out/files/$(echo $f | tr / -).o" & ids="$ids $!"
done
cc -O2 -w -D_GNU_SOURCE -c quickjs/libunicode.c -o out/files/libunicode.o & ids="$ids $!"
for id in $ids; do wait "$id"; done
$cc $o out/files/test-mover.o -o out/mover-test -lssl -lcrypto -lpthread
$cc $o out/files/filesmesh.o out/files/test-meshmover.o -o out/meshmover-test -lssl -lcrypto -lpthread
$cc $o out/files/places.o out/files/partials.o out/files/test-keeping.o -o out/keeping-test -lssl -lcrypto -lpthread
$cc $o out/files/places.o out/files/partials.o out/files/transfers.o out/files/receive.o out/files/test-receiving.o -o out/receiving-test -lssl -lcrypto -lpthread
$cc $o out/files/places.o out/files/nfc.o out/files/libunicode.o out/files/plugwatch.o out/files/drive.o out/files/drivelink.o out/files/drivehost.o out/files/test-drive.o -o out/drive-test -lssl -lcrypto -lpthread $(watching)
$cc $o out/files/places.o out/files/program.o out/files/smb.o out/files/test-smb.o -o out/smb-test -lssl -lcrypto -lpthread
$cc $o out/files/places.o out/files/program.o out/files/dragin.o out/files/fm.o out/files/test-dragging.o -o out/dragin-test -lssl -lcrypto -lpthread
keys=; [ "$(uname)" != Darwin ] || keys="-framework Security -framework CoreFoundation" # the Keychain, in safe
send="$o out/files/places.o out/files/partials.o out/files/transfers.o out/files/outbox.o"
$cc $send out/files/test-queueing.o -o out/outbox-test -lssl -lcrypto -lpthread
$cc $send out/files/drop.o out/files/test-sending.o -o out/sending-test -lssl -lcrypto -lpthread
$cc $send out/files/drop.o out/files/receive.o out/files/identity.o out/files/safe.o out/files/test-joined.o -o out/joined-test -lssl -lcrypto -lpthread $keys

$cc $send out/files/drop.o out/files/receive.o out/files/filesmesh.o out/files/dragin.o out/files/program.o out/files/fm.o filebox.cpp appmacdrag.cpp out/files/nfc.o out/files/libunicode.o test/appmacbox.cpp -o out/appmacbox-test -lssl -lcrypto -lpthread
out/appmacbox-test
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
for id in $ids; do wait "$id" || bad=1; done; ids=
node test/dragin.js out/dragin-test 14 $((seed % 1000000)) & ids="$ids $!" # files dragged here
node test/sending.js out/sending-test 15 $((seed % 1000000)) & ids="$ids $!" # who sends them
rm -rf out/joined && mkdir out/joined
out/joined-test out/joined 10 $((seed % 1000000)) 2> out/joined.log & ids="$ids $!" # files whole, from C++ to C++
for id in $ids; do wait "$id" || bad=1; done
ids=
node test/drive.js out/drive-test engine 150 $((seed % 1000000)) & ids="$ids $!" # TwinDesk Drive
for on in linux windows mac; do node test/smb.js out/smb-test $on 150 $((seed % 1000000)) & ids="$ids $!"; done # network folders
for kinds in ccc cjc jcj; do node test/drive.js out/drive-test mesh $kinds 2 $((seed % 1000000)) & ids="$ids $!"; done
for id in $ids; do wait "$id" || bad=1; done
test/plugins.sh "$seed" || bad=1
exit ${bad:-0}
