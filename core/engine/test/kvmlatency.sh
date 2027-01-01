#!/bin/sh
# The pointer's delay with TwinDesk and, where it's installed, Barrier (Synergy's open source), from a mouse on one X display to
# the pointer on another, both on this computer: what the programs add, without a network. kvmlatency.c is the measure.
# Needs Xvfb and linux-helper/build.sh.  kvmlatency.sh [floor | several | one | instant | barrier ...]   BUSY=n: with n programs that never rest
set -e
cd "$(dirname "$0")/.."
bin=../../linux-helper/bin; tmp=$(mktemp -d); ids=
trap 'kill $ids 2>/dev/null || true; rm -rf "$tmp"' EXIT
mkdir -p out/fast
cargo build --quiet --release --manifest-path ../tdfast/Cargo.toml
# As it ships: made fast, without the memory checkers.
printf '%s\n' kvm kvmmap kvmparts meshkvm lane loop layout layoutsync cliprules keys presets portals input kvminput helper child desktopinput program test/kvminput |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} sh -c 'o=out/fast/$(echo {} | tr / -).o; [ "$o" -nt {}.cpp ] && [ -z "$(find . -maxdepth 1 -name "*.h" -newer "$o")" ] || ${CXX:-c++} -std=c++17 -O2 -c {}.cpp -o "$o"'
${CXX:-c++} out/fast/*.o ../tdfast/target/release/libtdfast.a -o out/kvminput-fast -lssl -lcrypto -lpthread -lm
${CC:-cc} -O2 -Wall -Wextra -o "$tmp/measure" test/kvmlatency.c -lX11 -lXi -lXtst -lpthread
n=${DISPLAYS:-81}
# The displays and the measure come before everything: what's late is the program, also on a busy computer.
first=; chrt -r 50 true 2>/dev/null && first="chrt -r 50"
for d in $n $((n + 1)); do
  $first Xvfb :$d -screen 0 1920x1080x24 -nolisten tcp >/dev/null 2>&1 & ids="$ids $!"
done
sleep 1.5
kill -0 ${ids##* } || { echo "display :$n is taken"; exit 1; }
i=0; while [ $i -lt "${BUSY:-0}" ]; do sh -c 'while :; do :; done' & ids="$ids $!"; i=$((i + 1)); done
A=:$n B=:$((n + 1))
for w in ${*:-floor several barrier}; do
  case $w in
    floor) $first "$tmp/measure" $A $A "X alone" ;;
    several) out/kvminput-fast real $bin/macshare-linuxhelper-multi - $A $B "$first $tmp/measure $A $B TwinDesk" | grep -v '^ok' ;;
    instant) RESISTANCE=0 out/kvminput-fast real $bin/macshare-linuxhelper-multi - $A $B "$first $tmp/measure $A $B 'TwinDesk, no push'" | grep -v '^ok' ;;
    one) out/kvminput-fast real $bin/macshare-linuxhelper - $A $B "$first $tmp/measure $A $B 'TwinDesk, one device'" | grep -v '^ok' ;;
    barrier)
      command -v barriers >/dev/null || { echo "Barrier isn't installed"; continue; }
      printf 'section: screens\n a:\n b:\nend\nsection: links\n a:\n  right = b\n b:\n  left = a\nend\n' >"$tmp/barrier.conf"
      XDG_DATA_HOME=$tmp barriers -f --no-tray --disable-crypto --display $A -n a -c "$tmp/barrier.conf" -a 127.0.0.1:$((24800 + n)) >"$tmp/s" 2>&1 & s=$!
      sleep 0.5
      XDG_DATA_HOME=$tmp barrierc -f --no-tray --disable-crypto --display $B -n b 127.0.0.1:$((24800 + n)) >"$tmp/c" 2>&1 & c=$!
      ids="$ids $s $c"
      sleep 2
      $first "$tmp/measure" $A $B Barrier || tail -n 5 "$tmp/s" "$tmp/c"
      kill $s $c; wait $s $c 2>/dev/null || true ;;
  esac
done
