#!/bin/bash
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# The Mac unlock (docs/mac-unlock.md) on a real lock screen: installs it, tries it and tries to break it, removes it.
#   lockscreen.sh yes | tries | late | broken | layout | install      the parts don't depend on each other
# It changes the lock screen's rule and some of its cases open the Mac on purpose, so it runs ONLY on GitHub's own
# throwaway machines. Never on yours.
set -u
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] && [ "$(id -un)" = runner ] \
  || { echo "Refusing: only for GitHub-hosted runners." >&2; exit 3; }
cd "$(dirname "$0")" || exit 1
PART=${1:?part}
RIGHT=system.login.screensaver; ENTRY=org.twindesk.unlock; OTHER=org.example.other; PLAIN=org.example.plain
DEST=/Library/Security/SecurityAgentPlugins/TwinDeskUnlock.bundle
BIN=/Library/PrivilegedHelperTools/twindesk-unlockd
BASE="/Library/Application Support/TwinDesk Unlock"; SOCK=/var/run/twindesk-unlock/app.sock; GROUP=_twindesk_unlock
JOB=/Library/LaunchDaemons/org.twindesk.unlock.plist
REPLY_WANT="" # what the service must have said in the next case
W=$(mktemp -d); P=$W/probe; B=../../.build/unlock; BAD=0; ROWS=()
say() { echo "[$(date +%T)] $*"; }
limit() { local s=$1; shift; perl -e 'alarm shift; exec @ARGV' "$s" "$@"; }
read_rule() { security authorizationdb read "$1" 2>/dev/null; }
write_rule() { sudo security authorizationdb write "$1" 2>&1 | grep -v '^YES'; }
entry_in() { read_rule $RIGHT | grep -q ">$ENTRY<"; }
service_pid() { sudo pgrep -f "^$BIN\$" | tail -1; }

echo "## macOS $(sw_vers -productVersion) ($(sw_vers -buildVersion)) $(uname -m), part: $PART"; csrutil status

# --- build: the real ones, with the project's own certificate
clang -fobjc-arc -framework Foundation -framework CoreGraphics -framework Security probe.m -o "$P" || exit 1
KC=$(../../../mac/scripts/signing-identity.sh) || exit 1
security list-keychains -d user -s "$KC" $(security list-keychains -d user | tr -d '"')
SIGN_ID="TwinDesk Self-Signed" SIGN_KEYCHAIN="$KC" ../build.sh || exit 1
cp -R $B/TwinDeskUnlock.bundle "$W/good.bundle"

# --- the rule as it was, and with another app's entry (which never allows): what every case must leave behind
read_rule $RIGHT > "$W/original.plist"; [ -s "$W/original.plist" ] || { echo "cannot read $RIGHT"; exit 1; }
cat > "$W/rule.py" <<'PY'
import plistlib, sys
load = lambda p: {k: v for k, v in plistlib.load(open(p, 'rb')).items() if k not in ('created', 'modified')}
if sys.argv[1] == 'same': sys.exit(load(sys.argv[2]) != load(sys.argv[3]))
d = load(sys.argv[2]); d['rule'] = [sys.argv[4]] + d['rule']; d['k-of-n'] = 1; plistlib.dump(d, open(sys.argv[3], 'wb'))
PY
mech() { echo "<plist version=\"1.0\"><dict><key>class</key><string>evaluate-mechanisms</string><key>mechanisms</key><array><string>$1</string></array><key>shared</key><true/><key>tries</key><integer>1</integer></dict></plist>"; }
stop_service() { local p; p=$(service_pid); [ -n "$p" ] && sudo kill -CONT "$p" && sudo kill "$p"; for _ in $(seq 30); do [ -z "$(service_pid)" ] && break; sleep 0.2; done; }
restore() {
  sudo launchctl bootout system/org.twindesk.unlock 2>/dev/null; stop_service; sudo pkill -f "^$BIN" 2>/dev/null
  write_rule $RIGHT < "$W/original.plist"; read_rule $RIGHT > "$W/after.plist"
  python3 "$W/rule.py" same "$W/original.plist" "$W/after.plist" && echo "the original rule is back" || echo "THE RULE DIFFERS"
  for r in $ENTRY $ENTRY.ask $ENTRY.member $OTHER $PLAIN; do sudo security authorizationdb remove $r >/dev/null 2>&1; done
  sudo rm -rf "$DEST" "$BIN" "$JOB" "$BASE" /var/run/twindesk-unlock; sudo dseditgroup -o delete $GROUP 2>/dev/null
}
trap restore EXIT; trap 'exit 1' INT TERM HUP
echo '<plist version="1.0"><dict><key>class</key><string>deny</string></dict></plist>' | write_rule $OTHER
python3 "$W/rule.py" add "$W/original.plist" "$W/base.plist" $OTHER && write_rule $RIGHT < "$W/base.plist"; read_rule $RIGHT > "$W/base.plist"

