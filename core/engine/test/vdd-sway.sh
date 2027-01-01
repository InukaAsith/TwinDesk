#!/bin/sh
# Extend's virtual monitor on a real Sway without a screen of its own: added, resized, taken away again, and one a crash left.
# vdd-sway.sh <vdd-test>
set -e
t=$(readlink -f "$1"); d=$(mktemp -d); chmod 700 "$d"
export XDG_RUNTIME_DIR=$d WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 WLR_RENDERER=pixman XDG_SESSION_TYPE=wayland
unset DISPLAY WAYLAND_DISPLAY SWAYSOCK
echo 'output HEADLESS-1 resolution 1920x1080 position 0 0' > "$d/config"
sway -c "$d/config" > "$d/log" 2>&1 & p=$!
trap 'kill $p 2>/dev/null; rm -rf "$d"' EXIT
for i in $(seq 50); do SWAYSOCK=$(ls "$d"/sway-ipc.* 2>/dev/null | head -1); [ -n "$SWAYSOCK" ] && break; sleep 0.1; done
export SWAYSOCK
outs() { swaymsg -t get_outputs -r | grep -c '"name"'; }
[ "$(outs)" = 1 ] || { cat "$d/log"; exit 1; }
got=$("$t" here "$d")
[ "$got" = 'sway can
on {"name":"HEADLESS-2","x":1920,"y":0,"width":1600,"height":900} 
resized {"name":"HEADLESS-2","x":1920,"y":0,"width":1280,"height":720} 
off null ' ] || { echo "$got"; exit 1; }
[ "$(outs)" = 1 ] && [ ! -e "$d/extend-sway.json" ] || { echo "it's still there"; exit 1; }
# TwinDesk was killed with it on.
swaymsg -q create_output
echo "{\"output\":\"HEADLESS-3\",\"swaySock\":\"$SWAYSOCK\"}" > "$d/extend-sway.json"
[ "$(outs)" = 2 ]
"$t" here "$d" | grep -q '^on {"name":"HEADLESS-4"'
[ "$(outs)" = 1 ] || { echo "what a crash left is still there"; exit 1; }
echo "vdd-sway: on, resized, off, and what a crash left is gone"
