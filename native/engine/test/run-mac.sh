#!/bin/sh
# What the Mac's own parts of the engine are tried with that needs nothing built (also on Linux).
set -e
cd "$(dirname "$0")/.."
o=$(brew --prefix openssl@3 2>/dev/null || true)
f="-std=c++17 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined ${o:+-I$o/include}"; l="${o:+-L$o/lib}"
macfw=; [ "$(uname)" != Darwin ] || macfw="-framework CoreFoundation -framework IOKit"
mkdir -p out
${CXX:-c++} $f test/appmacstop.cpp -o out/appmacstop-test -lpthread
out/appmacstop-test
${CXX:-c++} $f test/appmacfiles.cpp appmacfiles.cpp -o out/appmacfiles-test
node test/appmacfiles.js out/appmacfiles-test
${CXX:-c++} $f test/appmacfront.cpp appmacfiles.cpp fclip.cpp -o out/appmacfront-test
node test/appmacfront.js out/appmacfront-test
test/mac-drop-wire.sh
${CXX:-c++} $f test/appmachelper.cpp appmachelper.cpp helper.cpp child.cpp usbadb.cpp program.cpp places.cpp disk.cpp loop.cpp $l -o out/appmachelper-test -lcrypto -lpthread
node test/appmachelper.js out/appmachelper-test
${CXX:-c++} $f test/appmacsystem.cpp appmacsystem.cpp -framework IOKit -framework CoreFoundation -o out/appmacsystem-test
node test/appmacsystem.js out/appmacsystem-test
test/mac-drag.sh
${CXX:-c++} $f appmaccut.cpp test/appmaccut.cpp -o out/appmaccut-test -lpthread & cut=$!
${CXX:-c++} $f appmacdock.cpp test/appmacdock.cpp loop.cpp disk.cpp program.cpp $l -o out/appmacdock-test -lcrypto -lpthread & dock=$!
${CXX:-c++} $f appmacble.cpp test/appmacble.cpp ble.cpp helper.cpp child.cpp disk.cpp loop.cpp $l -o out/appmacble-test -lcrypto -lpthread & ble=$!
${CXX:-c++} $f appmacpage.cpp test/appmacpage.cpp remoteinput.cpp pcscreen.cpp -o out/appmacpage-test -lpthread
# What a Mac's window says over a shown screen.
${CXX:-c++} $f screenlook.cpp words.cpp places.cpp disk.cpp loop.cpp test/screenlook.cpp $l -o out/screenlook-test -lcrypto -lpthread & look=$!
# The Mac's settings, and every switch of its pages.
mkdir -p out/macset
for x in settings discovery portals presets keys layout lantype loop appmac; do echo $x; done | xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} ${CXX:-c++} $f -c {}.cpp -o out/macset/{}.o
${CXX:-c++} $f out/macset/*.o test/appmac.cpp $l -o out/appmac-test -lssl -lcrypto -lpthread & set=$!
${CXX:-c++} $f out/macset/*.o appmacpage.cpp remoteinput.cpp pcscreen.cpp test/appmacset.cpp $l -o out/appmacset-test -lssl -lcrypto -lpthread
wait $set
out/appmac-test
node test/appmacset.js out/appmacset-test
wait $look
node test/screenlookmac.js out/screenlook-test
${CXX:-c++} $f appmacspaces.cpp test/appmacspaces.cpp macspaces.cpp displayshots.cpp $macfw -o out/appmacspaces-test -lpthread
out/appmacspaces-test
wait $cut
out/appmaccut-test
wait $dock
node test/appmacdock.js out/appmacdock-test
wait $ble
node test/appmacble.js out/appmacble-test
out/appmacpage-test
node test/appmacengines.js out/appmacpage-test
node test/appmacplan.js out/appmacpage-test
# Your own relay, in the app (build-mac.sh made it).
if [ "$(uname)" = Darwin ] && [ -x out/twindesk-engine ]; then node test/app-relay.js && node test/app-relay.js several; fi
# Two engines that share the mouse, keys and clipboard.
if [ "$(uname)" = Darwin ] && [ -x out/twindesk-engine ]; then node test/app-mactwo.js; fi