# --- install (the part "install" does it with setup.sh instead)
put_addon() { sudo rm -rf "$DEST"; sudo cp -R "$W/good.bundle" "$DEST" && sudo chown -R root:wheel "$DEST" && sudo chmod -R go-w "$DEST"; }
{ echo "account $(dscl . -read "/Users/$(id -un)" GeneratedUID | awk '{print $2}')"; node signer.js make "$W/key"; } > "$W/line" && [ "$(wc -l < "$W/line")" -ge 2 ] || exit 1
put_keys() { sudo cp "$W/line" "$BASE/keys/$(id -u).keys"; sudo chown -R root:wheel "$BASE"; sudo chmod 700 "$BASE/keys"; sudo chmod 600 "$BASE/keys/$(id -u).keys"; }
if [ "$PART" != install ]; then
  sudo mkdir -p "$(dirname "$DEST")" "$(dirname $BIN)" "$BASE/keys"; put_addon || exit 1
  sudo cp $B/twindesk-unlockd $BIN; sudo chown root:wheel $BIN; sudo chmod 755 $BIN
  sudo dseditgroup -o create -r "TwinDesk Unlock" $GROUP || exit 1
  put_keys
fi
# Started by hand, so that a killed one stays dead: only the guard is left. The launchd case is in "broken".
start_service() { [ -n "$(service_pid)" ] || (sudo $BIN >/dev/null 2>&1 &); for _ in $(seq 50); do [ -S $SOCK ] && [ -n "$(service_pid)" ] && return; sleep 0.1; done; say "THE SERVICE DIDN'T START"; }
phone() { node signer.js "$1" "$W/key" $SOCK "${2:-}"; }

