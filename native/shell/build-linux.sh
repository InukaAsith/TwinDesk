#!/bin/sh
# The native shell for Linux. Needs GTK 3, WebKitGTK 4.1, Ayatana AppIndicator, libsecret and libXss (the -dev packages).
set -e
cd "$(dirname "$0")"
mkdir -p out
P="gtk+-3.0 webkit2gtk-4.1 ayatana-appindicator3-0.1 libsecret-1 xscrnsaver x11"
F="-std=c++17 -O2 -Wall -Wextra -Wno-missing-field-initializers $CXXFLAGS $(pkg-config --cflags $P | sed 's/-I/-isystem /g')"
rm -f out/*.o
for f in window plugin system shelf main; do ${CXX:-c++} $F -c linux/$f.cpp -o out/$f.o & done
wait # one that failed left no .o: the next line stops
${CXX:-c++} $CXXFLAGS out/window.o out/plugin.o out/system.o out/shelf.o out/main.o -o out/${OUT:-twindesk-shell} $(pkg-config --libs $P) -lpthread
