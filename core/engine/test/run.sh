#!/bin/sh
# The engine's C++ pieces against the JavaScript they're rewrites of, with the memory checkers. Takes four minutes.
# A seed as the argument repeats those conversations.
set -e
cd "$(dirname "$0")/.."
mkdir -p out
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
$cc test/appmacstop.cpp -o out/appmacstop-test -lpthread
out/appmacstop-test
$cc test/ownnet.cpp -o out/ownnet-test
out/ownnet-test
$cc test/appmacfiles.cpp appmacfiles.cpp -o out/appmacfiles-test
node test/appmacfiles.js out/appmacfiles-test
$cc test/appmacfront.cpp appmacfiles.cpp fclip.cpp -o out/appmacfront-test
node test/appmacfront.js out/appmacfront-test
test/mac-drop-wire.sh
$cc test/appmachelper.cpp appmachelper.cpp helper.cpp child.cpp usbadb.cpp program.cpp places.cpp disk.cpp loop.cpp -o out/appmachelper-test -lcrypto -lpthread
node test/appmachelper.js out/appmachelper-test
$cc test/appmacsystem.cpp appmacsystem.cpp -o out/appmacsystem-test
node test/appmacsystem.js out/appmacsystem-test
test/mac-drag.sh
# As many at a time as there are processors: all at once takes more memory than there is.
cargo build --quiet --release --manifest-path ../tdfast/Cargo.toml # the lane's lines, for kvm-test
printf '%s\n' plays wakes appplays test/plays |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' screenset test/screenset |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' screenlook test/screenlook |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' vddwin test/vddwin |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' clipact modules test/small |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' btaudio test/btaudio |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' ownsound test/ownsound |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' mic appmic test/mic |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' appfullkvm |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' plugstream test/plugstream |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' plugwins |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' relay test/relay |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' enginesview test/enginesview |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' iphonebt test/iphonebt |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' phonemanage test/phonemanage |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' phonekey test/phonekey |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' rezume rzlive rzshelf apprezume test/rezume test/rzlive |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' peerapps apppeerapps test/peerapps |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' macapps appmacapps test/macapps |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' rzsolo apprzsolo test/rzsolo |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' mediapos appmediapos test/mediapos |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' rzpick apprzpick test/rzpick |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' pty phoneterm appkeep test/phoneterm sysapps appsysapps test/sysapps |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' flick test/flick fileshelf test/fileshelf filemenu test/filemenu zipstream qrshare nfc test/qrshare |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' meshmgr appmeshmgr test/meshmgr |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
printf '%s\n' remoteinput alerts phonestate test/alerts phonepicture test/phonepicture webhost webcap webrecv pcmedia mpris test/webhost test/desktopinput unlockkeys unlockhost unlockclient proximitylock locksync test/unlocks svclink fullkvmhelper unlockservice stream test/svc kvmservice fullkvmd fullkvm test/fullkvm applockprompt test/applockprompt appmac appseveral files filesmesh transfers partials fx2 fx2engine machine iossign iossignhost test/iossign desktopinput airplay airplaynet airplaykeys playfair airplayhost test/airplay test/airplayhost phonebackup vcard phoneout phonetray sockets tetherrelay tether weburl phonenet shareserver mounter foldershare mirrorsave androidfull usbadb phonemount vcam camdriver camshare phonephoto wired iosnet iosusb phonerelay androidrelay iosmesh test/iosmesh test/wired test/cameras test/phonebackup test/phoneout test/tether test/phonenet test/foldershare test/phonesave test/phonemount settings test/settings kvm kvmmap kvmparts meshkvm lane test/kvm input kvminput test/kvminput presets test/presets loop web http turn ble helper child netlink wifi wifiwin safe identity pcscreen screen test/pcscreen soundroute sound soundmesh soundlocal test/soundlocal deckmodel test/deckmodel deck test/deck decksys test/decksys obs https test/obs webhub webhttp webserver webcert webpush mdnshost test/webhub deckagents test/deckagents deckhost desktopapps test/desktopapps png deckhere test/deckhere macspaces displayshots test/spaces appwindows test/appwindows kdemoves kdemoves_linux test/kde vdd_linux test/vdd front test/front places disk loopback loopback_linux test/sound test/soundmesh test/loopback quiet server pairing link upgrade lantype maclink links meshstore meshpairing meshserver hub test/hub pairsync meshedges discovery clip clipone cliprules fclip test/clip test/clipone test/fclip test/keeper test/finder test/guest test/solo test/host test/pairing test/meshhost test/meshpair test/pairsync test/meshedges test/turn test/radio test/netwifi test/nmwifi test/pcwifi test/safe test/json sender test/sender layout layoutsync keys portals test/layout test/layoutsync test/keys program adb test/adb phoneinput scrcpy test/scrcpy phonekvm test/phonekvm phonebridge test/phonebridge nativescreen phoneapps test/phoneapps phonekeys phonelock apppanel phoneview phoneshow test/phoneview phonehub test/phonehub ancs ancspeople ancscall test/ancs notifrules notifpop notifs notifylinux test/notifs callaudio callsound test/callaudio fetch fetch_curl updates selfupdate test/updates keyring applog watchdog peerlogs meshdebug debuglocal debugdesk devctl devlocal perf test/devctl test/debug test/debuglocal test/debugdesk test/watchdog history test/history test/removed chats test/chats test/searchindex tray words test/tray pads phoneremote test/pads firewall startlogin inputaccess_linux paddriver test/systembits |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
$cc out/loop.o out/web.o out/http.o out/turn.o out/quiet.o out/server.o out/pairing.o out/test-host.o -o out/host-test -lssl -lcrypto
$cc out/loop.o out/pairing.o out/test-pairing.o -o out/pairing-test -lcrypto
$cc out/loop.o out/web.o out/http.o out/turn.o out/quiet.o out/meshserver.o out/meshpairing.o out/meshstore.o out/pairing.o out/test-meshhost.o -o out/meshhost-test -lssl -lcrypto
$cc out/loop.o out/web.o out/http.o out/turn.o out/quiet.o out/meshserver.o out/meshpairing.o out/meshstore.o out/pairing.o out/link.o out/upgrade.o out/lantype.o out/discovery.o out/links.o out/cliprules.o out/hub.o out/test-hub.o -o out/hub-test -lssl -lcrypto
$cc out/loop.o out/meshpairing.o out/meshstore.o out/pairing.o out/test-meshpair.o -o out/meshpair-test -lcrypto
$cc out/pairsync.o out/test-pairsync.o -o out/pairsync-test
$cc out/meshedges.o out/cliprules.o out/test-meshedges.o -o out/meshedges-test -lcrypto
$cc out/loop.o out/turn.o out/test-turn.o -o out/turn-test -lcrypto
$cc out/loop.o out/ble.o out/helper.o out/child.o out/test-radio.o -o out/ble-test -lcrypto
$cc out/loop.o test/fastlink.cpp -o out/fastlink-test -lcrypto
$cc out/loop.o out/netlink.o out/test-netwifi.o -o out/netlink-test -lcrypto
$cc out/loop.o out/wifi.o out/test-nmwifi.o -o out/wifi-test -pthread
$cc out/loop.o out/wifiwin.o out/test-pcwifi.o -o out/wifiwin-test -lcrypto
$cc remoteinput.cpp test/remoteinput.cpp -o out/remoteinput-test
$cc out/safe.o out/keyring.o out/identity.o out/test-safe.o -o out/safe-test -lcrypto -ldl
$cc out/test-json.o -o out/json-test
$cc out/loop.o out/web.o out/quiet.o out/link.o out/upgrade.o out/lantype.o out/discovery.o out/links.o out/meshstore.o out/test-keeper.o -o out/keeper-test -lssl -lcrypto
$cc out/clip.o out/cliprules.o out/history.o out/disk.o out/loop.o out/safe.o out/keyring.o out/test-clip.o -o out/clip-test -lcrypto -ldl -pthread
$cc out/clip.o out/clipone.o out/cliprules.o out/history.o out/disk.o out/loop.o out/safe.o out/keyring.o out/test-clipone.o -o out/clipone-test -lcrypto -ldl -pthread
$cc out/history.o out/cliprules.o out/disk.o out/loop.o out/safe.o out/keyring.o out/test-history.o -o out/history-test -lcrypto -ldl -pthread
$cc out/history.o out/cliprules.o out/disk.o out/loop.o out/safe.o out/keyring.o out/test-removed.o -o out/removed-test -lcrypto -ldl -pthread
$cc out/chats.o out/test-chats.o -o out/chats-test -lcrypto
$cc out/test-searchindex.o -o out/searchindex-test
$cc out/applog.o out/watchdog.o out/peerlogs.o out/meshdebug.o out/disk.o out/loop.o out/test-debug.o -o out/debug-test -lcrypto -pthread
$cc out/applog.o out/debuglocal.o out/program.o out/disk.o out/loop.o out/test-debuglocal.o -o out/debuglocal-test -lcrypto -pthread
$cc out/devctl.o out/devlocal.o out/perf.o out/deckhost.o out/program.o out/loop.o out/test-devctl.o -o out/devctl-test -pthread
$cc out/applog.o out/debugdesk.o out/meshdebug.o out/loop.o out/test-debugdesk.o -o out/debugdesk-test -lcrypto -pthread
$cc out/applog.o out/watchdog.o out/loop.o out/test-watchdog.o -o out/watchdog-test -pthread
$cc out/fclip.o out/cliprules.o out/test-fclip.o -o out/fclip-test -lcrypto
$cc out/loop.o out/discovery.o out/lantype.o out/test-finder.o -o out/finder-test
$cc out/loop.o out/web.o out/quiet.o out/link.o out/upgrade.o out/lantype.o out/discovery.o out/test-guest.o -o out/guest-test -lssl -lcrypto
$cc out/loop.o out/web.o out/quiet.o out/link.o out/upgrade.o out/lantype.o out/discovery.o out/maclink.o out/test-solo.o -o out/solo-test -lssl -lcrypto
$cc out/pcscreen.o out/screen.o out/test-pcscreen.o -o out/pcscreen-test
$cc out/sender.o out/test-sender.o -o out/sender-test
$cc out/soundroute.o out/sound.o out/test-sound.o -o out/sound-test
$cc out/soundroute.o out/sound.o out/soundmesh.o out/test-soundmesh.o -o out/soundmesh-test
$cc out/soundlocal.o out/test-soundlocal.o -o out/soundlocal-test
[ out/ada.o -nt ../ada/ada.cpp ] || ${CXX:-c++} -std=c++17 -O1 -w -c ../ada/ada.cpp -o out/ada.o
$cc out/deckmodel.o out/test-deckmodel.o out/ada.o -o out/deckmodel-test
$cc out/deck.o out/deckmodel.o out/places.o out/disk.o out/loop.o out/test-deck.o out/ada.o -o out/deck-test -lcrypto -pthread
$cc out/decksys.o out/deckmodel.o out/ada.o out/places.o out/disk.o out/loop.o out/test-decksys.o -o out/decksys-test -lcrypto -pthread
$cc out/obs.o out/https.o out/http.o out/web.o out/loop.o out/places.o out/disk.o out/test-obs.o -o out/obs-test -lssl -lcrypto -pthread
$cc out/webhub.o out/webhttp.o out/webserver.o out/webcert.o out/webpush.o out/mdnshost.o out/https.o out/http.o out/web.o out/loop.o out/lantype.o out/discovery.o out/places.o out/disk.o out/test-webhub.o -o out/webhub-test -lssl -lcrypto -pthread
$cc out/webhost.o out/webcap.o out/webrecv.o out/pcmedia.o out/mpris.o out/program.o out/child.o out/pcscreen.o out/remoteinput.o out/webhub.o out/webhttp.o out/webserver.o out/webcert.o out/webpush.o out/mdnshost.o out/https.o out/http.o out/web.o out/loop.o out/lantype.o out/discovery.o out/places.o out/disk.o out/test-webhost.o -o out/webhost-test -lssl -lcrypto -lrt -pthread
$cc out/deckagents.o out/deckmodel.o out/ada.o out/places.o out/disk.o out/loop.o out/test-deckagents.o -o out/deckagents-test -lcrypto -pthread
$cc out/desktopapps.o out/deckhost.o out/png.o out/cliprules.o out/program.o out/places.o out/disk.o out/loop.o out/test-desktopapps.o -o out/desktopapps-test -lcrypto -lpng -ldl -pthread
$cc out/deckhere.o out/deck.o out/deckmodel.o out/ada.o out/decksys.o out/deckagents.o out/deckhost.o out/desktopapps.o out/obs.o out/https.o out/http.o out/web.o out/png.o out/cliprules.o out/program.o out/places.o out/disk.o out/loop.o out/test-deckhere.o -o out/deckhere-test -lssl -lcrypto -lpng -ldl -pthread
$cc out/macspaces.o out/displayshots.o out/test-spaces.o -o out/spaces-test
$cc out/appwindows.o out/kdemoves.o out/places.o out/presets.o out/disk.o out/loop.o out/test-appwindows.o -o out/appwindows-test -lcrypto -pthread
$cc out/kdemoves.o out/kdemoves_linux.o out/appwindows.o out/places.o out/presets.o out/program.o out/disk.o out/loop.o out/test-kde.o -o out/kde-test -lcrypto -pthread
$cc out/vdd_linux.o out/kdemoves.o out/kdemoves_linux.o out/appwindows.o out/pcscreen.o out/places.o out/presets.o out/program.o out/disk.o out/loop.o out/test-vdd.o -o out/vdd-test -lcrypto -pthread
$cc out/tray.o out/words.o out/keys.o out/places.o out/disk.o out/loop.o out/test-tray.o -o out/tray-test -lcrypto -pthread
$cc out/pads.o out/phoneremote.o out/loop.o out/test-pads.o -o out/pads-test -lcrypto -pthread
$cc out/firewall.o out/paddriver.o out/pads.o out/child.o out/startlogin.o out/inputaccess_linux.o out/kdemoves_linux.o out/program.o out/fetch.o out/fetch_curl.o out/places.o out/disk.o out/loop.o out/test-systembits.o -o out/systembits-test -lcrypto -ldl -pthread
$cc out/front.o out/child.o out/deckhost.o out/program.o out/png.o out/cliprules.o out/ada.o out/places.o out/disk.o out/loop.o out/test-front.o -o out/front-test -lcrypto -lpng -ldl -pthread
$cc out/loop.o out/loopback.o out/loopback_linux.o out/test-loopback.o -o out/loopback-test -pthread
$cc out/layout.o out/test-layout.o -o out/layout-test
$cc out/layout.o out/layoutsync.o out/cliprules.o out/test-layoutsync.o -o out/layoutsync-test -lcrypto
$cc out/layout.o out/keys.o out/portals.o out/test-keys.o -o out/keys-test
$cc out/presets.o out/test-presets.o -o out/presets-test
$cc out/settings.o out/discovery.o out/portals.o out/presets.o out/keys.o out/layout.o out/lantype.o out/loop.o out/test-settings.o -o out/settings-test -lssl -lcrypto
$cc appmacpage.cpp test/appmacpage.cpp remoteinput.cpp pcscreen.cpp -o out/appmacpage-test -lpthread
$cc out/settings.o out/discovery.o out/portals.o out/presets.o out/keys.o out/layout.o out/lantype.o out/loop.o appmac.cpp appmacpage.cpp test/appmacset.cpp remoteinput.cpp pcscreen.cpp -o out/appmacset-test -lssl -lcrypto -lpthread
$cc appmac.cpp test/appmac.cpp out/settings.o out/discovery.o out/portals.o out/presets.o out/keys.o out/layout.o out/lantype.o out/loop.o -o out/appmac-test -lssl -lcrypto
$cc out/kvm.o out/kvmmap.o out/kvmparts.o out/meshkvm.o out/lane.o out/loop.o out/layout.o out/layoutsync.o out/cliprules.o out/keys.o out/presets.o out/portals.o out/test-kvm.o ../tdfast/target/release/libtdfast.a -o out/kvm-test -lssl -lcrypto -lpthread -lm
$cc out/kvm.o out/kvmmap.o out/kvmparts.o out/meshkvm.o out/lane.o out/loop.o out/layout.o out/layoutsync.o out/cliprules.o out/keys.o out/presets.o out/portals.o out/input.o out/kvminput.o out/helper.o out/child.o out/desktopinput.o out/program.o out/test-kvminput.o ../tdfast/target/release/libtdfast.a -o out/kvminput-test -lssl -lcrypto -lpthread -lm
$cc out/fetch.o out/fetch_curl.o out/updates.o out/selfupdate.o out/loop.o out/program.o out/disk.o out/test-updates.o -o out/updates-test -lcrypto -ldl -pthread
$cc out/loop.o out/program.o out/adb.o out/test-adb.o -o out/adb-test -lcrypto -pthread
$cc out/loop.o out/web.o out/program.o out/adb.o out/phoneinput.o out/scrcpy.o out/test-scrcpy.o -o out/scrcpy-test -lssl -lcrypto -pthread
$cc out/phonekvm.o out/phonekeys.o out/phoneinput.o out/test-phonekvm.o -o out/phonekvm-test
$cc out/loop.o out/program.o out/adb.o out/phoneinput.o out/phonebridge.o out/test-phonebridge.o -o out/phonebridge-test -lcrypto -pthread
$cc out/loop.o out/phoneinput.o out/nativescreen.o out/phonelock.o out/phoneapps.o out/test-phoneapps.o -o out/phoneapps-test -lcrypto -pthread
$cc out/loop.o out/phoneinput.o out/phonekeys.o out/phonelock.o out/apppanel.o out/phoneapps.o out/phoneview.o out/test-phoneview.o -o out/phoneview-test -lcrypto -pthread
$cc out/loop.o out/phonehub.o out/test-phonehub.o -o out/phonehub-test -lcrypto -pthread
$cc out/loop.o out/ancs.o out/ancspeople.o out/ancscall.o out/test-ancs.o -o out/ancs-test -pthread
$cc out/loop.o out/program.o out/cliprules.o out/notifrules.o out/notifpop.o out/notifs.o out/notifylinux.o out/test-notifs.o -o out/notifs-test -lcrypto -pthread
$cc out/loop.o out/web.o out/http.o out/child.o out/program.o out/adb.o out/callaudio.o out/callsound.o out/test-callaudio.o -o out/callaudio-test -lssl -lcrypto -pthread
$cc out/loop.o out/places.o out/disk.o out/phonehub.o out/phonebackup.o out/vcard.o out/test-phonebackup.o -o out/phonebackup-test -lcrypto -pthread
$cc out/loop.o out/places.o out/disk.o out/phonehub.o out/phoneout.o out/phonetray.o out/test-phoneout.o -o out/phoneout-test -lcrypto -pthread
$cc out/loop.o out/web.o out/http.o out/phonehub.o out/sockets.o out/tetherrelay.o out/tether.o out/test-tether.o -o out/tether-test -lssl -lcrypto -pthread
$cc out/loop.o out/web.o out/http.o out/program.o out/phonehub.o out/sockets.o out/weburl.o out/phonenet.o out/test-phonenet.o -o out/phonenet-test -lssl -lcrypto -pthread
$cc out/loop.o out/web.o out/http.o out/program.o out/adb.o out/places.o out/disk.o out/weburl.o out/phonehub.o out/shareserver.o out/mounter.o out/foldershare.o out/test-foldershare.o -o out/foldershare-test -lssl -lcrypto -pthread
$cc out/loop.o out/program.o out/places.o out/disk.o out/fetch.o out/fetch_curl.o out/mirrorsave.o out/androidfull.o out/test-phonesave.o -o out/phonesave-test -lcrypto -ldl -pthread
$cc out/loop.o out/web.o out/http.o out/program.o out/adb.o out/places.o out/disk.o out/weburl.o out/mounter.o out/usbadb.o out/phonemount.o out/test-phonemount.o -o out/phonemount-test -lssl -lcrypto -pthread
$cc out/loop.o out/program.o out/places.o out/disk.o out/vcam.o out/camdriver.o out/camshare.o out/phonephoto.o out/test-cameras.o -o out/cameras-test -lcrypto -pthread
$cc out/loop.o out/web.o out/places.o out/disk.o out/sockets.o out/iosnet.o out/wired.o out/test-wired.o -o out/wired-test -lssl -lcrypto -pthread
$cc out/iosusb.o out/phonerelay.o out/androidrelay.o out/iosmesh.o out/phonekeys.o out/nativescreen.o out/phoneinput.o out/http.o out/web.o out/loop.o out/places.o out/program.o out/disk.o out/test-iosmesh.o -o out/iosmesh-test -lssl -lcrypto -pthread
$cc out/airplay.o out/airplaynet.o out/airplaykeys.o out/playfair.o out/sockets.o out/http.o out/web.o out/loop.o out/test-airplay.o -o out/airplay-test -lssl -lcrypto -pthread
$cc out/airplayhost.o out/airplay.o out/airplaynet.o out/airplaykeys.o out/playfair.o out/sockets.o out/http.o out/web.o out/loop.o out/test-airplayhost.o -o out/airplayhost-test -lssl -lcrypto -pthread
$cc out/iossign.o out/iossignhost.o out/updates.o out/child.o out/disk.o out/places.o out/safe.o out/keyring.o out/fetch.o out/fetch_curl.o out/program.o out/loop.o out/test-iossign.o -o out/iossign-test -lssl -lcrypto -pthread -ldl
$cc out/desktopinput.o out/program.o out/loop.o out/test-desktopinput.o -o out/desktopinput-test -lcrypto -pthread
$cc out/peerapps.o out/test-peerapps.o -o out/peerapps-test -lcrypto
$cc out/macapps.o out/test-macapps.o -o out/macapps-test -lcrypto
$cc out/plays.o out/wakes.o out/places.o out/disk.o out/loop.o out/test-plays.o -o out/plays-test -lcrypto -pthread
$cc out/screenset.o out/layout.o out/layoutsync.o out/cliprules.o out/loop.o out/test-screenset.o -o out/screenset-test -lcrypto -pthread
$cc out/screenlook.o out/words.o out/places.o out/disk.o out/loop.o out/test-screenlook.o -o out/screenlook-test -lcrypto -pthread
$cc out/vddwin.o out/pcscreen.o out/loop.o out/test-vddwin.o -o out/vddwin-test -lcrypto -pthread
$cc out/clipact.o out/modules.o out/test-small.o -o out/small-test -lcrypto -pthread
$cc out/btaudio.o out/loop.o out/test-btaudio.o -o out/btaudio-test -lcrypto -pthread
$cc out/ownsound.o out/loop.o out/test-ownsound.o -o out/ownsound-test -lcrypto -pthread
$cc out/mic.o out/loop.o out/test-mic.o -o out/mic-test -lcrypto -pthread
$cc out/plugstream.o out/web.o out/http.o out/stream.o out/loop.o out/test-plugstream.o -o out/plugstream-test -lssl -lcrypto -pthread
$cc out/relay.o out/loop.o out/web.o out/test-relay.o -o out/relay-test -lssl -lcrypto -pthread
$cc out/enginesview.o out/test-enginesview.o -o out/enginesview-test -lcrypto -pthread
$cc out/iphonebt.o out/test-iphonebt.o -o out/iphonebt-test -lcrypto -pthread
$cc out/phonemanage.o out/phonelock.o out/phoneapps.o out/sysapps.o out/test-phonemanage.o -o out/phonemanage-test -lcrypto -pthread
$cc out/phonekey.o out/unlockkeys.o out/unlockclient.o out/helper.o out/child.o out/places.o out/disk.o out/netlink.o out/program.o out/loop.o out/test-phonekey.o -o out/phonekey-test -lcrypto -pthread
$cc out/rezume.o out/test-rezume.o out/mediapos.o out/places.o out/ada.o out/disk.o out/loop.o -o out/rezume-test -lcrypto -pthread
$cc out/rzlive.o out/test-rzlive.o out/shareserver.o out/http.o out/web.o out/loop.o out/disk.o out/places.o out/weburl.o out/ada.o -o out/rzlive-test -lssl -lcrypto -pthread
$cc out/rzsolo.o out/test-rzsolo.o -o out/rzsolo-test -lcrypto
$cc out/mediapos.o out/test-mediapos.o out/ada.o -o out/mediapos-test -lcrypto
$cc out/rzpick.o out/test-rzpick.o -o out/rzpick-test -lcrypto
$cc out/sysapps.o out/test-sysapps.o -o out/sysapps-test -lcrypto
$cc out/pty.o out/phoneterm.o out/appkeep.o out/disk.o out/places.o out/loop.o out/test-phoneterm.o -o out/phoneterm-test -lcrypto -pthread
$cc out/fileshelf.o out/places.o out/disk.o out/loop.o out/test-fileshelf.o -o out/fileshelf-test -lcrypto -pthread
$cc out/filemenu.o out/places.o out/disk.o out/loop.o out/test-filemenu.o -o out/filemenu-test -lcrypto -pthread
${CC:-cc} -O1 -w -Iquickjs -D_GNU_SOURCE -c quickjs/libunicode.c -o out/libunicode.o
$cc out/qrshare.o out/zipstream.o out/nfc.o out/libunicode.o out/places.o out/disk.o out/http.o out/web.o out/loop.o out/test-qrshare.o -o out/qrshare-test -lssl -lcrypto -pthread
$cc out/flick.o out/places.o out/disk.o out/loop.o out/test-flick.o -o out/flick-test -lcrypto -pthread
$cc out/meshmgr.o out/cliprules.o out/test-meshmgr.o -o out/meshmgr-test -lcrypto
$cc out/alerts.o out/phonestate.o out/test-alerts.o -o out/alerts-test -lcrypto
$cc out/unlockkeys.o out/unlockhost.o out/unlockclient.o out/proximitylock.o out/locksync.o out/netlink.o out/program.o out/places.o out/disk.o out/helper.o out/child.o out/loop.o out/test-unlocks.o -o out/unlocks-test -lcrypto -pthread
$cc out/svclink.o out/fullkvmhelper.o out/helper.o out/child.o out/unlockservice.o out/unlockkeys.o out/stream.o out/places.o out/disk.o out/loop.o out/test-svc.o -o out/svc-test -lcrypto -pthread
$cc out/fullkvmd.o out/kvmservice.o out/unlockservice.o out/unlockkeys.o out/stream.o out/program.o out/places.o out/disk.o out/loop.o -o out/fullkvmd-test -lcrypto -pthread
$cc out/fullkvm.o out/unlockhost.o out/unlockkeys.o out/appwindows.o out/updates.o out/kdemoves.o out/kdemoves_linux.o out/netlink.o out/presets.o out/program.o out/places.o out/disk.o out/loop.o out/test-fullkvm.o -o out/fullkvm-test -lcrypto -pthread
$cc out/applockprompt.o out/words.o out/helper.o out/child.o out/places.o out/disk.o out/loop.o out/test-applockprompt.o -o out/applockprompt-test -lcrypto -pthread
$cc $(for f in machine appmac appseveral kvminput desktopinput meshstore meshpairing meshserver pairing hub links link upgrade lantype discovery clip cliprules web http turn quiet svclink unlockhost unlockkeys places program disk loop identity safe keyring settings pairsync debugdesk filesmesh files transfers partials stream fx2 fx2engine helper child input lane layout layoutsync kvm meshkvm kvmmap kvmparts keys portals presets history applog meshdebug watchdog; do echo out/$f.o; done) ../tdfast/target/release/libtdfast.a -o out/machine-test -lssl -lcrypto -ldl -lpthread -lm
$cc out/phonepicture.o out/program.o out/loop.o out/test-phonepicture.o -o out/phonepicture-test -pthread
[ -n "$WS_MODULE" ] || [ -d out/node_modules/ws ] || npm install --silent --no-save --prefix out ws@8 >/dev/null