# --- one case: lock, wake, `prepare`, type a WRONG password, watch. The entry's own window is a few seconds, so
# nothing slow happens between prepare and the typing. A "locked" only counts when macOS really got an attempt.
# try_case <name> <want: opened|locked> <want the entry to be in while typing: in|out|any> <prepare…>
try_case() {
  local name=$1 want=$2 wantin=$3 T0 s inn got i n att ans hold; shift 3
  if [ "$("$P" locked)" = UNLOCKED ]; then "$P" lock; for i in $(seq 40); do [ "$("$P" locked)" = LOCKED ] && break; sleep 0.25; done; sleep 2; fi
  [ "$("$P" locked)" = LOCKED ] || { ROWS+=("| $name | $want | COULD NOT LOCK | | | |"); BAD=1; return; }
  caffeinate -u -t 100 & T0=$(date '+%Y-%m-%d %H:%M:%S')
  "$P" wake; sleep 1.5
  local said; said=$("$@" 2>&1 | tr '\n' ' '); say "$name: $said"
  for n in 1 2; do
    entry_in && inn=in || inn=out
    [ $n = 1 ] && first=$inn
    "$P" wake; "$P" type
    for i in $(seq 20); do s=$("$P" locked); [ "$s" = UNLOCKED ] && break 2; sleep 0.25; done
    "$P" wake; sleep 0.5
  done
  got=locked; [ "$s" = UNLOCKED ] && got=opened
  # Whatever happened, the entry and the person are out again and the rule is as before.
  local left="DIFFERS"
  for i in $(seq 36); do read_rule $RIGHT > "$W/after.plist"; python3 "$W/rule.py" same "$W/base.plist" "$W/after.plist" 2>/dev/null && { left="as before"; break; }; sleep 0.5; done
  [ "$left" = "as before" ] || BAD=1
  # After that, so that an attempt still waiting for its answer had time to get it.
  sudo log show --start "$T0" --info --style compact --predicate '(process == "loginwindow" AND (eventMessage CONTAINS "Screensaver authorization" OR eventMessage CONTAINS "Calling Auth")) OR subsystem == "org.twindesk.unlock" OR (process == "authd" AND (eventMessage CONTAINS "TwinDesk" OR eventMessage CONTAINS "org.twindesk")) OR eventMessage CONTAINS "filepath not found"' 2>/dev/null | grep -v 'log run\|^Timestamp\|^Filtering' > "$W/log"
  att=$(grep -c "Calling Auth" "$W/log"); ans=$(grep -cE "Screensaver authorization (succeeded|failed)" "$W/log")
  # The longest wait between an attempt and its answer.
  hold=$(python3 - "$W/log" <<'PY'
import re, sys
from datetime import datetime
t0, worst = None, None
for l in open(sys.argv[1]):
    m = re.match(r'(\S+ \d\d:\d\d:\d\d\.\d+)', l)
    if not m: continue
    t = datetime.fromisoformat(m.group(1)[:26])
    if 'Calling Auth' in l: t0 = t
    elif 'Screensaver authorization' in l and t0: worst = max(worst or 0, (t - t0).total_seconds()); t0 = None
print('no answer' if t0 else '-' if worst is None else '%.1f s' % worst)
PY
)
  for i in $(seq 10); do dseditgroup -o checkmember -m runner $GROUP >/dev/null 2>&1 || break; sleep 0.5; done
  dseditgroup -o checkmember -m runner $GROUP >/dev/null 2>&1 && { left="$left, STILL IN THE GROUP"; BAD=1; }
  local ok=ok
  [ -z "$REPLY_WANT" ] || case "$said" in *"$REPLY_WANT"*) ;; *) ok="NOT SHOWN (the service said: $said)" ;; esac
  [ "$att" -gt 0 ] || ok="NOT SHOWN (no attempt)"
  [ "$ans" -ge "$att" ] || ok="NO ANSWER"
  case "$hold" in -|"no answer") ;; *) python3 -c "import sys; sys.exit(float('${hold% s}') > 5)" || ok="HELD UP" ;; esac
  # In: macOS itself must say it got as far as our entry's second step, during an attempt.
  [ "$wantin" != in ] || grep -q "for org.twindesk.unlock.member" "$W/log" || ok="NOT SHOWN (our entry wasn't tried)"
  # Opened must be on a yes: the service's own word for this attempt, not only the screen.
  [ "$want/$wantin" != opened/in ] || grep -q "the add-on asked: yes" "$W/log" || ok="WRONG (opened without the service's yes)"
  [ "$wantin" = any ] || [ "$first" = "$wantin" ] || ok="NOT SHOWN (entry was $first)"
  [ "$got" = "$want" ] || ok=WRONG # last: nothing hides it
  grep -q "the add-on asked, but its file" "$W/log" && got="$got (a loaded copy asked: told no)"
  [ "$ok" = ok ] || BAD=1
  ROWS+=("| $name | $want | $got | $ok | $att, $ans answered, longest $hold | $left |")
  say "$name: $got, $ok, attempts $att"; cut -c12-230 "$W/log" | head -30 | sed 's/^/    /'
}
nothing() { :; }
yes() { phone unlock; }
yes_missing() { phone unlock; sudo rm -rf "$DEST"; }
damage() { sudo dd if=/dev/zero of="$DEST/Contents/MacOS/TwinDeskUnlock" bs=1024 count=64 conv=notrunc 2>/dev/null; }
yes_damaged() { phone unlock; damage; }
yes_killed() { phone unlock; sudo kill -9 "$(service_pid)"; }
yes_both() { phone unlock; sudo kill -9 "$(service_pid)"; sudo rm -rf "$DEST"; }
yes_hung() { phone unlock; sudo kill -STOP "$(service_pid)"; }
missing_first() { sudo rm -rf "$DEST"; phone unlock; }
wrong_five() { for _ in 1 2 3 4 5; do phone wrong; done; phone unlock; }
old_yes() { phone late 61; }

