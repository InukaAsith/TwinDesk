#!/bin/bash
# Temporary: each TV APK in the emulator: start time, memory, threads, idle CPU, drops, files both ways, mirroring, screenshots.
P=com.twindesk.tv; API=$1; mkdir -p shots w; cd w; npm i ws 2>&1 | tail -1; export NODE_PATH=$PWD/node_modules
adb root; sleep 3; adb wait-for-device; adb shell settings put global stay_on_while_plugged_in 7
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 30 -subj /CN=pc 2>/dev/null
FP=$(openssl x509 -in cert.pem -outform der | sha256sum | cut -d' ' -f1); T=$(printf 'a%.0s' $(seq 64))
mem() { sleep 2; adb shell am send-trim-memory $P RUNNING_LOW >/dev/null 2>&1; sleep 3; local pid=$(adb shell pidof $P | tr -d '\r')
  local m=$(adb shell dumpsys meminfo $P | awk '/TOTAL PSS:|^ *TOTAL /{for(i=1;i<=NF;i++)if($i+0>0){print $i;exit}}'); local j=$(adb shell dumpsys meminfo $P | awk '/Java Heap:/{print $3;exit}')
  echo "RESULT api$API $V $1: PSS $((m/1024)) MB (java $((j/1024)) MB), $(adb shell ls /proc/$pid/task | wc -l) threads"; }
cpu() { local pid=$(adb shell pidof $P | tr -d '\r'); adb shell cat /proc/$pid/stat | awk '{print $14+$15}'; }
order() { echo "$*" >> orders; }
for V in ${VS:-rel new}; do
  A=../apk/$V.apk; [ -f $A ] || { echo "RESULT $V missing"; continue; }
  adb uninstall $P >/dev/null 2>&1; adb install -g $A >/dev/null || { echo "RESULT api$API $V does not install"; continue; }
  echo "RESULT api$API $V apk $(stat -c %s $A)"
  adb shell pm grant $P android.permission.WRITE_EXTERNAL_STORAGE >/dev/null 2>&1; adb shell appops set $P PROJECT_MEDIA allow; adb shell appops set $P SYSTEM_ALERT_WINDOW allow; adb logcat -c
  adb shell am start -W -n $P/.MainActivity >/dev/null; sleep 5; adb shell am force-stop $P; sleep 1
  cat > p.xml <<X
<?xml version='1.0' encoding='utf-8' standalone='yes' ?>
<map><string name="deviceId">0123456789abcdef0123456789abcdef</string><boolean name="bgSetupAsked" value="true" /><boolean name="sound" value="false" /><string name="language">de</string>
<string name="hosts">[{&quot;id&quot;:&quot;pc1&quot;,&quot;name&quot;:&quot;Test PC&quot;,&quot;os&quot;:&quot;linux&quot;,&quot;address&quot;:&quot;10.0.2.2&quot;,&quot;port&quot;:47800,&quot;fp&quot;:&quot;$FP&quot;,&quot;token&quot;:&quot;$T&quot;}]</string></map>
X
  D=/data/data/$P/shared_prefs; U=$(adb shell stat -c %u /data/data/$P | tr -d '\r'); adb push p.xml $D/twindesk-tv.xml >/dev/null; adb shell "chown $U:$U $D/twindesk-tv.xml; chmod 660 $D/twindesk-tv.xml; chcon \$(stat -c %C $D) $D/twindesk-tv.xml"; echo "RESULT api$API $V prefs $(adb shell ls -lZ $D | tr '\n' ' ')"
  : > orders; (tail -f orders | node ../tools/try/tvhost.js > host-$V-$API.log 2>&1) & 
  sleep 2; for i in 1 2 3 4; do adb shell am force-stop $P; sleep 2; echo "RESULT api$API $V start $(adb shell am start -W -n $P/.MainActivity | awk '/TotalTime/{print $2}' | tr -d '\r') ms"; done
  sleep 10; grep -q 'hello true' host-$V-$API.log && echo "RESULT api$API $V connected" || { echo "RESULT api$API $V NOT CONNECTED"; tail -5 host-$V-$API.log; adb logcat -d | grep -iE 'TwinDeskTV|avc.*twindesk' | tail; adb shell cat $D/twindesk-tv.xml | cut -c1-300; adb shell ping -c 1 10.0.2.2 | tail -2; adb shell dumpsys activity top | grep -A2 twindesk | head; }; mem "open, connected"; a=$(cpu); sleep 60; b=$(cpu); echo "RESULT api$API $V idle CPU $((b-a)) ticks in 60 s"
  for i in $(seq 8); do order drop; sleep 6; done; mem "after 8 drops"
  order files 12 300000; sleep 12; order files 1 60000000; sleep 12
  if [ $API -ge 29 ]; then TB=external/downloads; else TB=external/images/media; fi
  ID=$(adb shell content query --uri content://media/$TB --projection _id:_size | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -1)
  adb shell am start -a android.intent.action.SEND -t image/png --eu android.intent.extra.STREAM content://media/$TB/$ID --grant-read-uri-permission -n $P/.MainActivity >/dev/null; sleep 6; mem "after files"
  if [ $V != rel ]; then order mirror on; sleep 5; for i in $(seq 20); do adb shell input keyevent DPAD_DOWN; sleep .3; done; adb exec-out screencap -p > ../shots/$V-$API-mirror.png; mem "mirroring"; order count; sleep 1; order mirror off; sleep 4; mem "mirror off"; fi
  adb shell am force-stop $P; sleep 1; adb shell am start -n $P/.MainActivity >/dev/null; sleep 8
  for i in 0 1 2 3 4 5 6 7 8 9; do adb exec-out screencap -p > ../shots/$V-$API-$i.png; adb shell input keyevent DPAD_DOWN; sleep 1; done
  for n in 0 7; do echo "SHOT $V-$API-$n"; base64 -w 200 ../shots/$V-$API-$n.png | sed 's/^/B64 /'; done
  adb shell input keyevent HOME; sleep 5; mem "in the background"; order count; sleep 1
  grep HOST host-$V-$API.log | sed "s/^HOST/RESULT api$API $V host/" | cut -c1-230 | uniq -c | tail -70
  adb logcat -d | grep -E "FATAL|E AndroidRuntime|TwinDeskTV" | grep -v "nativeloader" | tail -25
  pkill -f tvhost.js; pkill -f 'tail -f orders'; sleep 1
done
