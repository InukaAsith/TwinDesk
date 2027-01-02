#!/bin/bash
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# TwinDesk 4's disk image over the app people have, in Applications: the same signature, so what macOS allows it stays allowed; it
# starts, has its port, and is the same device.   package-over-mac.sh <new.dmg> <old.dmg> <version> <pictures' folder>
set -eo pipefail
new=$1 old=$2 version=$3 out=$4 app=/Applications/TwinDesk.app data="$HOME/Library/Application Support/MacShare"
mkdir -p "$out"
fail() { echo "FAIL $*"; tail -40 "$data"/logs/*.log /tmp/td-app.log 2>/dev/null; screencapture -x "$out/fail.png" || true; exit 1; }
put() {
  m=$(mktemp -d); hdiutil attach "$1" -nobrowse -readonly -mountpoint "$m" >/dev/null
  codesign --verify --deep "$m/TwinDesk.app" || fail "its signature: $1"
  rm -rf "$app"; ditto "$m/TwinDesk.app" "$app"; hdiutil detach "$m" -force >/dev/null
}
owner() { lsof -nP -iTCP:47800 -sTCP:LISTEN -Fp 2>/dev/null | sed -n 's/^p//p' | head -1; }
run() {
  open -n "$app" --stdout /tmp/td-app.log --stderr /tmp/td-app.log
  for k in $(seq 60); do [ -n "$(owner)" ] && break; sleep 1; done
  [ -n "$(owner)" ] || fail "nothing on its port"
  sleep 10; [ -n "$(owner)" ] || fail "it went away"
  ps -o comm= -p "$(owner)"
}
quit() { pkill -TERM -f "$app/Contents/MacOS/TwinDesk" || true; for k in $(seq 20); do pgrep -f "$app/" >/dev/null || return 0; sleep 1; done; pkill -KILL -f "$app/" || true; sleep 1; }
# Who it is to the others: its id in the settings, and its certificate
id() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["macId"])' "$data/settings.json" && shasum -a 256 < "$data/identity/cert.pem"; }
requirement() { codesign -dr - "$app" 2>/dev/null | grep designated; }
put "$old"; echo "the old one: $(run)"; was=$(id) || fail "no id or certificate of it: $(ls -R "$data" | head -40)"; req=$(requirement); [ -n "$was" ] || fail "it kept no device id"; quit
put "$new"; [ "$(defaults read "$app/Contents/Info" CFBundleShortVersionString)" = "$version" ] || fail "another version"
[ ! -e "$app/Contents/Frameworks/Electron Framework.framework" ] || fail "Electron is still there"
if [ "$(requirement)" != "$req" ]; then [ -n "$SAME" ] && fail "signed as another app: $req / $(requirement)"; echo "note: another certificate (a run without TwinDesk's own)"; fi
by=$(run); case "$by" in *twindesk-engine) ;; *) fail "its port belongs to $by";; esac
[ "$(id)" = "$was" ] || fail "it's another device now: the pairings are lost"
screencapture -x "$out/over.png" || true
quit; by=$(run); quit
echo "ok   $(basename "$new") over $(basename "$old"), the same device, twice"
