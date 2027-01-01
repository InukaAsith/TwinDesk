#!/usr/bin/env bash
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Builds tdRTC and its tests with every check on, and runs them. ELECTRON=<path>: with a real Chromium too.
set -u
cd "$(dirname "$0")/.." && mkdir -p out
F="-std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
CXX=${CXX:-g++}
jobs_=(); for f in peer relay sdp rtp srtp stun ../engine/loop test/mirror test/line test/vectors test/rtp test/sdp test/relay ../engine/turn; do n=$(basename $f); [[ $f = test/* ]] && n=t_$n; $CXX $F -c $f.cpp -o out/$n.o & jobs_+=($!); done
for j in "${jobs_[@]}"; do wait $j || exit 1; done
O="out/peer.o out/relay.o out/sdp.o out/rtp.o out/srtp.o out/stun.o out/loop.o out/turn.o"
jobs_=(); for t in mirror line vectors rtp sdp relay; do $CXX $F out/t_$t.o $O -o out/$t-test -lssl -lcrypto & jobs_+=($!); done
for j in "${jobs_[@]}"; do wait $j || exit 1; done
# Again, twice at most, when the machine itself stood still meanwhile (3).
line() { for k in 1 2 3; do TRACE=1 timeout 60 out/line-test $1 >> out/$1.txt 2>&1; r=$?; [ $r = 3 ] || return $r; done; return 1; }
rm -f out/*.txt
bad=0; declare -A p
all() { for t in "${!p[@]}"; do if wait ${p[$t]}; then echo "ok   $t"; else echo "FAIL $t"; tail -40 out/$t.txt; bad=1; fi; done; p=(); }
timeout 60 out/vectors-test > out/vectors.txt 2>&1 & p[vectors]=$!
timeout 60 out/rtp-test > out/rtp.txt 2>&1 & p[rtp]=$!
timeout 60 out/sdp-test > out/sdp.txt 2>&1 & p[sdp]=$!
[ -n "${ELECTRON:-}" ] && { timeout 80 xvfb-run -a "$ELECTRON" --no-sandbox --disable-gpu test/chromium.js "$PWD/out/mirror-test" 8 > out/chromium.txt 2>&1 & p[chromium]=$!; }
[ -n "${ELECTRON:-}" ] && { timeout 80 xvfb-run -a "$ELECTRON" --no-sandbox --disable-gpu test/chromium.js "$PWD/out/mirror-test" 8 relay > out/chromium-relay.txt 2>&1 & p[chromium-relay]=$!; }
all
{ timeout 60 out/relay-test && timeout 60 node test/relay.js out/relay-test; } > out/relay.txt 2>&1 & p[relay]=$!; all
# These look at milliseconds: not beside the rest, and three at a time.
for t in clean loss drop; do line $t & p[$t]=$!; done; all
for t in wobble slow gone; do line $t & p[$t]=$!; done; all
exit $bad
