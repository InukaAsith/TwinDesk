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
repo=$PWD
cd "$tmp"
# Finder tells macOS of an app before it starts; tccutil knows no other.
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$app"
# It takes that in by and by: asked as the app will ask, until it knows it.
for i in {1..60}; do tccutil reset Accessibility org.macshare.mac >/dev/null 2>&1 && break; sleep 0.5; done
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
# mac/discovery.js logs this broadcast failure even on a Mac with no route.
# Require a separate socket to reproduce it. Every other diagnostic still fails.
python3 - "$out/log.txt" <<'PROBE'
import errno, pathlib, re, socket, sys
errors = [line for line in pathlib.Path(sys.argv[1]).read_text(errors="replace").split("\n")
          if re.search(r"\[page\]|error|failed|crashed|didn.t load|exception|sanitizer", line, re.I)]
expected = "[discovery] send to 255.255.255.255 failed: EHOSTUNREACH"
if errors == [expected]:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        try:
            sock.sendto(b"", ("255.255.255.255", 47820))
        except OSError as error:
            if error.errno == errno.EHOSTUNREACH:
                print("SKIPPED LAN broadcast - independent UDP socket also has no route to host")
                sys.exit(0)
if errors:
    sys.exit("Unexpected app log entries\n" + "\n".join(errors))
PROBE
# Its pages and its engine over a profile of today's app.
node "$repo/native/shell/test/native-pages-mac.js" "$repo/native/shell/out/twindesk-shell" "$app/Contents/MacOS/twindesk-engine" "$app/Contents/Resources/app/mac" "$out"
