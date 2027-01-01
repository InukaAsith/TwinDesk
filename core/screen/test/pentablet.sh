#!/bin/sh
# A tablet that's really there (uinput, linux-helper's own pen) on a real Xorg without a monitor, as the viewer's window hears it. As root.
#   pentablet.sh <penx11-test> <twindesk-helper>
set -e
cd "$(dirname "$0")/.."
dir=$(mktemp -d)
cat > "$dir/x.conf" <<'X'
Section "Device"
  Identifier "none"
  Driver "dummy"
  VideoRam 64000
EndSection
Section "Screen"
  Identifier "none"
  Device "none"
  DefaultDepth 24
  SubSection "Display"
    Depth 24
    Virtual 1280 720
  EndSubSection
EndSection
X
modprobe uinput || true
Xorg :77 -config "$dir/x.conf" -noreset -logfile "$dir/x.log" >/dev/null 2>&1 & x=$!
trap 'kill $x 2>/dev/null; rm -rf "$dir"' EXIT
export DISPLAY=:77
for k in $(seq 50); do [ -S /tmp/.X11-unix/X77 ] && break; sleep 0.1; done
"$1" tablet > "$dir/said" 2>&1 & said=$!
pen() { printf '{"cmd":"pen","x":%s,"y":%s,"pen":{"p":%s,"tx":20,"ty":-10,"c":%s,"er":%s,"bar":false}}\n' "$1" "$2" "$3" "$4" "$5"; }
{ sleep 1; pen 300 300 0 false false; sleep 2
  for er in false true; do
    pen 300 300 0 false $er; sleep 0.3; pen 310 300 0 false $er; sleep 0.1
    for x in 320 330 340 350 360; do pen $x 300 0.5 true $er; sleep 0.02; done
    pen 360 300 0 false $er; sleep 0.3; printf '{"cmd":"pen","x":360,"y":300,"pen":{"out":true}}\n'; sleep 0.3
  done; } | timeout 8 "$2" >/dev/null 2>"$dir/helper" || true
wait $said
cat "$dir/said"
if grep -q "^down 2[12]0.*w0" "$dir/said" && grep -Eq "^move 2[0-9]+\.[0-9] 200\.[0-9] p0\.(4|5)[0-9]+ tilt (19|20|21) -(9|10|11) b1 " "$dir/said" && grep -q "^down .* b32 w5" "$dir/said"; then echo "a tablet on Xorg: ok"
else echo "a tablet on Xorg: FAIL"; cat "$dir/helper"; grep -iE "pen|libinput|\(EE\)" "$dir/x.log" | tail -40; exit 1; fi