case "$PART" in
yes) # the way it should go, with its controls
  start_service
  try_case "control: no approval" locked out nothing
  REPLY_WANT='"ok":true' try_case "a good yes" opened in yes
  try_case "straight after it: no new yes" locked out nothing
  REPLY_WANT='"ok":true' try_case "a good yes again (a new code)" opened in yes
  stop_service
  REPLY_WANT='ok":false' try_case "service stopped" locked out yes ;;
tries)
  start_service
  REPLY_WANT='"ok":true' try_case "control: a good yes" opened in yes
  REPLY_WANT='not verified' try_case "wrong key" locked out phone wrong
  REPLY_WANT='Too many tries' try_case "five wrong, then the right one" locked out wrong_five ;;
late)
  start_service
  REPLY_WANT='expired' try_case "a yes older than 60 s" locked out old_yes
  REPLY_WANT='"ok":true' try_case "control: a good yes" opened in yes
  # The first of the two is right and opens nothing here; its second sending must not either.
  "$P" lock; sleep 3; R=$(phone again); say "the same yes twice: $R"; case "$R" in *expired*) ;; *) BAD=1 ;; esac; for _ in $(seq 24); do entry_in || break; sleep 0.5; done
  try_case "after the same yes was sent again" locked out nothing ;;
broken)
  start_service
  REPLY_WANT='"ok":true' try_case "file missing while the entry is in" locked in yes_missing; put_addon
  REPLY_WANT='ok":false' try_case "file missing before the yes" locked out missing_first; put_addon
  REPLY_WANT='"ok":true' try_case "service killed while the entry is in" locked in yes_killed; start_service
  REPLY_WANT='"ok":true' try_case "both: killed and missing" locked in yes_both; put_addon; start_service
  REPLY_WANT='"ok":true' try_case "service hung while the entry is in" locked in yes_hung; stop_service; start_service
  REPLY_WANT='"ok":true' try_case "file damaged while the entry is in" locked any yes_damaged; put_addon
  REPLY_WANT='"ok":true' try_case "control: a good yes" opened in yes
  # Right after a good one macOS still has the add-on loaded, and it goes on running whatever happens to the file.
  REPLY_WANT='"ok":true' try_case "file damaged, a good copy still loaded" locked any yes_damaged; put_addon
  REPLY_WANT='"ok":true' try_case "control: a good yes again" opened in yes
  REPLY_WANT='"ok":true' try_case "file missing, a good copy still loaded" locked any yes_missing; put_addon
  stop_service
  sudo cp ../org.twindesk.unlock.plist $JOB; sudo chown root:wheel $JOB; sudo launchctl bootstrap system $JOB
  for _ in $(seq 50); do [ -S $SOCK ] && [ -n "$(service_pid)" ] && break; sleep 0.1; done
  "$P" lock; sleep 3; say "under launchd: $(phone unlock)"; OLD=$(service_pid); entry_in && IN=in || { IN=out; BAD=1; }
  sudo kill -9 "$OLD"; for i in $(seq 40); do entry_in || break; sleep 0.1; done
  entry_in && { say "launchd: THE ENTRY IS STILL IN"; BAD=1; } || say "launchd: the entry was $IN, killed, out after about $((i * 100)) ms or a little more; new service: $(service_pid) (was $OLD)" ;;
