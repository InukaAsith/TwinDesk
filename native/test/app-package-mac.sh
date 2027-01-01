#!/bin/bash
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
set -euo pipefail
cd "$(dirname "$0")/../.."
out=$1
mkdir -p "$out"
tmp=$(mktemp -d)
app="$tmp/New Folder/TwinDesk.app"
mkdir -p "$tmp/New Folder" "$tmp/profile"
ditto native/shell/out/TwinDesk.app "$app"
cmp native/engine/page-state.json "$app/Contents/Resources/app/native/engine/page-state.json"
codesign --verify --deep --strict --verbose=2 "$app"
python3 - "$app" <<'PY'
import plistlib, subprocess, sys, pathlib
app = pathlib.Path(sys.argv[1])
def entitlements(p):
    data = subprocess.check_output(["codesign","-d","--entitlements",":-",p])
    return plistlib.loads(data) if data else {}
source = pathlib.Path("mac/build-app.sh").read_text()
share = source.split("cat > dist/share.entitlements <<'PLIST'\n")[1].split("\nPLIST")[0]
assert entitlements(app/"Contents/PlugIns/MacShareShare.appex") == plistlib.loads(share.encode())
# The current local/ad hoc signing path signs the outer app without entitlements.
assert entitlements(app) == {}
info = plistlib.loads((app/"Contents/Info.plist").read_bytes())
assert info["CFBundleIdentifier"] == "org.macshare.mac"
assert not any(p.name in ("node","node_modules","Electron Framework.framework") for p in app.rglob("*"))
PY
swiftc native/test/app-package-mac.swift -o "$tmp/check"
cd "$tmp"
MACSHARE_PROFILE="$tmp/profile" "$app/Contents/MacOS/TwinDesk" > "$out/log.txt" 2>&1 &
pid=$!
trap 'cat "$out/log.txt"; if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi' EXIT
sleep 15
kill -0 "$pid"
pgrep -P "$pid" -f 'twindesk-engine'
"$tmp/check" "$pid" "$out/window.png"
kill -TERM "$pid"
for i in {1..15}; do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
if kill -0 "$pid" 2>/dev/null; then echo "App did not quit"; exit 1; fi
wait "$pid"
pid=
if ps -axo command= | grep -F "$app/" | grep -v 'grep -F'; then echo "Process left behind"; exit 1; fi
if grep -iE '\[page\]|error|failed|crashed|didn.t load|exception|sanitizer' "$out/log.txt"; then
  if grep -Fq '[discovery] send to 255.255.255.255 failed: EHOSTUNREACH' "$out/log.txt"; then
    # Diagnose the runner separately. Even a failed probe does not excuse an app error.
    route -n get 255.255.255.255 || true
    python3 - <<'PROBE'
import socket
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    try:
        sock.sendto(b"", ("255.255.255.255", 47820))
        print("Independent UDP broadcast accepted")
    except OSError as e:
        print("Independent UDP broadcast failed", e)
PROBE
  fi
  exit 1
fi
