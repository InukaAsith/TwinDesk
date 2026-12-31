#!/bin/bash
# Updates for real, with nothing standing in (test/updates.js has the rest): a release's file from GitHub, then this system's
# way of putting one in. out/updates-test has to be there.
#   Mac       a signed app swapped for the next one from its disk image, one that doesn't start taken back, others refused
#   Linux     an AppImage. A .deb needs a person's password
#   Windows   an installer started, silently
set -e
cd "$(dirname "$0")/.."
t=out/updates-test; [ -e $t.exe ] && t=$t.exe
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fail() { echo "FAIL updates-real: $*"; ls -laR "$T" | head -60; exit 1; }
has() { case "$1" in *"$2"*) ;; *) fail "$3: $1";; esac; }

f=$T/f; [ "$OS" = Windows_NT ] && f=$(cygpath -w "$f")
x=$($t get https://github.com/InukaAsith/TwinDesk/releases/download/v3.6.5/TwinDesk.ipa "$f")
has "$x" 1c29a54094fcbcb8a6bc724449b0ba16a2ea78a3ed2eda569b716b6a7d9c7964 "GitHub's file"
[ "$(wc -c < "$T/f")" -eq 7656922 ] || fail "GitHub's file isn't whole"

case "$(uname)" in
Linux)
  mkdir -p "$T/My Apps" "$T/s/updates"; echo old > "$T/My Apps/Twin Desk.AppImage"; echo new > "$T/s/updates/x.AppImage"
  x=$($t real linux "$T/My Apps/Twin Desk.AppImage" "$T/s/updates" "$T/s/updates/x.AppImage" 4.1.0)
  has "$x" '"relaunch"' relaunch; has "$x" '["installed",""]' installed
  [ "$(cat "$T/My Apps/Twin Desk.AppImage")" = new ] && [ -x "$T/My Apps/Twin Desk.AppImage" ] && [ "$(ls -A "$T/My Apps" | wc -l)" -eq 1 ] || fail "the AppImage"
  echo "updates-real: GitHub's file and an AppImage";;
Darwin)
  kc=$(../../mac/scripts/signing-identity.sh)
  security list-keychains -d user | grep -qF "$kc" || eval "security list-keychains -d user -s \"$kc\" $(security list-keychains -d user | tr '\n' ' ')"
  app() { # folder, id, version, how it's signed, whether it starts, where it says so
    mkdir -p "$1/TwinDesk.app/Contents/MacOS"
    printf '#include <stdio.h>\n#include <unistd.h>\nint main(void) { FILE *f = fopen("%s/ran", "a"); fputs("%s\\n", f); fclose(f); if (%s) fclose(fopen("%s/.update-started", "w")); sleep(4); }\n' "$6" "$3" "$5" "$6" > "$T/a.c"
    clang "$T/a.c" -o "$1/TwinDesk.app/Contents/MacOS/TwinDesk"
    printf '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>%s</string><key>CFBundleShortVersionString</key><string>%s</string><key>CFBundleExecutable</key><string>TwinDesk</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>\n' "$2" "$3" > "$1/TwinDesk.app/Contents/Info.plist"
    if [ "$4" = - ]; then codesign --force --sign - "$1/TwinDesk.app"; else codesign --force --keychain "$kc" --sign "$4" "$1/TwinDesk.app"; fi
  }
  id=org.macshare.test$$
  try() { # name, version in the image, asked for, signed, starts, id: what's said
    mkdir -p "$T/$1/Apps" "$T/$1/s/updates" "$T/$1/dmg"
    app "$T/$1/Apps" "$id.$1" 4.0.0 "TwinDesk Self-Signed" 1 "$T/$1/s"
    app "$T/$1/dmg" "${6:-$id.$1}" "$2" "$4" "$5" "$T/$1/s"
    hdiutil create -quiet -volname "TwinDesk $1" -srcfolder "$T/$1/dmg" "$T/$1/s/updates/x.dmg"
    $t real mac "$T/$1/Apps/TwinDesk.app/Contents/MacOS/TwinDesk" "$T/$1/s/updates" "$T/$1/s/updates/x.dmg" "$3"
  }
  is() { plutil -extract CFBundleShortVersionString raw "$T/$1/Apps/TwinDesk.app/Contents/Info.plist"; }
  until_ran() { for _ in $(seq "$3"); do [ "$(cat "$T/$1/s/ran" 2>/dev/null | tr '\n' ' ')" = "$2 " ] && return; sleep 1; done; fail "$1: $(cat "$T/$1/s/ran" 2>&1), not $2"; }
  me='TwinDesk Self-Signed'
  x=$(try good 4.1.0 4.1.0 "$me" 1); has "$x" '["installed",""]' good
  x=$(try bad 4.2.0 4.2.0 "$me" 0); has "$x" '["installed",""]' bad
  x=$(try adhoc 4.1.0 4.1.0 - 1); has "$x" 'signed differently' adhoc
  x=$(try version 4.0.5 4.1.0 "$me" 1); has "$x" 'holds version 4.0.5, not 4.1.0' version
  x=$(try other 4.1.0 4.1.0 "$me" 1 org.macshare.another); has "$x" 'signed differently' other # the certificate's requirement names the app too
  for n in adhoc version other; do [ "$(is $n)" = 4.0.0 ] && [ "$(ls -A "$T/$n/Apps")" = TwinDesk.app ] || fail "$n: something changed"; done
  until_ran good 4.1.0 40; sleep 1
  [ "$(is good)" = 4.1.0 ] && [ "$(ls -A "$T/good/Apps")" = TwinDesk.app ] || fail "good: not alone, or not the new one"
  codesign --verify --deep --strict "$T/good/Apps/TwinDesk.app" || fail "good: its signature"
  until_ran bad '4.2.0 4.0.0' 130
  [ "$(is bad)" = 4.0.0 ] && [ "$(cat "$T/bad/s/.update-failed")" = 4.2.0 ] && [ "$(ls -A "$T/bad/Apps")" = TwinDesk.app ] || fail "bad: not as it was"
  ! hdiutil info | grep -q twindesk-update- || fail "a disk image is still open"
  echo "updates-real: GitHub's file, an app swapped, one that didn't start taken back, three refused";;
*)
  mkdir -p "$T/s p"; cp $t "$T/s p/TwinDesk-Setup-4.1.0.exe"
  x=$($t real win 'C:\TwinDesk\TwinDesk.exe' "$(cygpath -w "$T/s p")" "$(cygpath -w "$T/s p/TwinDesk-Setup-4.1.0.exe")" 4.1.0)
  has "$x" '["installed",""]' installed
  [ "$(tr -d '\r' < "$T/s p/ran.txt" | tr '\n' ' ')" = "/S --updated --force-run " ] || fail "how the installer was started"
  echo "updates-real: GitHub's file and an installer";;
esac
