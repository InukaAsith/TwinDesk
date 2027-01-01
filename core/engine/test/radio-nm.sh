#!/bin/sh
# nmcli, the wifiap tool and pkexec for wifi.js: says what $WIFI_TEST holds, writes down what it was asked.
d=$WIFI_TEST; me=${0##*/}; line=$me; pass=
for a in "$@"; do
  [ "$pass" = 1 ] && { line="$line <$(stat -c %a "$a") $(cat "$a")>"; pass=2; continue; }
  case "$a" in /*/twindesk-??????/twindesk-wifiap) a="<copy>";; esac
  line="$line <$a>"; [ "$a" = passwd-file ] && pass=1
done
echo "$line" >> "$d/log"
fail() { [ -s "$d/fail-$1" ] || return 0; m=$(head -n 1 "$d/fail-$1"); [ -e "$d/always" ] || sed -i 1d "$d/fail-$1"; echo "${m#* }" >&2; exit "${m%% *}"; }
case "$me" in
  pkexec) fail pkexec; exit 0;;
  nmcli) ;;
  *) fail "tool-$1"; case "$1" in version) cat "$d/version";; check) cat "$d/check";; add) echo 1;; esac; exit 0;;
esac
[ -e "$d/gone" ] && { echo "Error: NetworkManager is not running." >&2; exit 8; }
case "$*" in
  *DEVICE,TYPE,STATE,CONNECTION*) cat "$d/device";;
  *DEVICE,STATE*) fail states; cat "$d/states"; sed -i s/unmanaged/disconnected/ "$d/states";;
  *WIFI-PROPERTIES*) cat "$d/props";;
  *IN-USE*) cat "$d/channel";;
  *--active*) cat "$d/active";;
  "-t -f SSID"*) cat "$d/ssids";;
  "radio wifi") cat "$d/radio";;
  "radio wifi on") fail radio; echo enabled > "$d/radio";;
  "radio wifi off") echo disabled > "$d/radio";;
  *"connection up"*passwd-file*) fail up;;
  "connection add"*) fail add;;
esac
