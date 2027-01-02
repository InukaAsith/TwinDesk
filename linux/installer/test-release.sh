#!/bin/bash
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# TwinDesk 4's .deb over the one people have, as root in a container of each system: it takes its place, every library it needs
# is there, it starts and has its port, the same device as before, and is removed. Then the AppImage, when there is one: it starts too, over the
# settings that are there.   test-release.sh <new.deb> <old.deb> <version> [new.AppImage]
set -e
export DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 XDG_RUNTIME_DIR=/tmp/run HOME=/root
new=$1 old=$2 version=$3 image=$4 pkg=$(dpkg-deb -f "$1" Package) data=/root/.config/MacShare
fail() { echo "FAIL $*"; tail -40 /tmp/app.log 2>/dev/null; exit 1; }
apt-get update -qq
apt-get install -y -qq xvfb xauth dbus-x11 iproute2 procps openbox >/dev/null 2>&1
apt-get install -y -qq "$old" >/dev/null 2>&1 || fail "the old one doesn't go in"
mkdir -p $data $XDG_RUNTIME_DIR; chmod 700 $XDG_RUNTIME_DIR
[ -e $data/device.json ] || echo '{"id":"0123456789abcdef0123456789abcdef"}' > $data/device.json
id=$(cat $data/device.json)
apt-get install -y -qq "$new" >/tmp/apt.log 2>&1 || { tail -20 /tmp/apt.log; fail "the new one doesn't go in over it"; }
[ "$(dpkg-query -W -f '${Version}' $pkg)" = "$version" ] || fail "it's $(dpkg-query -W $pkg)"
[ ! -e /opt/TwinDesk/chrome-sandbox ] && [ ! -e /opt/TwinDesk/resources/app/app.pack ] || fail "the old app is still there"
missing=$(for f in /opt/TwinDesk/twindesk /opt/TwinDesk/twindesk-pages /opt/TwinDesk/twindesk-engine $(find /opt/TwinDesk/resources/app/core /opt/TwinDesk/resources/app/linux-helper -type f -perm -1); do ldd "$f" 2>/dev/null | grep 'not found' | sed "s|^|$f|"; done)
[ -z "$missing" ] || fail "missing: $missing"
command -v twindesk >/dev/null || fail "no twindesk command"
run() { # what: the command
  WEBKIT_DISABLE_COMPOSITING_MODE=1 xvfb-run -a -s "-screen 0 1280x800x24" dbus-run-session -- sh -c 'openbox & exec "$@"' sh "$@" > /tmp/app.log 2>&1 & p=$!
  for k in $(seq 40); do sleep 1; ss -ltnp | grep -q ':47800 .*twindesk-engine' && break; done
  ss -ltnp | grep -q ':47800 .*twindesk-engine' || fail "nothing on its port"
  sleep 4; pgrep -f WebKitWebProcess >/dev/null || fail "no page"
  grep -i "can't start\|uncaught" /tmp/app.log && fail "it says so"
  pkill -x twindesk || true; wait $p 2>/dev/null || true
}
run twindesk
[ "$(tr -d ' \n' < $data/device.json | grep -o '"id":"[^"]*"')" = "$(echo "$id" | tr -d ' \n' | grep -o '"id":"[^"]*"')" ] || fail "another device now: the pairings are lost"
apt-get remove -y -qq $pkg >/dev/null 2>&1; [ ! -e /opt/TwinDesk/twindesk ] || fail "it isn't removed"
if [ -n "$image" ]; then
  chmod +x "$image"
  run "$image" --appimage-extract-and-run
  case "$(tr '\n' ' ' < /tmp/app.log)" in *"$version"*) ;; *) fail "the AppImage doesn't say $version";; esac
fi
echo "ok   $(. /etc/os-release; echo "$PRETTY_NAME"): $version over $(dpkg-deb -f "$old" Version)"
