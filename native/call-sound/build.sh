#!/bin/sh
# Builds mac/vendor/twindesk-callsound.jar (a dex in a jar, run with app_process) from CallSound.java.
# Needs a JDK and the Android SDK (platform 33 or later, build-tools' d8).
set -e
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
JAR=$(ls "$SDK"/platforms/android-*/android.jar | sort -V | tail -1)
D8=$(command -v d8 || ls "$SDK"/build-tools/*/d8 | sort -V | tail -1)
OUT=$(mktemp -d)
javac --release 8 -nowarn -cp "$JAR" -d "$OUT/classes" CallSound.java
(cd "$OUT/classes" && zip -qr ../classes.jar .)
"$D8" --release --min-api 33 --lib "$JAR" --output "$OUT" "$OUT/classes.jar"
(cd "$OUT" && rm -f callsound.jar && zip -qX callsound.jar classes.dex)
cp "$OUT/callsound.jar" ../../mac/vendor/twindesk-callsound.jar
rm -rf "$OUT"
echo "mac/vendor/twindesk-callsound.jar"
