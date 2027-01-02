#!/bin/bash
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Native TwinDesk.app for the build machine's architecture. Same resource layout as mac/build-app.sh.
set -eo pipefail
cd "$(dirname "$0")/../mac"
unset ELECTRON_RUN_AS_NODE
export MACOSX_DEPLOYMENT_TARGET=13.0
ROOT=..
ARCH=$(uname -m)
case "$ARCH" in x86_64) ARCH=x64;; arm64) ;; *) exit 2;; esac
if [[ -n "$1" && "$1" != "$ARCH" && "$1" != "$(uname -m)" ]]; then
  echo "Build on a Mac of the requested architecture" >&2
  exit 2
fi
VER=$(plutil -extract version raw package.json)
mkdir -p ../native/shell/out
dist=$(mktemp -d ../native/shell/out/package.XXXXXX)
trap 'rm -rf "$dist"' EXIT
APP="$dist/TwinDesk.app"
C="$APP/Contents"
STAGE="$C/Resources/app"
mkdir -p "$C/MacOS" "$STAGE"/{mac,shared,mac-helper/.build/release,native/screen/out,native/shell/page,native/engine}

../native/mac-libs.sh
export MAC_LIBS=$PWD/../native/out/mac-libs
CXXFLAGS="-Werror $CXXFLAGS" ../native/engine/build-mac.sh
../native/shell/build-mac.sh
../native/screen/build-mac.sh
cp ../native/engine/out/twindesk-engine "$C/MacOS/"
cp ../native/screen/out/{tdscreen,tdsound} "$STAGE/native/screen/out/"
cp -R ../native/shell/page/. "$STAGE/native/shell/page/"
cp ../native/engine/page-state.json "$STAGE/native/engine/"

# Finder passes no --engine or --app. Supply both to the same shell entry point,
# relative to this executable even after moving the bundle.
clang++ -std=c++17 -fobjc-arc -O2 -Wall -Wextra -Werror -Wno-unused-parameter -Wno-missing-field-initializers \
  ../native/shell/out/mac-{window,drawn,plugin,system,shelf}.o -framework Cocoa -framework WebKit -framework Carbon -framework IOKit \
  -framework AVFoundation -framework QuickLookThumbnailing -framework ServiceManagement -framework UniformTypeIdentifiers \
  -framework UserNotifications -framework Security -framework ImageIO -weak_framework ScreenCaptureKit -x objective-c++ - -o "$C/MacOS/TwinDesk" <<'MAIN'