seed=${1:-$(date +%s)}; n=$((seed % 1000000)); bad=
part() { # runs what it's given, 12 at once (80 of them took more than 16 GB), and waits for all
  printf '%s\0' "$@" | xargs -0 -n 1 -P 12 sh -c 'sh -c "$1" || case "$1" in
    # These wait on real clocks and sockets: with the same seed a difference comes again, a busy computer does not.
    *test/link.js*|*test/links.js*|*test/airplay.js*|*test/discovery.js*|*test/receive.js*) echo "== again: $1"; sh -c "$1";;
    *) exit 1;; esac' part || bad=1
}
case "${2:-1}" in 1) part "node test/peerapps.js out/peerapps-test 200 $n" "node test/screenlookmac.js out/screenlook-test 300 $n";; esac
case "${2:-1}" in 1) part "node test/macapps.js out/macapps-test 200 $n";; esac
case "${2:-1}" in 1) part "node test/plays.js out/plays-test 700 $n" "node test/rezume.js out/rezume-test 60 $n" "node test/rzlive.js out/rzlive-test 300 $n";; esac
case "${2:-1}" in 1) part "node test/rzsolo.js out/rzsolo-test 200 $n";; esac
case "${2:-1}" in 1) part "node test/mediapos.js out/mediapos-test 200 $n";; esac
case "${2:-1}" in 1) part "node test/rzpick.js out/rzpick-test 200 $n";; esac
case "${2:-1}" in 1) part "node test/sysapps.js out/sysapps-test 500 $n";; esac
case "${2:-1}" in 1) part "out/phoneterm-test";; esac
case "${2:-1}" in 1) part "node test/flick.js out/flick-test 1500 $n"; part "node test/fileshelf.js out/fileshelf-test 300 $n"; part "node test/filemenu.js out/filemenu-test $n" "node test/qrshare.js out/qrshare-test $n";; esac
case "${2:-1}" in 1) part "node test/meshmgr.js out/meshmgr-test 200 $n";; esac
# First what only thinks; then, not beside it, what looks at how long things take. A second argument runs one of the four.
case "${2:-1}" in 1) part "node test/alerts.js out/alerts-test 150 $n" "node test/phonepicture.js out/phonepicture-test 100 $n" "node test/desktopinput.js out/desktopinput-test $n" "node test/unlocks.js out/unlocks-test $n" "node test/svc.js out/svc-test $n" "node test/fullkvm.js out/fullkvm-test $n" "bash test/fullkvm-install.sh out/fullkvmd-test" "node test/iossign.js out/iossign-test 60 $n" "node test/airplayhost.js out/airplayhost-test 100 $n" "node test/airplay.js out/airplay-test 40 $n" "node test/json.js out/json-test" "node test/updates.js out/updates-test $n" test/updates-real.sh "node test/sender.js out/sender-test $n" "node test/sound.js out/sound-test $n" "node test/soundmesh.js out/soundmesh-test $n" "node test/soundlocal.js out/soundlocal-test $n" "node test/deckmodel.js out/deckmodel-test $n" "node test/deck.js out/deck-test $n 100" "node test/decksys.js out/decksys-test $n" "node test/deckagents.js out/deckagents-test $n" "node test/desktopapps.js out/desktopapps-test $n" "node test/spaces.js out/spaces-test $n" "node test/appwindows.js out/appwindows-test $n" "node test/kde.js out/kde-test $n" "node test/vdd.js out/vdd-test $n" "node test/front.js out/front-test $n" "node test/tray.js out/tray-test $n" "node test/pads.js out/pads-test $n" "node test/systembits.js out/systembits-test $n" "node test/safe.js out/safe-test" "node test/pairsync.js out/pairsync-test 900 $n" "node test/meshedges.js out/meshedges-test $n" "node test/clip.js out/clip-test 200 $n" "node test/clip.js out/clip-test 200 $((n + 200))" "node test/clipone.js out/clipone-test 250 $n" "out/removed-test" "node test/history.js out/history-test 30 $n" "node test/history.js out/history-test 30 $((n + 1))" "node test/chats.js out/chats-test 40 $n" "node test/chats.js out/chats-test 40 $((n + 1))" "node test/searchindex.js out/searchindex-test" "node test/debug.js out/debug-test 40 $n" "node test/debuglocal.js out/debuglocal-test 400 $n" "node test/debugdesk.js out/debugdesk-test 20 $n" "out/devctl-test real" "node test/devctl.js out/devctl-test 60 $n" "node test/fclip.js out/fclip-test 250 $n" \
  "node test/layout.js out/layout-test $n" "node test/keys.js out/keys-test $n" "node test/presets.js out/presets-test $n" "node test/phonekvm.js out/phonekvm-test 600 $n" "node test/phonebackup.js out/phonebackup-test 120 $n" "node test/phoneout.js out/phoneout-test 120 $n" "node test/tether.js out/tether-test 80 $n" "node test/phonenet.js out/phonenet-test 100 $n" "node test/foldershare.js out/foldershare-test 100 $n" "node test/phonesave.js out/phonesave-test 60 $n" "node test/phonemount.js out/phonemount-test 100 $n" "node test/cameras.js out/cameras-test 300 $n" "node test/wired.js out/wired-test 200 $n" "node test/iosmesh.js out/iosmesh-test 100 $n" "node test/phonebridge.js out/phonebridge-test 180 $n" "node test/phoneapps.js out/phoneapps-test 150 $n" "node test/phoneview.js out/phoneview-test 90 $n" "node test/phonehub.js out/phonehub-test 150 $n" "node test/ancs.js out/ancs-test 100 $n" "node test/notifs.js out/notifs-test 63 $n" "node test/callaudio.js out/callaudio-test 160 $n" "node test/settings.js out/settings-test 600 $n" "out/appmac-test" "out/appmacpage-test" "node test/appmacplan.js out/appmacpage-test" "node test/settings-mac.js out/settings-test 600 $n" "node test/appmacset.js out/appmacset-test 40 $n" "node test/kvm.js out/kvm-test $n" "node test/kvm1.js out/kvm-test $n" "node test/layoutsync.js out/layoutsync-test $n" \
  "node test/pairing.js out/pairing-test 450 $seed" "node test/pairing.js out/pairing-test 450 $((seed + 450))" \
  "node test/pairing.js out/meshpair-test 300 $seed mesh" "node test/pairing.js out/meshpair-test 300 $((seed + 300)) mesh";; esac
