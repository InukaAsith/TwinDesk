#!/bin/bash
# The built app (Release-iphonesimulator) in one simulator after another: is it still running after its first seconds, five starts in
# a row, and how it looks. Pictures and crash reports: ios/shots. Used by the iOS simulator workflow.
cd "$(dirname "$0")" || exit 1
APP=build/Build/Products/Release-iphonesimulator/TwinDesk.app; ID=com.twindesk.ios; mkdir -p shots; bad=0
xcrun simctl list devices available | tee shots/devices.txt | grep -E "iPhone|iPad"
pick() { grep -m1 -E "^ *$1 \(" shots/devices.txt | grep -oE '[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}'; }
for name in "iPhone Duo" "iPhone 17 Pro" "iPad Pro 11-inch.*"; do
  d=$(pick "$name"); f=$(echo "$name" | tr -cd 'A-Za-z0-9')
  if [ -z "$d" ]; then echo "no $name here"; continue; fi
  xcrun simctl boot "$d"; xcrun simctl bootstatus "$d" -b >/dev/null
  xcrun simctl install "$d" "$APP" || { bad=1; continue; }
  xcrun simctl launch "$d" $ID >/dev/null; sleep 9; xcrun simctl io "$d" screenshot "shots/$f-first.png" >/dev/null
  for i in 1 2 3 4 5; do
    xcrun simctl terminate "$d" $ID; p=$(xcrun simctl launch "$d" $ID -intro.v 3.6 | grep -oE '[0-9]+$'); sleep 5
    if kill -0 "$p" 2>/dev/null; then echo "$name: start $i runs"; else echo "::error::$name: start $i: gone"; bad=1; fi
  done
  sleep 2; xcrun simctl io "$d" screenshot "shots/$f-home.png" >/dev/null
  xcrun simctl shutdown "$d"
done
cp ~/Library/Logs/DiagnosticReports/TwinDesk*.ips shots/ 2>/dev/null && bad=1
exit $bad
