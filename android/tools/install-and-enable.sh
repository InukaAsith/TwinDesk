#!/bin/sh
# Installs the built APK over adb and turns TwinDesk's Accessibility service back on (a reinstall switches it off).
# Usage: tools/install-and-enable.sh [apk]   (ANDROID_SERIAL picks the device when several are connected)
set -e
cd "$(dirname "$0")/.."
P=com.twindesk.android
APK=${1:-app/build/outputs/apk/full/release/app-full-release.apk}
SVC="$P/$P.InputService"

adb install -r -d "$APK"
adb shell appops set "$P" ACCESS_RESTRICTED_SETTINGS allow # Android 13+ blocks Accessibility for sideloaded apps
adb shell am force-stop "$P"

# Keep the services already on (Bitwarden, TalkBack…) and add ours; off then on makes Android rebind it.
CUR=$(adb shell settings get secure enabled_accessibility_services | tr -d '\r')
[ "$CUR" = null ] && CUR=
KEEP=$(printf '%s' "$CUR" | tr ':' '\n' | grep -v "^$SVC\$" | grep -v '^$' | paste -sd: -)
adb shell settings put secure enabled_accessibility_services "${KEEP:-$SVC}"
sleep 2
adb shell settings put secure enabled_accessibility_services "${KEEP:+$KEEP:}$SVC"
adb shell settings put secure accessibility_enabled 1
sleep 1
adb shell monkey -p "$P" 1 >/dev/null 2>&1
echo "Accessibility: $(adb shell dumpsys accessibility | grep -c 'label=TwinDesk') service(s) bound"