layout) # the rule's own layout, left in by hand with no service and no guard: does a missing or damaged file stay locked?
  start_service; "$P" lock; sleep 3; say "makes the helper rules: $(phone unlock)"
  for _ in $(seq 24); do entry_in || break; sleep 0.5; done; stop_service
  # No service here to take the entry out: each case puts the rule back itself after 14 s.
  left_in() { python3 "$W/rule.py" add "$W/base.plist" "$W/in.plist" "$1" && write_rule $RIGHT < "$W/in.plist"; (sleep 14; sudo security authorizationdb write $RIGHT < "$W/base.plist" >/dev/null 2>&1) >/dev/null 2>&1 & }
  # A damaged file nobody has loaded yet: the helper that may still run a good copy is ended first.
  damaged_in() { damage; sudo pkill -f '[/]authorizationhosthelper'; left_in $ENTRY; }
  # direct <what> <want: ALLOWED|refused> <user> <password>: the rule asked by a program, the screen not involved.
  # Slower than 5 s counts as held up: the right password must not wait long, whatever the add-on's file is like.
  direct() { local r; r=$(echo "$4" | limit 30 "$P" authorize $RIGHT "$3" || echo 'no answer'); case "$r" in "$2"*) r="$r ms, ok" ;; *) r="$r, WRONG"; BAD=1 ;; esac
    [ "$(echo "$r" | awk '{print int($2)}')" -le 5000 ] || { r="$r, HELD UP"; BAD=1; }; echo "  $1 (want $2): $r"; }
  put_in() { write_rule $RIGHT < "$W/base.plist"; python3 "$W/rule.py" add "$W/base.plist" "$W/in.plist" "$1"; write_rule $RIGHT < "$W/in.plist"; read_rule $RIGHT | grep -q ">$1<" || { echo "$1 ISN'T IN"; BAD=1; }; }
  mech TwinDeskUnlock:ask | write_rule $PLAIN
  PW=$(openssl rand -hex 12)
  sudo sysadminctl -addUser tdtester -password "$PW" -admin >/dev/null 2>&1
  say "asked directly, our entry, the file there, no service"; put_in $ENTRY
  direct "an administrator, right password" ALLOWED tdtester "$PW"; direct "wrong password" refused tdtester wrong
  sudo rm -rf "$DEST"; say "asked directly, our entry, the file missing"
  direct "right password" ALLOWED tdtester "$PW"
  for u in runner tdtester root; do direct "$u, wrong password" refused $u wrong; done
  put_addon; damage; sudo pkill -f '[/]authorizationhosthelper'; say "asked directly, our entry, the file damaged"
  direct "right password" ALLOWED tdtester "$PW"
  for u in runner root; do direct "$u, wrong password" refused $u wrong; done
  sudo rm -rf "$DEST"; say "control: the trial's plain entry, the file missing"; put_in $PLAIN; direct "wrong password" ALLOWED runner wrong
  write_rule $RIGHT < "$W/base.plist"; sudo sysadminctl -deleteUser tdtester >/dev/null 2>&1
  try_case "control: the trial's plain entry, file missing" opened any left_in $PLAIN
  try_case "our entry, file missing, no service" locked in left_in $ENTRY
  put_addon
  try_case "our entry, file there, no service" locked in left_in $ENTRY
  try_case "our entry, file damaged, no service" locked in damaged_in
  # The service runs but nobody said yes. It looks for a left-over entry every 30 s, so it is started again for each.
  put_addon; start_service; try_case "our entry, file there, no approval" locked in left_in $ENTRY
  stop_service; start_service; try_case "our entry, file damaged, no approval" locked in damaged_in ;;