#define main shellMain
#include "../native/shell/mac/main.mm"
#undef main
int main(int argc, char **argv) {
  @autoreleasepool {
    NSBundle *bundle = NSBundle.mainBundle;
    std::string engine = std::string("--engine=") + bundle.executablePath.stringByDeletingLastPathComponent.fileSystemRepresentation + "/twindesk-engine";
    std::string app = std::string("--app=") + bundle.resourcePath.fileSystemRepresentation + "/app/mac";
    unsetenv("ELECTRON_RUN_AS_NODE");
    setenv("TWINDESK_PACKAGED","1",1);
    const char *profile = getenv("MACSHARE_PROFILE");
    if (!profile || !*profile) {
      NSURL *support = [NSFileManager.defaultManager URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
      setenv("MACSHARE_PROFILE", [support URLByAppendingPathComponent:@"MacShare"].fileSystemRepresentation, 1);
    }
    std::vector<char *> args(argv,argv+argc);
    args.insert(args.end(), {engine.data(),app.data(),nullptr});
    return shellMain(argc+2,args.data());
  }
}
MAIN

../mac-helper/build.sh "$ARCH"
# iPhone app signing's helper (ios-signer/, shared/iossign.js). Optional: without cargo, or its target,
# the app leaves that page's work out.
TWINDESK_SIGNER_ANY_IPA=1 ../ios-signer/build.sh "$ARCH" || echo "note: no iOS signing helper in this build" >&2
# A cabled iPhone's input (ios-control/, iosusb.js). Optional too: without it its screen shows, untouchable.
../ios-control/build.sh "$ARCH" || echo "note: no iOS control helper in this build" >&2

sh scripts/fetch-adb.sh
rsync -a --exclude node_modules --exclude dist --exclude twindesk-android-full.apk --exclude dev --exclude test --exclude dmg --exclude build-app.sh --exclude build-dmg.sh --exclude scripts/signing-identity.sh --exclude entitlements.plist ./ "$STAGE/mac/"
cp "$ROOT"/shared/*.js "$ROOT"/shared/*.css "$ROOT"/shared/*.html "$ROOT"/shared/*.webp "$STAGE/shared/"
cp -R "$ROOT/shared/lang" "$STAGE/shared/"
cp -R "$ROOT/shared/gi" "$STAGE/shared/" # the pages' icons
# TwinDesk Web (shared/web/webwire.js): its server, the page (web/, without the Shortcuts sources) and
# the phone app's screen viewer and remote, which the page shows as they are.
mkdir -p "$STAGE/shared/web" "$STAGE/web" "$STAGE/android-web"
cp "$ROOT"/shared/web/*.js "$ROOT"/shared/web/*.html "$STAGE/shared/web/"
rsync -a --exclude shortcuts-src "$ROOT/web/" "$STAGE/web/"
cp -R "$ROOT/android/app/src/main/assets/web/." "$STAGE/android-web/"
cp "$ROOT"/mac-helper/.build/release/macshare-helper "$ROOT"/mac-helper/.build/release/macshare-helper-multi "$ROOT"/mac-helper/.build/release/macshare-dockstub "$ROOT"/mac-helper/.build/release/macshare-calls "$ROOT"/mac-helper/.build/release/macshare-iosusb "$ROOT"/mac-helper/.build/release/libtwindesk-nowplaying.dylib "$STAGE/mac-helper/.build/release/"
if [ -f "$ROOT/ios-signer/bin/$ARCH/twindesk-ios-signer" ]; then
  mkdir -p "$STAGE/ios-signer/bin/$ARCH" && cp "$ROOT/ios-signer/bin/$ARCH/twindesk-ios-signer" "$STAGE/ios-signer/bin/$ARCH/"
fi
if [ -f "$ROOT/ios-control/bin/$ARCH/twindesk-ios-control" ]; then
  mkdir -p "$STAGE/ios-control/bin/$ARCH" && cp "$ROOT/ios-control/bin/$ARCH/twindesk-ios-control" "$STAGE/ios-control/bin/$ARCH/"
fi
cp "$ROOT/LICENSE" "$STAGE/"
cp "$ROOT/THIRD_PARTY_NOTICES" "$STAGE/"
cp "$ROOT/shared/icon/teindesk-dark.icns" "$C/Resources/TwinDesk.icns"
cp -R locales/*.lproj "$C/Resources/"
# Keep the privacy prompts, URL scheme and localizations from the current app.
python3 - "$C" "$VER" <<'INFO'
import pathlib, plistlib, sys
c = pathlib.Path(sys.argv[1])
source = pathlib.Path("build-app.sh").read_text()
extra = source.split("cat > dist/extra.plist <<'EOF'\n",1)[1].split("\nEOF",1)[0]
info = plistlib.loads(pathlib.Path("../native/shell/mac/Info.plist").read_bytes())
info.update(plistlib.loads(extra.encode()))
info.update(CFBundleIdentifier="org.macshare.mac", CFBundleName="TwinDesk", CFBundleDisplayName="TwinDesk",
            CFBundleExecutable="TwinDesk", CFBundleIconFile="TwinDesk.icns", CFBundleShortVersionString=sys.argv[2],
            CFBundleVersion=sys.argv[2], CFBundleInfoDictionaryVersion="6.0", LSMinimumSystemVersion="13.0")
(c/"Info.plist").write_bytes(plistlib.dumps(info))
INFO
# macOS 26 and later: the same icon in layers, its pointer in the system's own Liquid Glass (mac/TwinDesk.icon, needs Xcode 26).
# Without it, and on older macOS, the drawn one above.
mkdir -p $dist/icon
if xcrun actool TwinDesk.icon --compile $dist/icon --app-icon TwinDesk --output-partial-info-plist $dist/icon/partial.plist \
  --platform macosx --target-device mac --minimum-deployment-target 26.0 --errors --warnings > $dist/icon/log.txt 2>&1 && [ -f $dist/icon/Assets.car ]; then
  cp $dist/icon/Assets.car "$APP/Contents/Resources/Assets.car"
  /usr/libexec/PlistBuddy -c "Delete :CFBundleIconName" "$APP/Contents/Info.plist" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Add :CFBundleIconName string TwinDesk" "$APP/Contents/Info.plist"
  echo "Icon: Liquid Glass (Assets.car)"
else
  echo "::warning::Icon: no Liquid Glass one (actool)"; cat $dist/icon/log.txt
fi
# The Share menu extension (mac-helper/Sources/macshare-share), sandboxed as macOS requires.
APPEX=$dist/TwinDesk.app/Contents/PlugIns/MacShareShare.appex

mkdir -p "$APPEX/Contents/MacOS"
cp "$ROOT/mac-helper/.build/release/macshare-share" "$APPEX/Contents/MacOS/MacShareShare"
cat > "$APPEX/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>org.macshare.mac.share</string>
  <key>CFBundleName</key><string>TwinDesk</string>
  <key>CFBundleDisplayName</key><string>TwinDesk</string>
  <key>CFBundleExecutable</key><string>MacShareShare</string>
  <key>CFBundlePackageType</key><string>XPC!</string>
  <key>CFBundleShortVersionString</key><string>$VER</string>
  <key>CFBundleVersion</key><string>$VER</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSExtension</key><dict>
    <key>NSExtensionPointIdentifier</key><string>com.apple.share-services</string>
    <key>NSExtensionPrincipalClass</key><string>ShareViewController</string>
    <key>NSExtensionAttributes</key><dict>
      <key>NSExtensionActivationRule</key><dict>
        <key>NSExtensionActivationSupportsFileWithMaxCount</key><integer>1000</integer>
      </dict>
    </dict>
  </dict>
</dict></plist>
PLIST
cat > $dist/share.entitlements <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.security.app-sandbox</key><true/>
  <key>com.apple.security.files.user-selected.read-only</key><true/>
</dict></plist>
PLIST

# Camera › Virtual camera (vcam.js): the Camera Extension and twindesk-vcam, which installs and feeds
# it, only in a build macOS takes it from: Developer ID (MAC_IDENTITY), the team (MAC_TEAM_ID, else
# APPLE_TEAM_ID) and two Developer ID provisioning profiles with the System Extension capability, the
# app's (MAC_APP_PROFILE, App ID org.macshare.mac) and the extension's (MAC_CAMERA_PROFILE, App ID
# org.macshare.mac.camera), both with the app group <team>.org.macshare.mac. Without them it isn't
# in the app, and the Camera tab says the virtual camera needs a release build.
# twindesk-vcam is in every build: it also feeds OBS Virtual Camera (OBS's own Camera Extension).
TEAM=${MAC_TEAM_ID:-$APPLE_TEAM_ID}
cp "$ROOT/mac-helper/.build/release/twindesk-vcam" $dist/TwinDesk.app/Contents/MacOS/twindesk-vcam
SYSEXT=$dist/TwinDesk.app/Contents/Library/SystemExtensions/org.macshare.mac.camera.systemextension
CAMERA=""
if [ -n "$MAC_IDENTITY" ] && [ -n "$TEAM" ] && [ -f "$MAC_APP_PROFILE" ] && [ -f "$MAC_CAMERA_PROFILE" ]; then
  CAMERA=1
  mkdir -p "$SYSEXT/Contents/MacOS"
  cp "$ROOT/mac-helper/.build/release/twindesk-camera" "$SYSEXT/Contents/MacOS/org.macshare.mac.camera"
  cp "$MAC_CAMERA_PROFILE" "$SYSEXT/Contents/embedded.provisionprofile"
  cp "$MAC_APP_PROFILE" $dist/TwinDesk.app/Contents/embedded.provisionprofile
  cat > "$SYSEXT/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>org.macshare.mac.camera</string>
  <key>CFBundleName</key><string>TwinDesk Camera</string>
  <key>CFBundleDisplayName</key><string>TwinDesk Camera</string>
  <key>CFBundleExecutable</key><string>org.macshare.mac.camera</string>
  <key>CFBundlePackageType</key><string>SYSX</string>
  <key>CFBundleShortVersionString</key><string>$VER</string>
  <key>CFBundleVersion</key><string>$VER</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>CMIOExtension</key><dict>
    <key>CMIOExtensionMachServiceName</key><string>$TEAM.org.macshare.mac.camera</string>
  </dict>
  <key>NSSystemExtensionUsageDescription</key><string>TwinDesk Camera: the other computer's or the phone's camera, as a camera every app on this Mac can pick.</string>
</dict></plist>
PLIST
  cat > $dist/camera.entitlements <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.security.app-sandbox</key><true/>
  <key>com.apple.security.application-groups</key><array><string>$TEAM.org.macshare.mac</string></array>
  <key>com.apple.application-identifier</key><string>$TEAM.org.macshare.mac.camera</string>
  <key>com.apple.developer.team-identifier</key><string>$TEAM</string>
</dict></plist>
PLIST
  # The app (and twindesk-vcam, signed as the app) may install system extensions.
  cp entitlements.plist $dist/app.entitlements
  /usr/libexec/PlistBuddy -c "Add :com.apple.developer.system-extension.install bool true" \
    -c "Add :com.apple.security.application-groups array" -c "Add :com.apple.security.application-groups:0 string $TEAM.org.macshare.mac" \
    -c "Add :com.apple.application-identifier string $TEAM.org.macshare.mac" -c "Add :com.apple.developer.team-identifier string $TEAM" $dist/app.entitlements
  echo "Camera extension: in the app"
else
  echo "note: no camera extension (Camera › Virtual camera): needs MAC_IDENTITY, MAC_TEAM_ID (or APPLE_TEAM_ID), MAC_APP_PROFILE and MAC_CAMERA_PROFILE"
fi

# The names of our own functions are for a debugger, and more than half of the engine. (Signed below.)
# out/names keeps them, for a crash report's addresses: atos -o out/names/twindesk-engine -l <load address> <address>
mkdir -p ../native/shell/out/names
cp "$C/MacOS/TwinDesk" "$C/MacOS/twindesk-engine" "$STAGE"/native/screen/out/{tdscreen,tdsound} ../native/shell/out/names/
strip "$C/MacOS/TwinDesk" "$C/MacOS/twindesk-engine" "$STAGE"/native/screen/out/{tdscreen,tdsound}

# Inspect every architecture of every executable and library, including the Swift helpers.
python3 - "$APP" "$dist/code" <<'CHECK'
from pathlib import Path
import subprocess, sys
root = Path(sys.argv[1]).resolve()
magic = {bytes.fromhex(x) for x in ("feedface","feedfacf","cafebabe","cafebabf")}
magic |= {x[::-1] for x in magic}
with open(sys.argv[2],"w") as code:
    for path in root.rglob("*"):
        if not path.is_file(): continue
        with path.open("rb") as f:
            if f.read(4) not in magic: continue
        if "Mach-O" not in subprocess.check_output(["file","-b",path], text=True): continue
        print(path.relative_to(root),file=code)
        listing = subprocess.check_output(["otool","-arch","all","-L",path],text=True)
        print(listing)
        for row in listing.splitlines():
            if not row.startswith("\t"): continue
            name = row.strip().split(" (compatibility version")[0]
            if name.startswith(("/usr/lib/","/System/Library/")): continue
            if name == ".build/release/libtwindesk-nowplaying.dylib" and path.name == "libtwindesk-nowplaying.dylib": continue
            if name.startswith(("@loader_path/","@executable_path/")):
                target = (path.parent/name.split("/",1)[1]).resolve()
                if root in target.parents and target.is_file(): continue
            raise SystemExit(f"{path}: external library {name}")
CHECK
# Signing: with Developer ID (MAC_IDENTITY) for releases, with TwinDesk's self-signed certificate
# (scripts/signing-identity.sh) for local dev so permissions carry across updates, or ad-hoc.
ENTITLEMENTS="entitlements.plist"
OPTIONS=""

if [ -n "$MAC_IDENTITY" ]; then
  SIGN="--sign"
  ID="$MAC_IDENTITY"
  OPTIONS="--options runtime --timestamp"
  echo "Signing with Developer ID: $ID"
elif [ -f "$HOME/.twindesk-signing/signing.keychain-db" ] && KC=$(scripts/signing-identity.sh 2>/dev/null) && SIGNTEST=$(mktemp) && cp /usr/bin/true "$SIGNTEST" \
  && { security list-keychains -d user | grep -qF "$KC" || eval "security list-keychains -d user -s \"$KC\" $(security list-keychains -d user | tr '\n' ' ')"; } \
  && codesign --force --keychain "$KC" --sign "TwinDesk Self-Signed" "$SIGNTEST" 2>/dev/null; then
  # codesign finds the certificate only in a keychain on the search list (a fresh CI machine's isn't):
  # it's added, and tried on a copy of true first; without it, ad-hoc below.
  rm -f "$SIGNTEST"
  SIGN="--keychain $KC --sign"
  ID="TwinDesk Self-Signed"
  OPTIONS=""
  echo "Signing with local self-signed certificate"
else
  rm -f "$SIGNTEST"
  echo "note: signing ad-hoc: permissions won't carry over to the next update"
  SIGN="--sign"
  ID="-"
  OPTIONS=""
fi
while IFS= read -r path; do
  case "$path" in
    Contents/MacOS/TwinDesk|Contents/MacOS/twindesk-vcam|Contents/PlugIns/*|Contents/Library/SystemExtensions/*) continue;;
  esac
  if [[ -n "$MAC_IDENTITY" && "$path" != *.dylib ]]; then
    codesign --force $OPTIONS $SIGN "$ID" --entitlements "$ENTITLEMENTS" "$APP/$path"
  else
    codesign --force $OPTIONS $SIGN "$ID" "$APP/$path"
  fi
done < "$dist/code"
if [ -n "$MAC_IDENTITY" ]; then
  codesign --force $OPTIONS $SIGN "$ID" --entitlements $dist/share.entitlements "$APPEX"
  if [ -n "$CAMERA" ]; then
    codesign --force $OPTIONS $SIGN "$ID" --entitlements $dist/camera.entitlements "$SYSEXT"
    codesign --force $OPTIONS $SIGN "$ID" -i org.macshare.mac --entitlements $dist/app.entitlements "$APP/Contents/MacOS/twindesk-vcam"
    ENTITLEMENTS=$dist/app.entitlements
  else
    codesign --force $OPTIONS $SIGN "$ID" -i org.macshare.mac --entitlements "$ENTITLEMENTS" "$APP/Contents/MacOS/twindesk-vcam"
  fi
  codesign --force $OPTIONS $SIGN "$ID" --entitlements "$ENTITLEMENTS" "$APP"
else
  # One signature over the whole bundle (helpers first), so the edited Info.plist is sealed. With
  # TwinDesk's own certificate macOS keeps its permissions across updates; ad-hoc works, but each
  # update asks for them again.
  codesign --force $SIGN "$ID" -i org.macshare.mac "$APP/Contents/MacOS/twindesk-vcam"
  codesign --force --deep $SIGN "$ID" "$APP"
  codesign --force $SIGN "$ID" --entitlements $dist/share.entitlements "$APPEX" # --deep dropped its sandbox
  codesign --force $SIGN "$ID" "$APP"
fi
codesign --verify --deep --strict --verbose=2 "$APP"
rm -rf ../native/shell/out/TwinDesk.app
mv "$APP" ../native/shell/out/
echo "built native/shell/out/TwinDesk.app"
