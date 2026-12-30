#!/bin/sh
# The engine's C++ pieces against the JavaScript they're rewrites of, with the memory checkers. Takes four minutes.
# A seed as the argument repeats those conversations.
set -e
cd "$(dirname "$0")/.."
mkdir -p out
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
# As many at a time as there are processors: all at once takes more memory than there is.
cargo build --quiet --release --manifest-path ../tdfast/Cargo.toml # the lane's lines, for kvm-test
printf '%s\n' phonedrive test/phonedrive phoneinput scrcpy test/scrcpy program adb test/adb settings test/settings meshkvm lane test/kvm presets test/presets loop web http turn ble helper child netlink wifi safe identity pcscreen screen test/pcscreen quiet server pairing link upgrade lantype maclink links meshstore meshpairing meshserver pairsync discovery clip cliprules test/clip test/keeper test/finder test/guest test/solo test/host test/pairing test/meshhost test/meshpair test/pairsync test/turn test/radio test/netwifi test/nmwifi test/safe test/json sender test/sender layout layoutsync keys portals test/layout test/layoutsync test/keys |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c '$0 -c {}.cpp -o "out/$(echo {} | tr / -).o"' "$cc"
$cc out/loop.o out/web.o out/http.o out/turn.o out/quiet.o out/server.o out/pairing.o out/test-host.o -o out/host-test -lssl -lcrypto
$cc out/loop.o out/pairing.o out/test-pairing.o -o out/pairing-test -lcrypto
$cc out/loop.o out/web.o out/turn.o out/quiet.o out/meshserver.o out/meshpairing.o out/meshstore.o out/pairing.o out/test-meshhost.o -o out/meshhost-test -lssl -lcrypto
$cc out/loop.o out/meshpairing.o out/meshstore.o out/pairing.o out/test-meshpair.o -o out/meshpair-test -lcrypto
$cc out/pairsync.o out/test-pairsync.o -o out/pairsync-test
$cc out/loop.o out/turn.o out/test-turn.o -o out/turn-test -lcrypto
$cc out/loop.o out/ble.o out/helper.o out/child.o out/test-radio.o -o out/ble-test -lcrypto
$cc out/loop.o out/netlink.o out/test-netwifi.o -o out/netlink-test -lcrypto
$cc out/loop.o out/wifi.o out/test-nmwifi.o -o out/wifi-test -pthread
$cc remoteinput.cpp test/remoteinput.cpp -o out/remoteinput-test
$cc out/safe.o out/identity.o out/test-safe.o -o out/safe-test -lcrypto
$cc out/test-json.o -o out/json-test
$cc out/loop.o out/web.o out/quiet.o out/link.o out/upgrade.o out/lantype.o out/discovery.o out/links.o out/meshstore.o out/test-keeper.o -o out/keeper-test -lssl -lcrypto
$cc out/clip.o out/cliprules.o out/test-clip.o -o out/clip-test -lcrypto
$cc out/loop.o out/discovery.o out/lantype.o out/test-finder.o -o out/finder-test
$cc out/loop.o out/web.o out/quiet.o out/link.o out/upgrade.o out/lantype.o out/discovery.o out/test-guest.o -o out/guest-test -lssl -lcrypto
$cc out/loop.o out/web.o out/quiet.o out/link.o out/upgrade.o out/lantype.o out/discovery.o out/maclink.o out/test-solo.o -o out/solo-test -lssl -lcrypto
$cc out/pcscreen.o out/screen.o out/test-pcscreen.o -o out/pcscreen-test
$cc out/sender.o out/test-sender.o -o out/sender-test
$cc out/layout.o out/test-layout.o -o out/layout-test
$cc out/layout.o out/layoutsync.o out/cliprules.o out/test-layoutsync.o -o out/layoutsync-test -lcrypto
$cc out/layout.o out/keys.o out/portals.o out/test-keys.o -o out/keys-test
$cc out/loop.o out/program.o out/adb.o out/test-adb.o -o out/adb-test -lcrypto -pthread
$cc out/phonedrive.o out/phoneinput.o out/test-phonedrive.o -o out/phonedrive-test
$cc out/loop.o out/web.o out/program.o out/adb.o out/phoneinput.o out/scrcpy.o out/test-scrcpy.o -o out/scrcpy-test -lssl -lcrypto -pthread
$cc out/presets.o out/test-presets.o -o out/presets-test
$cc out/settings.o out/discovery.o out/portals.o out/presets.o out/keys.o out/layout.o out/lantype.o out/loop.o out/test-settings.o -o out/settings-test -lssl -lcrypto
$cc out/meshkvm.o out/lane.o out/loop.o out/layout.o out/layoutsync.o out/cliprules.o out/keys.o out/presets.o out/portals.o out/test-kvm.o ../tdfast/target/release/libtdfast.a -o out/kvm-test -lssl -lcrypto -lpthread -lm
[ -n "$WS_MODULE" ] || [ -d out/node_modules/ws ] || npm install --silent --no-save --prefix out ws@8 >/dev/null

seed=${1:-$(date +%s)}; n=$((seed % 1000000)); bad=
part() { # runs what it's given at once, waits for all
  ids=
  for c in "$@"; do sh -c "$c" & ids="$ids $!"; done
  for id in $ids; do wait "$id" || bad=1; done
}
# First what only thinks; then, not beside it, what looks at how long things take. A second argument runs one of the four.
case "${2:-1}" in 1) part "node test/json.js out/json-test" "node test/sender.js out/sender-test $n" "node test/safe.js out/safe-test" "node test/pairsync.js out/pairsync-test 900 $n" "node test/clip.js out/clip-test 200 $n" "node test/clip.js out/clip-test 200 $((n + 200))" \
  "node test/layout.js out/layout-test $n" "node test/keys.js out/keys-test $n" "node test/presets.js out/presets-test $n" "node test/phonedrive.js out/phonedrive-test 600 $n" "node test/settings.js out/settings-test 600 $n" "node test/kvm.js out/kvm-test $n" "node test/layoutsync.js out/layoutsync-test $n" \
  "node test/pairing.js out/pairing-test 450 $seed" "node test/pairing.js out/pairing-test 450 $((seed + 450))" \
  "node test/pairing.js out/meshpair-test 300 $seed mesh" "node test/pairing.js out/meshpair-test 300 $((seed + 300)) mesh";; esac
case "${2:-2}" in 2) part "sh test/lane.sh $seed" "node test/link.js out/guest-test $n" "node test/links.js out/keeper-test $n" "node test/maclink.js out/solo-test $n" "node test/discovery.js out/finder-test $n" "node test/ble.js out/ble-test 300 $n" "node test/netlink.js out/netlink-test 5000 $n" "node test/pcscreen.js out/pcscreen-test $n";; esac
case "${2:-3}" in 3) part "node test/turn.js out/turn-test 200 $n" "node test/wifi.js out/wifi-test 60 $n" "node test/adb.js out/adb-test $n" "node test/scrcpy.js out/scrcpy-test 80 $n" "node test/oneport.js out/host-test" "node test/oneport.js out/meshhost-test '' mesh" "node test/server.js out/host-test" "node test/meshserver.js out/meshhost-test '' $n";; esac
case "${2:-4}" in 4) test/files.sh "$seed" || bad=1;; esac
exit ${bad:-0}
