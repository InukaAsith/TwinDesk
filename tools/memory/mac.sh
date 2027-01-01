#!/bin/bash
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# What TwinDesk 4 takes on a Mac: each program's footprint (Activity Monitor's Memory column) in the menu bar, with the window
# open, and after it's closed; and what its files weigh.   mac.sh <TwinDesk.app>
APP=$1; D=$(mktemp -d); export MACSHARE_PROFILE=$D/data; mkdir -p "$MACSHARE_PROFILE"
look() {
  echo "== $1"
  # WebKit's programs are the system's children, not ours: every one there is, as nothing else has pages here.
  for p in $(pgrep -f "$APP/Contents" ; pgrep -f 'com.apple.WebKit'); do
    n=$(ps -o comm= -p $p | sed 's|.*/||'); [ -n "$n" ] || continue
    printf '%s %s %s\n' "$(sudo footprint -p $p 2>/dev/null | awk '/Footprint:/{for(i=1;i<NF;i++)if($i=="Footprint:"){v=$(i+1);u=$(i+2)}} END{if(u~/^KB/)v/=1024;if(u~/^GB/)v*=1024;printf "%.1f",v}')" "$n" "$p"
  done | sort -rn | awk '{t+=$1; printf "%8.1f MB  %s (%s)\n",$1,$2,$3} END{printf "%8.1f MB together\n",t}'
}
B="$APP/Contents/MacOS/TwinDesk"
# What the second helper is told at the start: an app of its own with one that writes it down.
if [ -n "$TOLD" ]; then
  cp -R "$APP" $D/Told.app; h=$(find $D/Told.app -name macshare-helper -type f | head -1); mv "$h" "$h.real"
  printf '#!/bin/sh\ncase "$*" in *--beside*) tee -a %s/told | "$0.real" "$@";; *) exec "$0.real" "$@";; esac\n' $D > "$h"; chmod +x "$h"
  MACSHARE_PROFILE=$D/told-data $D/Told.app/Contents/MacOS/TwinDesk --hidden > $D/told.log 2>&1 & t=$!; sleep 25; echo "== the second helper is told"; cut -c1-300 $D/told; grep helper $D/told.log; kill $t; sleep 3
fi
"$B" --hidden > $D/log 2>&1 & main=$!
sleep 25; look 'the menu bar, just started'
for p in $(pgrep -f "$APP/Contents"); do echo "-- $(ps -o comm= -p $p | sed 's|.*/||')"; sudo footprint -p $p 2>/dev/null | sed -n '/Dirty/,$p' | head -14; done
"$B" > /dev/null 2>&1 & sleep 30; look 'the window open'; screencapture -x mac-window.png
osascript -e 'tell application "System Events" to tell (first process whose unix id is '$main') to click (first button of window 1 whose subrole is "AXCloseButton")' 2>&1 | tail -1
sleep 27; look 'the window closed'; screencapture -x mac-closed.png
"$B" > /dev/null 2>&1 & sleep 20; look 'the window open again'; screencapture -x mac-again.png
sips -s format jpeg -s formatOptions 30 -Z 700 mac-again.png --out $D/again.jpg >/dev/null 2>&1; echo "SEEN $(base64 -i $D/again.jpg | tr -d '\n')"
kill $main; sleep 3; tail -20 $D/log
echo '== the files'; du -sm "$APP"; find "$APP" -type f -size +700k -exec ls -l {} + | awk '{printf "%8.2f MB  ",$5/1048576; $1=$2=$3=$4=$5=$6=$7=$8=""; print}' | sort -rn | head -30