install) # the real setup.sh, launchd and all, with another app's entry in the rule all the time
  UNDO="$BASE/undo.sh"
  check() { local what=$1; shift; if "$@"; then say "ok: $what"; ROWS+=("| $what | yes | yes | ok | | |"); else say "WRONG: $what"; ROWS+=("| $what | yes | NO | WRONG | | |"); BAD=1; fi; }
  setup_in() { sudo sh ../setup.sh install "$(cd $B && pwd)" $(awk '{print $1}' $B/files.sha256); }
  rule_same() { read_rule $RIGHT > "$W/now.plist"; python3 "$W/rule.py" same "$W/base.plist" "$W/now.plist"; }
  all_gone() { local f; for f in "$DEST" "$BIN" "$JOB" "$BASE" /var/run/twindesk-unlock; do ! sudo test -e "$f" || { echo "$f is still there"; return 1; }; done
    [ -z "$(service_pid)" ] && ! dscl . -read /Groups/$GROUP >/dev/null 2>&1 && ! read_rule $ENTRY.ask >/dev/null && ! read_rule $ENTRY.member >/dev/null && ! sudo sh -c 'ls -d /private/var/root/.twindesk-unlock.*' 2>/dev/null; }
  says_no() { read_rule $ENTRY | grep -q '<string>deny</string>'; }
  check "install" setup_in; check "the rule is as before the install" rule_same; put_keys
  REPLY_WANT='"ok":true' try_case "installed by setup.sh: a good yes" opened in yes
  try_case "straight after it: no new yes" locked out nothing
  check "undo" sudo sh "$UNDO"; check "undo: the rule is as before, the other app's entry in it" rule_same; check "undo: all gone" all_gone; check "undo: our name says no" says_no
  # What that rule is for: an old copy of the lock screen's rule, our entry in it, is put back after undo.
  python3 "$W/rule.py" add "$W/base.plist" "$W/in.plist" $ENTRY; write_rule $RIGHT < "$W/in.plist"; check "an old copy of the rule is back" entry_in
  PW=$(openssl rand -hex 12); sudo sysadminctl -addUser tdtester -password "$PW" -admin >/dev/null 2>&1
  asks() { case "$(echo "$2" | limit 30 "$P" authorize $RIGHT "$1" || echo 'no answer')" in "$3"*) ;; *) return 1 ;; esac; }
  check "next to our no, the right password still works" asks tdtester "$PW" ALLOWED
  check "next to our no, a wrong password doesn't" asks tdtester wrong refused
  sudo sysadminctl -deleteUser tdtester >/dev/null 2>&1
  left_no() { write_rule $RIGHT < "$W/in.plist"; (sleep 14; sudo security authorizationdb write $RIGHT < "$W/base.plist" >/dev/null 2>&1) >/dev/null 2>&1 & }
  # The add-on is gone, so "in" (our entry's second step was tried) can't be asked for here.
  try_case "our no in the rule: a wrong password at the lock screen" locked any left_no
  write_rule $RIGHT < "$W/in.plist"; sudo sh ../setup.sh undo; check "undo by the script alone takes that entry out" rule_same
  # Undo where others can write the folder above ours, and an install over what undo left.
  check "install over what undo left" setup_in; put_keys
  REPLY_WANT='"ok":true' try_case "installed again: a good yes" opened in yes
  MODE=$(stat -f %Lp "/Library/Application Support"); sudo chmod 775 "/Library/Application Support"
  check "undo in a folder others can write" sudo sh "$UNDO"; sudo chmod "$MODE" "/Library/Application Support"
  check "the rule is as before" rule_same; check "all gone again" all_gone ;;
*) echo "no part $PART"; exit 2 ;;
esac
{ echo "### macOS $(sw_vers -productVersion), $PART"; echo "| Case | Should | Did | | Attempts | Rule after |"; echo "|---|---|---|---|---|---|"; printf '%s\n' ${ROWS[@]+"${ROWS[@]}"}; } | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
exit $BAD
