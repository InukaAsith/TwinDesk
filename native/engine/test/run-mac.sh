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
