#!/bin/sh
# run.sh's lines for the logs, the watchdog, the Debug tab, chats and history, on a Mac (CXX: with OpenSSL's folders). A seed repeats it.
set -e
cd "$(dirname "$0")/.."
mkdir -p out
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
printf '%s\n' applog watchdog peerlogs meshdebug debuglocal debugdesk devctl devlocal perf deckhost history chats cliprules safe disk loop program test/debug test/debuglocal test/debugdesk test/devctl test/watchdog test/history test/chats test/searchindex |
  xargs -P 4 -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
$cc out/applog.o out/watchdog.o out/peerlogs.o out/meshdebug.o out/disk.o out/loop.o out/test-debug.o -o out/debug-test -lcrypto
$cc out/applog.o out/debuglocal.o out/program.o out/disk.o out/loop.o out/test-debuglocal.o -o out/debuglocal-test -lcrypto
$cc out/applog.o out/debugdesk.o out/meshdebug.o out/loop.o out/test-debugdesk.o -o out/debugdesk-test -lcrypto
$cc out/devctl.o out/devlocal.o out/perf.o out/deckhost.o out/program.o out/loop.o out/test-devctl.o -o out/devctl-test
$cc out/applog.o out/watchdog.o out/loop.o out/test-watchdog.o -o out/watchdog-test
$cc out/history.o out/cliprules.o out/disk.o out/loop.o out/safe.o out/test-history.o -o out/history-test -lcrypto -framework Security -framework CoreFoundation
$cc out/chats.o out/test-chats.o -o out/chats-test -lcrypto
$cc out/test-searchindex.o -o out/searchindex-test
n=$((${1:-$(date +%s)} % 1000000)); bad=; ids=
for c in "node test/debug.js out/debug-test 40 $n" "node test/debuglocal.js out/debuglocal-test 400 $n" "node test/debugdesk.js out/debugdesk-test 20 $n" out/watchdog-test "out/devctl-test real" "node test/devctl.js out/devctl-test 60 $n" "node test/history.js out/history-test 30 $n" "node test/chats.js out/chats-test 40 $n" "node test/searchindex.js out/searchindex-test"; do
  sh -c "$c" & ids="$ids $!"
done
for id in $ids; do wait "$id" || bad=1; done
exit ${bad:-0}
