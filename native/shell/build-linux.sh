#!/bin/sh
# The native shell for Linux: out/twindesk-shell, and out/twindesk-pages with its windows, which alone has WebKit.
# Needs GTK 3, WebKitGTK 4.1, Ayatana AppIndicator, libsecret and libXss (the -dev packages).
set -e
cd "$(dirname "$0")"
mkdir -p out
P="gtk+-3.0 ayatana-appindicator3-0.1 libsecret-1 xscrnsaver x11"
F="-std=c++17 -O2 -Wall -Wextra -Wno-missing-field-initializers $CXXFLAGS $(pkg-config --cflags $P webkit2gtk-4.1 | sed 's/-I/-isystem /g')"
rm -f out/*.o
for f in frame window drawn plugin system shelf main pages; do ${CXX:-c++} $F -c linux/$f.cpp -o out/$f.o & done
wait # one that failed left no .o: the next line stops
B=${OUT:-twindesk-shell}
${CXX:-c++} $CXXFLAGS out/frame.o out/drawn.o out/system.o out/shelf.o out/main.o -o out/$B $(pkg-config --libs $P) -lpthread
${CXX:-c++} $CXXFLAGS out/frame.o out/window.o out/plugin.o out/system.o out/pages.o -o out/$B-pages $(pkg-config --libs $P webkit2gtk-4.1) -lpthread
