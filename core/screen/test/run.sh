#!/bin/sh
# One screen shared start to finish between two C++ engines on this computer (both.js), with the memory checkers on the
# engines. Linux: on two virtual X11 screens (Xvfb), the picture read back. A Mac: on its own screen.
# BUILT=1: only runs what is built. `run.sh both`: only builds.
set -e
cd "$(dirname "$0")/.."
eng="loop web turn quiet server pairing link upgrade lantype discovery child pcscreen screen screenlook screens sender http"
alone="engine remoteinput helper safe identity" # … and what engine.cpp, the engine by itself, needs more
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
pixels=
[ "$(uname)" = Darwin ] || pixels=out/pixels
if [ -z "$BUILT" ]; then
if [ "$(uname)" = Darwin ]; then ./build-mac.sh
else
  ./build-linux.sh
  ${CXX:-c++} -std=c++17 -O1 -Wall -Wextra test/pixels.cpp -o out/pixels -lX11
  $cc test/penx11.cpp -o out/penx11-test -lX11 -lXi -lXtst -pthread
  $cc test/pace.cpp -o out/pace-test
  # A phone's own screen, from a phone that isn't there.
  (cd ../engine && $cc -I../tdstream/include ../screen/test/take.cpp nativescreen.cpp phonetake.cpp phoneinput.cpp loop.cpp child.cpp ../tdstream/target/release/libtdstream.a -o ../screen/out/take-test -lssl -lcrypto -ldl -lpthread -lm)
  $cc test/settle.cpp -o out/settle-test
  # The Android viewer against a decoder that isn't there.
  $cc -Itest/ndk -I../tdstream/include $(for d in "${JAVA_HOME:-/usr/lib/jvm/default-java}" /usr/lib/jvm/*; do [ ! -e "$d/include/jni.h" ] || { echo "-isystem $d/include -isystem $d/include/linux"; break; }; done) -DVIEW='"../android/view.cpp"' test/androidview.cpp ../tdstream/target/release/libtdstream.a -o out/androidview-test -pthread
fi
ids=
for f in $eng; do $cc -c ../engine/$f.cpp -o "out/e-$f.o" & ids="$ids $!"; done
[ -z "$pixels" ] || $cc $(pkg-config --cflags opus) sound.cpp test/sound.cpp -o out/sound-test $(pkg-config --libs opus) & ids="$ids $!"
$cc -c test/both.cpp -o out/e-both.o & ids="$ids $!"
[ -z "$pixels" ] || for f in $alone; do $cc -c ../engine/$f.cpp -o "out/a-$f.o" & ids="$ids $!"; done
[ -z "$pixels" ] || ${CXX:-c++} -std=c++17 -O1 -Wall -Wextra -Wno-missing-field-initializers $(pkg-config --cflags libpipewire-0.3 gio-unix-2.0 | sed 's/-I/-isystem /g') test/portalstand.cpp -o out/portalstand $(pkg-config --libs libpipewire-0.3 gio-unix-2.0) & ids="$ids $!"
[ -z "$pixels" ] || $cc kdeframes.cpp test/kdeframes.cpp ../engine/loop.cpp -o out/kdeframes-test -pthread & ids="$ids $!"
for id in $ids; do wait "$id"; done
$cc out/e-*.o -o out/both-test -lssl -lcrypto
[ -z "$pixels" ] || $cc $(ls out/e-*.o | grep -v e-both) out/a-*.o -o out/engine-app -lssl -lcrypto
fi
[ "$1" != both ] || exit 0
ids= bad=0
[ -z "$pixels" ] || { node test/windows.js out/tdscreen $pixels out/both-test & ids="$ids $!"; node test/kdeframes.js out/kdeframes-test & ids="$ids $!"; node test/portal.js out/both-test out/tdscreen $pixels out/portalstand & ids="$ids $!"; }
for which in tds rtc; do
  if [ "$(uname)" = Darwin ]; then node test/both.js $which out/both-test out/tdscreen || bad=1 # one screen there: ending one's capture interrupts the other's
  else node test/both.js $which out/both-test out/tdscreen $pixels & ids="$ids $!"; fi
done
[ -z "$pixels" ] || { out/settle-test && out/pace-test & ids="$ids $!"; }
[ -z "$pixels" ] || { xvfb-run -a out/penx11-test & ids="$ids $!"; }
[ -z "$pixels" ] || { out/take-test out/tdscreen & ids="$ids $!"; }
[ -z "$pixels" ] || { xvfb-run -a -s "-screen 0 1280x720x24" node ../engine/test/engine.js out/engine-app out/both-test out/tdscreen & ids="$ids $!"; }
# With today's app: ELECTRON=<path to electron>, on Linux.
[ -z "$ELECTRON" ] || [ -z "$pixels" ] || { node test/today.js "$ELECTRON" out/both-test out/tdscreen $pixels & ids="$ids $!"; }
for id in $ids; do wait "$id" || bad=1; done
# The Android viewer and sound, on Linux: when nothing else runs, as they look at how late things are.
[ -z "$pixels" ] || out/androidview-test || bad=1
[ -z "$pixels" ] || { out/sound-test && node test/sound.js out/tdsound $ELECTRON; } || bad=1
[ -z "$pixels" ] || node test/mic.js out/tdsound || bad=1
exit $bad
