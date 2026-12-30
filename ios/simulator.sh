#!/bin/bash
# The built app (Release-iphonesimulator) in simulators: is it still running after its first seconds, a few starts in a row, and how
# it looks. Pictures and crash reports: ios/shots. No step may take longer than its time. Used by the iOS simulator workflow.
#   simulator.sh ["iPhone Duo" …]     (regular expressions; none: a folding iPhone, an iPhone and an iPad)
cd "$(dirname "$0")" || exit 1
APP=build/Build/Products/Release-iphonesimulator/TwinDesk.app; ID=com.twindesk.ios; mkdir -p shots; bad=0
[ $# -gt 0 ] || set -- "iPhone Duo" "iPhone 18 Pro" "iPad Pro 11-inch.*"
within() { perl -e 'alarm shift; exec @ARGV' "$@"; } # seconds, command
sim() { within "$1" xcrun simctl "${@:2}"; }
sim 60 list devices available > shots/devices.txt
pick() { grep -m1 -E "^ *$1 \(" shots/devices.txt | grep -oE '[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}'; }
# A phone that folds has two screens: each on its own picture.
shoot() {
  sim 60 io "$1" screenshot "shots/$2.png" >/tmp/said 2>&1 && return
  for n in $(grep -oE -- "--display=[0-9]+" /tmp/said | cut -d= -f2 | sort -u); do sim 60 io "$1" screenshot --display="$n" "shots/$2-screen$n.png" >/dev/null 2>&1 && echo "picture of screen $n"; done
}
for name in "$@"; do
  d=$(pick "$name"); f=$(echo "$name" | tr -cd 'A-Za-z0-9')
  if [ -z "$d" ]; then echo "no $name here"; continue; fi
  echo "== $name"; sim 60 boot "$d"; sim 600 bootstatus "$d" -b >/dev/null
  sim 400 install "$d" "$APP" || { bad=1; continue; }
  sim 150 launch "$d" $ID >/dev/null; sleep 12; shoot "$d" "$f-first"
  for i in 1 2 3; do
    sim 20 terminate "$d" $ID; p=$(sim 60 launch "$d" $ID -intro.v 3.6 | grep -oE '[0-9]+$'); sleep 5
    if kill -0 "$p" 2>/dev/null; then echo "$name: start $i runs"; else echo "::error::$name: start $i: gone"; bad=1; fi
  done
  sleep 2; shoot "$d" "$f-home"
  # The pages as they look: -td.page and -td.section, read in the simulator only (RootView, SettingsView).
  for p in connection connection clipboard notifications general general/general general/appearance general/connections; do
    part=""; [ "${p##*/}" = "$p" ] || part="${p##*/}"
    sim 20 terminate "$d" $ID; sim 60 launch "$d" $ID -intro.v 3.6 -td.page "${p%%/*}" -td.section "$part" > /tmp/pid; sleep 9; shoot "$d" "$f-$(echo "$p" | tr / -)"
    n=$(grep -oE "[0-9]+$" /tmp/pid); ps -o %cpu=,etime= -p "$n" || echo "$p: gone"
    case $p in connection|general) within 30 sample "$n" 2 2>/dev/null | grep -A45 "Call graph" | cut -c1-200;; esac
  done
  sim 40 shutdown "$d"
done
cp ~/Library/Logs/DiagnosticReports/TwinDesk*.ips shots/ 2>/dev/null && bad=1
exit $bad
