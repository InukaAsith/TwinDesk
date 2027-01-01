#!/bin/bash
# The engine on Windows against today's app on Windows (Git's bash; test/build-windows.cmd first). Linux's and the Mac's own
# parts are in run.sh. A seed repeats the random parts.
cd "$(dirname "$0")/.."
[ -n "$WS_MODULE" ] || { [ -d out/node_modules/ws ] || npm install --silent --no-save --prefix out ws@8 >/dev/null; export WS_MODULE="$PWD/out/node_modules/ws"; }
seed=${1:-$(date +%s)}; n=$((seed % 1000000)); bad=0
# These wait on real clocks and sockets: with the same seed a difference comes again, a busy computer's doesn't.
timed='test/@(link|links|airplay|discovery|receive|filesmesh).js'; shopt -s extglob
part() { # 12 at once, as in run.sh; what each said comes whole, and any that isn't the same fails it all
  local ids= k=0
  for c in "$@"; do k=$((k + 1)); while [ "$(jobs -rp | wc -l)" -ge 12 ]; do sleep 0.2; done; (once() { bash -c "$c" > "out/said$k.txt" 2>&1; }; once; r=$?; case "$r$c" in 0*) ;; *$timed*) grep -aE "^FAIL" "out/said$k.txt" | head -5 | cut -c1-600; echo "== again: $c"; once; r=$?;; esac; echo "== $c: $r"; [ $r = 0 ] || grep -aE -A4 "^FAIL|Error" "out/said$k.txt" | cut -c1-600 | head -40; tail -c 3000 "out/said$k.txt"; exit $r) & ids="$ids $!"; done
  for id in $ids; do wait "$id" || bad=1; done
}
part "node test/peerapps.js out/peerapps-test.exe 200 $n"
part "node test/macapps.js out/macapps-test.exe 200 $n"
part "node test/rzsolo.js out/rzsolo-test.exe 200 $n"
part "node test/mediapos.js out/mediapos-test.exe 200 $n"
part "node test/plays.js out/plays-test.exe 700 $n"
part "node test/screenset.js out/screenset-test.exe 600 $n"
part "node test/screenlook.js out/screenlook-test.exe 400 $n"
part "node test/vddwin.js out/vddwin-test.exe 400 $n"
part "node test/small.js out/small-test.exe 20000 $n"
part "node test/btaudio.js out/btaudio-test.exe 300 $n"
part "node test/ownsound.js out/ownsound-test.exe 300 $n"
part "node test/mic.js out/mic-test.exe 200 $n"
part "node test/plugstream.js out/plugstream-test.exe 300 $n"
part "node test/relay.js out/relay-test.exe 200 $n"
part "node test/enginesview.js out/enginesview-test.exe 1 $n"
part "node test/iphonebt.js out/iphonebt-test.exe 300 $n"
part "node test/phonemanage.js out/phonemanage-test.exe 300 $n"
part "node test/phonekey.js out/phonekey-test.exe 200 $n"
part "node test/rezume.js out/rezume-test.exe 60 $n"
part "node test/rzpick.js out/rzpick-test.exe 200 $n"
part "node test/sysapps.js out/sysapps-test.exe 500 $n"
part "out/phoneterm-test.exe"
part "node test/flick.js out/flick-test.exe 1500 $n"
part "node test/fileshelf.js out/fileshelf-test.exe 200 $n"
part "node test/qrshare.js out/qrshare-test.exe $n"
part "node test/meshmgr.js out/meshmgr-test.exe 200 $n"
part "out/input-test.exe"
part "printf 'q\n' | out/engine.exe data=out/tried tcp=0 udp=47941 | grep Ready"
part "cargo test --release --manifest-path ../tdfast/Cargo.toml"
# The real clipboard against Electron's (what's on it is lost). ELECTRON: its electron.exe.
[ -z "$ELECTRON" ] || part "node test/board.js out/board-test.exe"
part "node test/remoteinput.js out/remoteinput-test.exe 40000 $n" "node test/json.js out/json-test.exe" "node test/history.js out/history-test.exe 30 $n" "node test/chats.js out/chats-test.exe 40 $n" "node test/searchindex.js out/searchindex-test.exe" "node test/sender.js out/sender-test.exe $n" "node test/sound.js out/sound-test.exe $n" "node test/soundmesh.js out/soundmesh-test.exe $n" "node test/pairsync.js out/pairsync-test.exe 900 $n" "node test/clip.js out/clip-test.exe 400 $n" "node test/clipone.js out/clipone-test.exe 250 $n" "node test/fclip.js out/fclip-test.exe 250 $n" \
  "node test/phonepicture.js out/phonepicture-test.exe 100 $n" "node test/alerts.js out/alerts-test.exe 150 $n" "node test/unlocks.js out/unlocks-test.exe $n" "node test/fullkvm.js out/fullkvm-test.exe $n" "node test/iossign.js out/iossign-test.exe 60 $n" "node test/airplayhost.js out/airplayhost-test.exe 100 $n" "node test/airplay.js out/airplay-test.exe 40 $n" "node test/deckmodel.js out/deckmodel-test.exe $n" "node test/phonebackup.js out/phonebackup-test.exe 120 $n" "node test/phoneout.js out/phoneout-test.exe 120 $n" "node test/tether.js out/tether-test.exe 80 $n" "node test/phonenet.js out/phonenet-test.exe 100 $n" "node test/foldershare.js out/foldershare-test.exe 100 $n" "node test/phonesave.js out/phonesave-test.exe 60 $n" "node test/phonemount.js out/phonemount-test.exe 100 $n" "node test/cameras.js out/cameras-test.exe 300 $n" "node test/wired.js out/wired-test.exe 200 $n" "node test/iosmesh.js out/iosmesh-test.exe 100 $n" "node test/deck.js out/deck-test.exe $n 100" "node test/decksys.js out/decksys-test.exe $n" "node test/deckagents.js out/deckagents-test.exe $n" "node test/obs.js out/obs-test.exe $n" out/deckhere-test.exe "node test/spaces.js out/spaces-test.exe $n" "node test/appwindows.js out/appwindows-test.exe $n" "node test/front.js out/front-test.exe $n" "node test/tray.js out/tray-test.exe $n" "node test/pads.js out/pads-test.exe $n" \
  "node test/layout.js out/layout-test.exe $n" "node test/phonekvm.js out/phonekvm-test.exe 600 $n" "node test/phonebridge.js out/phonebridge-test.exe 180 $n" "node test/phoneapps.js out/phoneapps-test.exe 150 $n" "node test/phoneview.js out/phoneview-test.exe 90 $n" "node test/phonehub.js out/phonehub-test.exe 150 $n" "node test/ancs.js out/ancs-test.exe 100 $n" "node test/notifs.js out/notifs-test.exe 63 $n" "node test/callaudio.js out/callaudio-test.exe 160 $n" "node test/layoutsync.js out/layoutsync-test.exe $n" "node test/pcscreen.js out/pcscreen-test.exe $n" \
  "node test/pairing.js out/pairing-test.exe 600 $n" "node test/pairing.js out/meshpair-test.exe 400 $n mesh" "node test/netlink.js out/netlink-test.exe 5000 $n" "node test/wifiwin.js out/wifiwin-test.exe 600 $n" "node test/updates.js out/updates-test.exe $n" "test/updates-real.sh"
