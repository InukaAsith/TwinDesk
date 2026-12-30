# Test only: the app on an emulator, its changed pages and its icons.
set -x; mkdir -p shots; P=com.twindesk.android
adb install -r "$1"; adb root; sleep 5; adb wait-for-device
adb shell settings put secure immersive_mode_confirmations confirmed
for p in POST_NOTIFICATIONS BLUETOOTH_CONNECT BLUETOOTH_SCAN BLUETOOTH_ADVERTISE NEARBY_WIFI_DEVICES; do adb shell pm grant $P android.permission.$p; done
adb shell settings put global hide_error_dialogs 1; sleep 40
go() { adb shell "am start -n $P/.HomeActivity 2>&1 | grep -q Error && am start -n $P/.MainActivity"; }
shot() { sleep "${2:-4}"; adb exec-out screencap -p > shots/$1.png; adb shell pidof $P || echo "GONE at $1"; }
adb logcat -c; go; shot intro 8
adb shell input keyevent BACK; shot home 4
adb shell input keyevent BACK; sleep 1; go; shot home2 4
for t in Connection Clipboard; do adb shell am start -n $P/.HomeActivity --es tab $t; shot $t 4; done
adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER $P
adb shell pm enable $P/.IconClassicLight; adb shell pm disable $P/.MainActivity
adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER $P
adb shell am force-stop $P; go; shot afterswitch 5
adb shell input keyevent HOME; sleep 2; adb shell input swipe 500 1800 500 400 300; shot drawer 3
adb logcat -d -b crash | tail -40
mkdir small; python3 - <<'P'
from PIL import Image; import glob,os
for f in glob.glob('shots/*.png'):
  try: i=Image.open(f).convert('RGB'); i.thumbnail((900,900)); i.save('small/'+os.path.basename(f)[:-4]+'.jpg',quality=60)
  except Exception as e: print(f,e)
P
echo PICS-BEGIN; tar czf - -C small . | base64 -w 160; echo PICS-END
