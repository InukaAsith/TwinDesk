#!/bin/sh
# The shell's test on a Mac: the built out/twindesk-shell, Node.js in the PATH (or TWINDESK_NODE). ASAN=1 for one built so.
cd "$(dirname "$0")/.."
H=$(cd "$(mktemp -d)" && pwd -P)
export TWINDESK_NODE="${TWINDESK_NODE:-$(command -v node)}"
[ "$ASAN" ] && export ASAN_OPTIONS=detect_leaks=0:exitcode=23 UBSAN_OPTIONS=halt_on_error=1:print_stacktrace=1
out/twindesk-shell --app=test "--user-data-dir=$H/ShellTest" "$@" >"$H/log" 2>&1 &
P=$!
# macOS has no timeout(1).
(sleep ${LIMIT:-200}; echo "stopped after ${LIMIT:-200} s" >>"$H/log"; sample $P 2 >>"$H/log" 2>/dev/null; kill -9 $P) 2>/dev/null &
W=$!
wait $P
R=$?
pkill -P $W 2>/dev/null; kill $W 2>/dev/null
grep -vE '^$|\[Client\]|IMKClient|TSM' "$H/log" | head -${LINES_:-200}
rm -rf "$H"
exit $R
