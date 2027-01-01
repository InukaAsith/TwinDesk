#!/bin/sh
# The crossing with today's Linux helpers and a pointer that's really there: two X displays, over the edge, a click and a key,
# and back. Needs Xvfb, xdotool, xinput, linux-helper/build.sh and kvminput-test (run.sh builds it).  kvmreal.sh [kvminput-test]
set -e
cd "$(dirname "$0")/.."
t=${1:-out/kvminput-test} bin=../../linux-helper/bin tmp=$(mktemp -d) ids= bad=
trap 'kill $ids 2>/dev/null || true; rm -rf "$tmp"' EXIT
for d in 71 72; do Xvfb :$d -screen 0 1920x1080x24 -nolisten tcp >/dev/null 2>&1 & ids="$ids $!"; done
${CC:-gcc} -O2 -o "$tmp/xt" ../../linux-helper/dev/xt.c -lX11 -lXtst
for d in 71 72; do n=0; until DISPLAY=:$d xdotool getmouselocation >/dev/null 2>&1 || [ $n = 100 ]; do n=$((n + 1)); sleep 0.1; done; done # up
for h in macshare-linuxhelper-multi macshare-linuxhelper; do
  DISPLAY=:72 stdbuf -oL xinput test-xi2 --root >"$tmp/$h" 2>/dev/null & x=$!; ids="$ids $x"
  "$t" real "$bin/$h" "$tmp/xt" :71 :72 || bad=1
  sleep 0.3; kill $x
  for e in ButtonPress ButtonRelease KeyPress KeyRelease; do
    n=$(grep -c "(Raw$e)" "$tmp/$h" || true)
    [ "$n" = 1 ] || { echo "FAIL $h: $n of $e on the other display"; bad=1; }
  done
done
exit ${bad:-0}
