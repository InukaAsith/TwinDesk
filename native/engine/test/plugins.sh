#!/bin/sh
# Plugins and the Local API, C++ against today's, with the memory checkers. A seed repeats the random parts.
set -e
cd "$(dirname "$0")/.."
mkdir -p out/plugins
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
printf '%s\n' loop web disk http places layout layoutsync cliprules plugmodel plugstore localapi child plugrun plughost plugins test/plugmodel test/localapi test/plughost test/plugins |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/plugins/$(echo {} | tr / -).o"' "$cc"
o=out/plugins; js=
for f in quickjs libregexp libunicode dtoa; do # the script engine, as its makers build it
  js="$js $o/js-$f.o"
  [ $o/js-$f.o -nt quickjs/$f.c ] || ${CC:-cc} -O2 -g -w -D_GNU_SOURCE -c quickjs/$f.c -o $o/js-$f.o
done
$cc $o/loop.o $o/disk.o $o/places.o $o/plugmodel.o $o/child.o $o/plugrun.o $o/plughost.o $o/test-plughost.o $js -o out/plughost-test -lcrypto -lpthread -lm
$cc $o/loop.o $o/disk.o $o/places.o $o/plugmodel.o $o/plugstore.o $o/test-plugmodel.o -o out/plugmodel-test -lcrypto -lpthread
$cc $o/loop.o $o/web.o $o/disk.o $o/http.o $o/places.o $o/layout.o $o/layoutsync.o $o/cliprules.o $o/localapi.o $o/test-localapi.o -o out/localapi-test -lssl -lcrypto -lpthread

$cc $o/loop.o $o/disk.o $o/places.o $o/plugmodel.o $o/plugstore.o $o/child.o $o/plugrun.o $o/plughost.o $o/plugins.o $o/test-plugins.o $js -o out/plugins-test -lcrypto -lpthread -lm

seed=$((${1:-$(date +%s)} % 1000000)); ids= bad=
node test/plugmodel.js out/plugmodel-test "$seed" & ids="$ids $!"
node test/localapi.js out/localapi-test "$seed" & ids="$ids $!"
node test/plughost.js out/plughost-test "$seed" 400 & ids="$ids $!"
node test/plugins.js out/plugins-test "$seed" 150 & ids="$ids $!"
for id in $ids; do wait "$id" || bad=1; done
exit ${bad:-0}