part "node test/webhub.js out/webhub-test.exe 120 $n"
part "node test/webhost.js out/webhost-test.exe"
part "node test/lane.js out/lane-test.exe $n" "node test/link.js out/guest-test.exe $n" "node test/links.js out/keeper-test.exe $n" "node test/maclink.js out/solo-test.exe $n" "node test/discovery.js out/finder-test.exe $n" "node test/ble.js out/ble-test.exe 300 $n"
part "node test/turn.js out/turn-test.exe 200 $n" "node test/oneport.js out/host-test.exe" "node test/oneport.js out/meshhost-test.exe '' mesh" "node test/server.js out/host-test.exe" "node test/meshserver.js out/meshhost-test.exe '' $n"
part "node test/files.js out/mover-test.exe waits $n" "node test/files.js out/mover-test.exe moves0 $n" "node test/files.js out/mover-test.exe moves1 $n" "node test/files.js out/mover-test.exe moves2 $n"
part "node test/filesmesh.js out/meshmover-test.exe fx2" "node test/filesmesh.js out/meshmover-test.exe fx" "node test/keeping.js out/keeping-test.exe 60 $n" "node test/receive.js out/receiving-test.exe 40 $n" "node test/dragin.js out/dragin-test.exe 14 $n" "node test/outbox.js out/outbox-test.exe 100 $n" "node test/sending.js out/sending-test.exe 40 $n"
part "node test/debug.js out/debug-test.exe 40 $n" "node test/debugdesk.js out/debugdesk-test.exe 20 $n" "node test/history.js out/history-test.exe 30 $n" "node test/chats.js out/chats-test.exe 40 $n" "node test/searchindex.js out/searchindex-test.exe" # what's kept, the logs and the Debug tab
part "node test/plugnode.js out/plugins-test.exe files" "node test/plugnode.js out/plugins-test.exe streams" "node test/plugnode.js out/plugins-test.exe web" "node test/plugnode.js out/plugins-test.exe sockets" "node test/plugnode.js out/plugins-test.exe numbers" "node test/plugnode.js out/plugins-test.exe words" "node test/plugnode.js out/plugins-test.exe threads" "node test/plugnode.js out/plugins-test.exe programs" "node test/plugnode.js out/plugins-test.exe databases"
part "node test/drive.js out/drive-test.exe engine 100 $n" "node test/drive.js out/drive-test.exe mesh ccc 2 $n" "node test/drive.js out/drive-test.exe mesh cjc 2 $n" # TwinDesk Drive
part "node test/plugpeers.js out/plughost-test.exe files" "node test/plugpeers.js out/plughost-test.exe phones" "node test/plugservices.js out/plughost-test.exe win" # what plugins get of TwinDesk
part "node test/plugmodel.js out/plugmodel-test.exe $n" "node test/localapi.js out/localapi-test.exe $n" "node test/plughost.js out/plughost-test.exe $n 300" "node test/plugins.js out/plugins-test.exe $n 100" # plugins, the Local API
mkdir -p out/joined && part "out/joined-test.exe out/joined 12 $n" # files whole, from C++ to C++
exit $bad
