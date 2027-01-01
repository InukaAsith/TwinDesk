#!/bin/sh
# Plugins and the Local API, C++ against today's, with the memory checkers. A seed repeats the random parts.
set -e
cd "$(dirname "$0")/.."
mkdir -p out/plugins
if [ "$(uname)" = Darwin ]; then net="-fobjc-arc fetch_mac.mm"; sys="-framework Foundation -framework CoreServices"; else net=fetch_curl.cpp; sys=-ldl; fi
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
printf '%s\n' loop web disk http places layout layoutsync cliprules plugmodel plugstore localapi child plugrun plugfiles plugsys plugwatch program http fetch plughost plugapp deck deckmodel plugins test/plugmodel test/localapi test/plughost test/plugins |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/plugins/$(echo {} | tr / -).o"' "$cc"
o=out/plugins; js=
$cc -c $net -o $o/fetch-net.o
[ $o/ada.o -nt ../ada/ada.cpp ] || ${CXX:-c++} -std=c++17 -O2 -w -c ../ada/ada.cpp -o $o/ada.o
for f in quickjs libregexp libunicode dtoa; do # the script engine, as its makers build it
  js="$js $o/js-$f.o"
  [ $o/js-$f.o -nt quickjs/$f.c ] || ${CC:-cc} -O2 -g -w -D_GNU_SOURCE -c quickjs/$f.c -o $o/js-$f.o
done
js="$js $o/plugrun.o $o/plugfiles.o $o/plugsys.o $o/plugwatch.o $o/program.o $o/web.o $o/http.o $o/fetch.o $o/fetch-net.o $o/ada.o"
$cc $o/loop.o $o/disk.o $o/places.o $o/plugmodel.o $o/plugstore.o $o/child.o $o/plughost.o $o/plugapp.o $o/deck.o $o/deckmodel.o $o/test-plughost.o $js -o out/plughost-test -lssl -lcrypto $sys -lpthread -lm
$cc $o/loop.o $o/disk.o $o/places.o $o/plugmodel.o $o/plugstore.o $o/test-plugmodel.o -o out/plugmodel-test -lcrypto -lpthread
$cc $o/loop.o $o/web.o $o/disk.o $o/http.o $o/places.o $o/layout.o $o/layoutsync.o $o/cliprules.o $o/localapi.o $o/test-localapi.o -o out/localapi-test -lssl -lcrypto -lpthread

$cc $o/loop.o $o/disk.o $o/places.o $o/plugmodel.o $o/plugstore.o $o/child.o $o/plughost.o $o/plugins.o $o/test-plugins.o $js -o out/plugins-test -lssl -lcrypto $sys -lpthread -lm

seed=$((${1:-$(date +%s)} % 1000000)); ids= bad=
node test/plugmodel.js out/plugmodel-test "$seed" & ids="$ids $!"
node test/localapi.js out/localapi-test "$seed" & ids="$ids $!"
node test/plughost.js out/plughost-test "$seed" 400 & ids="$ids $!"
node test/plugins.js out/plugins-test "$seed" 150 & ids="$ids $!"
node test/plugapp.js check & ids="$ids $!"
for part in files phones; do node test/plugpeers.js out/plughost-test $part & ids="$ids $!"; done
for os in win linux mac; do node test/plugservices.js out/plughost-test $os & ids="$ids $!"; done
for part in files streams web sockets numbers words threads programs databases; do node test/plugnode.js out/plugins-test "$part" & ids="$ids $!"; done
if [ "$(uname)" = Linux ]; then # again, with no room to send now and then
  ${CC:-cc} -shared -fPIC -o out/noroom.so test/noroom.c -ldl
  ASAN_OPTIONS="$ASAN_OPTIONS:verify_asan_link_order=0" LD_PRELOAD="$PWD/out/noroom.so" node test/plugnode.js out/plugins-test sockets & ids="$ids $!"
fi
for id in $ids; do wait "$id" || bad=1; done
exit ${bad:-0}
