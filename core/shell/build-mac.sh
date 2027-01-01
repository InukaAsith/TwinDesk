#!/bin/sh
# The native shell for the Mac: out/TwinDesk Shell.app (notifications and permissions go by the app), and
# out/twindesk-shell, a link to the program in it. ASAN=1: with the address and undefined-behaviour checkers.
set -e
cd "$(dirname "$0")"
export MACOSX_DEPLOYMENT_TARGET=12.0
A="out/TwinDesk Shell.app/Contents"
rm -rf "out/TwinDesk Shell.app" out/mac-*.o
mkdir -p "$A/MacOS"
F="-std=c++17 -fobjc-arc -O2 -Wall -Wextra -Werror -Wno-unused-parameter -Wno-missing-field-initializers -ferror-limit=0 $CXXFLAGS"
[ "$ASAN" ] && F="$F -O1 -g -fno-omit-frame-pointer -fsanitize=address,undefined -fno-sanitize-recover=undefined"
for f in window drawn plugin system shelf main; do clang++ $F -c mac/$f.mm -o out/mac-$f.o & done
wait # one that failed left no .o: the next line stops
clang++ $F out/mac-window.o out/mac-drawn.o out/mac-plugin.o out/mac-system.o out/mac-shelf.o out/mac-main.o -o "$A/MacOS/twindesk-shell" -framework Cocoa -framework WebKit -framework Carbon -framework IOKit \
  -framework AVFoundation -framework QuickLookThumbnailing -framework ServiceManagement -framework UniformTypeIdentifiers -framework UserNotifications -framework Security -framework ImageIO -weak_framework ScreenCaptureKit
cp mac/Info.plist "$A/"
codesign --force -s - "out/TwinDesk Shell.app"
ln -sf "TwinDesk Shell.app/Contents/MacOS/twindesk-shell" out/twindesk-shell
