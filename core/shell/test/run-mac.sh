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
awk '/^SEEN / || !/^$|\[Client\]|IMKClient|TSM/' "$H/log" | head -${LINES_:-200}
# It crashed: where, from the system's report.
if [ $R -gt 128 ]; then
  sleep 8
  node -e '
    const fs = require("fs"), d = process.env.HOME + "/Library/Logs/DiagnosticReports/";
    for (const f of fs.existsSync(d) ? fs.readdirSync(d).filter((x) => x.startsWith("twindesk-shell")).slice(-1) : []) {
      const t = fs.readFileSync(d + f, "utf8"), r = JSON.parse(t.slice(t.indexOf("\n")));
      console.log(f, JSON.stringify(r.termination || {}));
      for (const [k, x] of [["last exception", { frames: r.lastExceptionBacktrace || [] }], ["thread " + r.faultingThread, r.threads[r.faultingThread]]])
        for (const y of x.frames.slice(0, 28)) console.log("  " + k, (r.usedImages[y.imageIndex] || {}).name, y.symbol || y.imageOffset);
    }' | c++filt
fi
rm -rf "$H"
exit $R
