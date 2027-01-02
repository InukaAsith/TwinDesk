#!/bin/bash
# keyring.cpp against a real Electron, each on a session bus of its own: GNOME's keyring, and KDE 5's and 6's wallet
# (kwalletd.py stands in for it). $1: the built safe-test; ELECTRON: Electron's own program.
# Needs dbus-run-session, gnome-keyring, secret-tool, Python with gi, xvfb-run.
[ "$1" = in ] || t=$(realpath "$1")
cd "$(dirname "$0")"
if [ "$1" != in ]; then
  out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
  for d in GNOME KDE5 KDE6; do (timeout 90 dbus-run-session -- "$PWD/safe-linux.sh" in "$t" $d > "$out/$d" 2>&1; echo $? > "$out/$d.code") & done; wait
  bad=0; for d in GNOME KDE5 KDE6; do grep -E "^(safe-linux|FAIL)|rror:" -A8 "$out/$d" | grep -vE "daemon|rompt"; [ "$(cat "$out/$d.code")" = 0 ] || { echo "FAIL safe-linux: $d"; bad=1; }; done; exit $bad
fi
set -e
t=$2 d=$3; HOME=$(mktemp -d) XDG_RUNTIME_DIR=$HOME/run; export HOME XDG_RUNTIME_DIR; mkdir -m 700 "$HOME/run"; mkdir "$HOME/a" "$HOME/b"
trap 'kill $(jobs -p) 2>/dev/null || true; rm -rf "$HOME"' EXIT
py=$(for p in /usr/bin/python3 /usr/bin/python3.*[0-9] python3; do "$p" -c "from gi.repository import Gio" 2>/dev/null && echo "$p" && break; done)
unset KDE_SESSION_VERSION KDE_FULL_SESSION; export XDG_CURRENT_DESKTOP=$d
fail() { echo "FAIL safe-linux, $d: $*"; exit 1; }
wallet() { # its file, or no
  [ -z "$w" ] || { kill "$w"; wait "$w" 2>/dev/null || true; }
  "$py" kwalletd.py "$KDE_SESSION_VERSION" "$@" > "$HOME/calls" 2>&1 & w=$!
  for _ in $(seq 50); do gdbus introspect --session --dest "org.kde.kwalletd$KDE_SESSION_VERSION" --object-path / >/dev/null 2>&1 && return; sleep 0.1; done; fail "no wallet: $(cat "$HOME/calls")"
}
ask() { "$t" system TwinDesk "$HOME/a"; }
electron() { xvfb-run -a "$ELECTRON" --no-sandbox "$PWD/safe-real.js" "$t" "$1" "$2" 2>&1 | grep -E "^(FAIL|safe-real|Electron)|rror" > "$HOME/said" || true; grep -q "^safe-real: .*the same" "$HOME/said" || fail "$(cat "$HOME/said")"; }
nothing='[null]
[false]'
# No session bus at all, then a keyring that stays locked, as nobody's there to open it: nothing sealed, and it says so.
[ "$(printf '%s\n' '{"op":"seal","v":"eA=="}' '{"op":"available"}' | DBUS_SESSION_BUS_ADDRESS=unix:path=$HOME/none ask)" = "$nothing" ] || fail "sealed without a bus"
[ "$(printf '%s\n' '{"op":"seal","v":"eA=="}' '{"op":"available"}' | ask)" = "$nothing" ] || fail "sealed with a locked keyring"

# The locked one is ended first: --replace only asks it to go, and one that's still starting doesn't hear that and keeps the name.
up=
for _ in $(seq 8); do
  old=$(gdbus call --session --dest org.freedesktop.DBus --object-path / --method org.freedesktop.DBus.GetConnectionUnixProcessID org.freedesktop.secrets 2>/dev/null | tr -dc '0-9 ' | awk '{print $NF}') || true
  [ -z "$old" ] || kill "$old" 2>/dev/null || true
  printf x | gnome-keyring-daemon --replace --unlock --components=secrets >"$HOME/keyring" 2>&1 || true
  for _ in $(seq 10); do echo up | timeout 2 secret-tool store --label=up test up 2>>"$HOME/keyring" && [ "$(timeout 2 secret-tool lookup test up)" = up ] && up=1 && break 2; sleep 0.1; done
done
[ -n "$up" ] || fail "the test's own keyring didn't open: $(tail -5 "$HOME/keyring")"
secret-tool clear test up || true
if [ $d != GNOME ]; then
  export XDG_CURRENT_DESKTOP=ubuntu:KDE KDE_SESSION_VERSION=${d#KDE}
  wallet "$HOME/w" no
  [ "$(printf '%s\n' '{"op":"seal","v":"eA=="}' '{"op":"available"}' | ask)" = "$nothing" ] || fail "sealed though the person said no"
  ! grep -qE "writePassword|createFolder" "$HOME/calls" || fail "wrote though the person said no"
  wallet "$HOME/w1"
fi
electron "$HOME/a" 1 # Electron first, then the engine
if [ $d = GNOME ]; then secret-tool clear application TwinDesk; else wallet "$HOME/w2"; fi
# Only asked to open: nothing is made.
[ "$(echo '{"op":"open","v":"djExeA=="}' | ask)" = '[null]' ] || fail "opened what's broken"
if [ $d = GNOME ]; then ! secret-tool lookup application TwinDesk || fail "made one only to open"; else [ "$(cat "$HOME/w2")" = '{}' ] || fail "made one only to open"; fi
sealed=$(echo '{"op":"seal","v":"eA=="}' | ask | sed 's/^\["\(.*\)"\]$/\1/')
echo "[[\"x\",\"$sealed\"]]" > "$HOME/b/sealed.json"
electron "$HOME/b" 2 # the engine first, then Electron
[ $d = GNOME ] || ! secret-tool lookup application TwinDesk || fail "one in the Secret Service beside the wallet's"

if [ $d != GNOME ]; then # what a preview's window kept in the Secret Service still opens, and the wallet's stays first
  mine=$(XDG_CURRENT_DESKTOP=GNOME; echo '{"op":"seal","v":"b2xk"}' | ask | sed 's/^\["\(.*\)"\]$/\1/')
  said=$(printf '%s\n' "{\"op\":\"open\",\"v\":\"$mine\"}" '{"op":"seal","v":"eA=="}' | ask)
  [ "$said" = "[\"b2xk\"]
[\"$sealed\"]" ] || fail "the preview's: $mine, sealed $sealed, said $said, the keyring $(tail -5 "$HOME/keyring"), the wallet $(cat "$HOME/calls")"
fi
# The session's bus goes away: the engine stays. Of its own, with a keyring of its own.
exec 3< <(dbus-daemon --session --nofork --print-address=1 2>/dev/null & echo "pid $!"; wait $!)
read -r _ bus <&3; read -r at <&3
( export DBUS_SESSION_BUS_ADDRESS=$at XDG_CURRENT_DESKTOP=GNOME; { echo '{"op":"available"}'; sleep 2; kill "$bus"; sleep 1; echo '{"op":"open","v":""}'; } | "$t" system TwinDesk "$HOME/a" > "$HOME/end" ) || fail "ended with the bus: $?"
[ "$(tail -1 "$HOME/end")" = '[null]' ] && [ "$(wc -l < "$HOME/end")" -eq 2 ] || fail "ended with the bus: $(cat "$HOME/end")"
echo "safe-linux: $d, with $(sed -n 's/.*\(Electron [0-9.]*\).*/\1/p' "$HOME/said" | tail -1): the same"
