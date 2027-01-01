#!/bin/sh
# TwinDesk without Node.js on a Mac, for real: the window and the engine, with the Mac's page. Pictures go to $1.
#   native/shell/test/native-mac.sh <folder>
cd "$(dirname "$0")/../../.."
out=${1:-/tmp/td-native-mac}; d=$(mktemp -d); mkdir -p "$out"
shell=$(ls native/shell/out/TwinDesk.app/Contents/MacOS/twindesk-shell native/shell/out/twindesk-shell 2>/dev/null | head -1)
echo '{"app":{"tcpPort":48430,"udpPort":48431},"updates":{"auto":false}}' > "$d/settings.json"
MACSHARE_PROFILE="$d" "$shell" --engine="$PWD/native/engine/out/twindesk-engine" --app="$PWD/mac" > "$out/log.txt" 2>&1 &
p=$!
sleep 15
screencapture -x "$out/window.png"
kill -0 $p || { echo "FAIL it ended"; cat "$out/log.txt"; exit 1; }
cat "$out/log.txt"
kill $p; for k in 1 2 3 4 5 6 7 8 9 10; do kill -0 $p 2>/dev/null || break; sleep 1; done
kill -9 $p 2>/dev/null && { echo "FAIL it doesn't quit"; exit 1; }
if grep -E "\[page\]|didn't load|crashed" "$out/log.txt"; then echo "FAIL its page has errors"; exit 1; fi
echo "ok   it starts, draws and quits"
node native/shell/test/native-pages-mac.js "$shell" "$PWD/native/engine/out/twindesk-engine" "$PWD/mac" "$out"