case "${2:-2}" in 2) out/kvminput-test || bad=1; TWINDESK_LANE_LOSS=0.1 out/kvminput-test || bad=1 # one packet in ten lost
  part "node test/obs.js out/obs-test $n" "node test/obs.js out/obs-test $((n + 1))" out/deckhere-test
  part "node test/webhub.js out/webhub-test 120 $n" "node test/webhub.js out/webhub-test 120 $((n + 1))"
  part "node test/machine.js out/machine-test" "node test/fullkvmd.js out/fullkvmd-test" "node test/applockprompt.js out/applockprompt-test" # whole programs
  part "node test/webhost.js out/webhost-test"
  part "node test/link.js out/guest-test $n" "node test/discovery.js out/finder-test $n" # by a real clock, with many at once: not beside the others
  out/fastlink-test || bad=1
  part "node test/loopback.js out/loopback-test $n" "sh test/lane.sh $seed" "node test/links.js out/keeper-test $n" "node test/hub.js out/hub-test - $n" "node test/hub.js out/hub-test - ${n:-7} mac" "node test/maclink.js out/solo-test $n" "node test/ble.js out/ble-test 300 $n" "node test/netlink.js out/netlink-test 5000 $n" "node test/pcscreen.js out/pcscreen-test $n";; esac
case "${2:-3}" in 3) part out/watchdog-test "node test/turn.js out/turn-test 200 $n" "node test/wifi.js out/wifi-test 60 $n" "node test/wifiwin.js out/wifiwin-test 600 $n" "node test/adb.js out/adb-test $n" "node test/scrcpy.js out/scrcpy-test 80 $n" "node test/scrcpyown.js out/scrcpy-test" "node test/oneport.js out/host-test" "node test/oneport.js out/meshhost-test '' mesh" "node test/server.js out/host-test" "node test/meshserver.js out/meshhost-test '' $n";; esac
case "${2:-4}" in 4) test/files.sh "$seed" || bad=1;; esac
exit ${bad:-0}
