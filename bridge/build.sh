#!/bin/sh
# TwinDesk — GPL-3.0, see LICENSE.
# Builds bridge/twindesk-bridge.jar (the phone bridge's helper, a dex run with app_process).
# Needs a JDK (javac) and the Android SDK (an android.jar platform and build-tools' d8).
#   ANDROID_HOME=~/Android/Sdk JAVAC=/opt/android-studio/jbr/bin/javac bridge/build.sh
set -eu
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
JAVAC="${JAVAC:-javac}"
PLATFORM="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)"
D8="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)/d8"
JDK_BIN="$(dirname "$(command -v "$JAVAC")")"
export PATH="$JDK_BIN:$PATH" # d8 runs on that JDK's java
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
"$JAVAC" --release 11 -nowarn -cp "$PLATFORM/android.jar" -d "$OUT/classes" src/com/twindesk/bridge/Bridge.java
# --release 11 checks against the JDK's own classes; org.json comes from android.jar above.
"$D8" --release --min-api 26 --lib "$PLATFORM/android.jar" --output twindesk-bridge.jar $(find "$OUT/classes" -name '*.class')
echo "built $(pwd)/twindesk-bridge.jar"
