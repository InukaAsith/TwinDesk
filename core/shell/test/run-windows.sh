#!/bin/sh
# The shell's test on Windows, in Git's sh: twindesk-shell.exe, Node.js in the PATH (or TWINDESK_NODE).
cd "$(dirname "$0")/.."
H=$(mktemp -d)
W=$(cygpath -w "$H" 2>/dev/null || echo "$H")
export TWINDESK_SHELL_QUIET=1 TWINDESK_NODE="${TWINDESK_NODE:-$(cygpath -w "$(command -v node)")}"
timeout ${LIMIT:-150} out/twindesk-shell.exe --app=test "--user-data-dir=$W\\ShellTest" "$@" >"$H/log" 2>&1
R=$?
head -${LINES_:-120} "$H/log"
rm -rf "$H" 2>/dev/null
exit $R
