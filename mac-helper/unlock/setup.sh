#!/bin/sh
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Puts the Mac unlock service in, and takes it out again (docs/mac-unlock.md). As root:
#   setup.sh undo      everything out. The way back when the app, the service or the screen is broken: from another
#                      account or over SSH,  sudo sh "/Library/Application Support/TwinDesk Unlock/undo.sh"
#   setup.sh status    what is there (changes nothing)
#   setup.sh install <folder> <sha256 of each of FILES, in that order>
# TwinDesk gives this text itself to the administrator prompt (mac/unlock-setup.js): root never runs a file from a
# folder the person can write. What it copies from there is checked after the copy, in a folder only root can open.
# The lock screen's rule: only TwinDesk's own entry is ever taken out. A saved copy is compared, never written back.
# Every step can be stopped halfway: running install or undo again goes on from there.
# One thing stays after undo: a rule named org.twindesk.unlock that always says no (helper_rules_out).

# Again with nothing of the environment first: an exported function could stand in for any command below. The builtins
# in these two lines can't be replaced (in sh; that is what POSIXLY_CORRECT is for in bash).
POSIXLY_CORRECT=1
case "${1:-}" in clean) shift ;; *) exec /usr/bin/env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin /bin/sh "$0" clean "$@" ;; esac

# ---- places (test/setup.js puts stand-ins between these two lines) ----
PATH=/usr/bin:/bin:/usr/sbin:/sbin
LIB="/Library/Application Support"
BASE="$LIB/TwinDesk Unlock"
TOOLS=/Library/PrivilegedHelperTools
PLUGINS=/Library/Security/SecurityAgentPlugins
JOBS=/Library/LaunchDaemons
RUN=/var/run/twindesk-unlock
OWNER=0
HOMES="/private/var/root /private/var/db"
UNDO_WAIT=60
INSTALL_WAIT=10
# ---- end of places ----
export PATH
IFS=' 	
'
umask 077

NAME=twindesk-unlockd
BUNDLE=TwinDeskUnlock.bundle
LABEL=org.twindesk.unlock
FILES="$NAME $LABEL.plist setup.sh $BUNDLE/Contents/Info.plist $BUNDLE/Contents/MacOS/TwinDeskUnlock $BUNDLE/Contents/_CodeSignature/CodeResources"
BIN=$TOOLS/$NAME
PLUGIN=$PLUGINS/$BUNDLE
JOB=$JOBS/$LABEL.plist
SAVED=$BASE/rule-before.plist
RIGHT=system.login.screensaver
ENTRY=org.twindesk.unlock
GROUP=_twindesk_unlock
OWN=use-login-window-ui
W="" # the work folder

say() { echo "$*"; }
warn() { echo "$*" >&2; }
die() { warn "$*"; exit 1; }
pb() { /usr/libexec/PlistBuddy -c "$1" "$2" 2>/dev/null; }
there() { [ -e "$1" ] || [ -L "$1" ]; }

# Root's own, not a link, and nobody else may write it.
safe() {
  [ ! -L "$1" ] && [ -e "$1" ] || return 1
  [ "$(stat -f %u "$1")" = "$OWNER" ] || return 1
  case "$(stat -f %Sp "$1")" in ?????w????*|????????w?*) return 1 ;; esac
  ! ls -lde "$1" | sed 1d | grep -Eq ' allow .*(write|append|add_|delete|chown)' # an access list may give more
}

# The kernel's lock on an open folder. The commands a run starts hold it too (they inherit 9), on purpose: when a run is
# killed, the one it was at goes on to its end, and may still be changing something. The lock is gone when that is done.
hold() {
  perl -e 'use Fcntl ":flock"; open(F, "<&=9") or exit 2; exit(flock(F, LOCK_EX | LOCK_NB) ? 0 : 1)' 2>/dev/null
  case $? in 0) return 0 ;; 1) return 1 ;; esac
  lockf -s -t 0 9 # a macOS without perl
}
# begin undo | install: one of us at a time, and a work folder. Not in /Library: undo must work also where others can write there.
begin() {
  [ "$(id -u)" = 0 ] || die "This needs an administrator: use sudo."
  home=""
  for d in $HOMES; do if [ -d "$d" ] && safe "$d"; then home=$d; break; fi; done
  [ -n "$home" ] || die "There is no folder that only the system can write: nothing was changed."
  exec 9< "$home"
  n=0; held=1
  until hold; do
    n=$((n + 1))
    [ "$1" = undo ] || [ $n -le "$INSTALL_WAIT" ] || die "Another TwinDesk setup is running. Try again when it is done."
    if [ $n -gt "$UNDO_WAIT" ]; then warn "Another TwinDesk setup is still running: going on without it."; held=""; break; fi
    sleep 1
  done
  [ -z "$held" ] || rm -rf "$home"/.twindesk-unlock.?????? # of runs that were killed
  W=$(mktemp -d "$home/.twindesk-unlock.XXXXXX") || die "The disk is full: nothing was changed."
}
finish() { [ -z "$W" ] || rm -rf "$W"; }

# ---- the lock screen's rule ----
# rule_read <name> <file>: 0 read, 1 there is none, 2 couldn't be read
rule_read() {
  if security authorizationdb read "$1" > "$2" 2> "$W/err" && plutil -lint "$2" >/dev/null 2>&1; then return 0; fi
  grep -q -- '-60005' "$W/err" && return 1
  return 2
}
# How many times our entry is in a rule, and how many others.
count() {
  ours=0; others=0; i=0
  while e=$(pb "Print :rule:$i" "$1"); do
    if [ "$e" = "$ENTRY" ]; then ours=$((ours + 1)); else others=$((others + 1)); fi
    i=$((i + 1))
  done
  if [ $i = 0 ] && [ "$(pb "Print :rule" "$1")" = "$ENTRY" ]; then ours=1; fi # one name, not a list
}
# Without what macOS changes at every write.
plain() { cp "$1" "$2" && pb "Delete :created" "$2"; pb "Delete :modified" "$2"; plutil -convert xml1 "$2" >/dev/null 2>&1; }
same() { plain "$1" "$W/a.plist" && plain "$2" "$W/b.plist" && cmp -s "$W/a.plist" "$W/b.plist"; }

# Our entry out of the rule, and read back. 0 only when it isn't there.
entry_out() {
  tries=0
  while [ $tries -lt 6 ]; do
    tries=$((tries + 1))
    rule_read $RIGHT "$W/now.plist"
    case $? in
      0) ;;
      1) warn "This Mac has no rule for the lock screen, so no TwinDesk entry either."; return 0 ;;
      *) warn "The lock screen's rule can't be read."; return 1 ;;
    esac
    count "$W/now.plist"
    [ $ours -gt 0 ] || return 0
    cp "$W/now.plist" "$W/clean.plist" || return 1
    if [ $((ours + others)) = $i ]; then
      while [ $i -gt 0 ]; do i=$((i - 1)); [ "$(pb "Print :rule:$i" "$W/clean.plist")" != "$ENTRY" ] || pb "Delete :rule:$i" "$W/clean.plist"; done
    else pb "Delete :rule" "$W/clean.plist"; pb "Add :rule array" "$W/clean.plist"; fi
    [ $others -gt 0 ] || pb "Add :rule:0 string $OWN" "$W/clean.plist" # never an empty rule, which would let anyone in
    if [ $others -le 1 ] && safe "$SAVED" && ! pb "Print :k-of-n" "$SAVED" >/dev/null; then pb "Delete :k-of-n" "$W/clean.plist"; fi
    pb "Delete :created" "$W/clean.plist"; pb "Delete :modified" "$W/clean.plist"
    left=$others
    count "$W/clean.plist" # what goes in is looked at first
    if [ $ours != 0 ] || [ $others -lt 1 ] || { [ "$left" -gt 0 ] && [ "$others" != "$left" ]; }; then warn "The lock screen's rule couldn't be worked out."; return 1; fi
    # Another app may have changed it just now: then from the start.
    rule_read $RIGHT "$W/again.plist" && same "$W/now.plist" "$W/again.plist" || continue
    security authorizationdb write $RIGHT < "$W/clean.plist" >/dev/null 2>&1
  done
  warn "TwinDesk's entry can't be taken out of the lock screen's rule."
  return 1
}

# Whether $ENTRY is there and of that class.
entry_is() { rule_read $ENTRY "$W/helper.plist" && [ "$(pb "Print :class" "$W/helper.plist")" = "$1" ]; }

# Any program may make a rule whose name is free. If another app then put back an old copy of the lock screen's rule,
# with our entry in it, that program's rule would open the Mac. So our name stays taken, by a rule that always says no:
# in a list where any one is enough (ours always are) macOS goes on to the next, the password.
helper_rules_out() {
  kept=0
  rule_read $ENTRY "$W/helper.plist"
  if [ $? != 1 ] && ! entry_is deny; then
    echo '<plist version="1.0"><dict><key>class</key><string>deny</string><key>comment</key><string>TwinDesk was removed. This keeps its name from being used by another program.</string></dict></plist>' \
      | security authorizationdb write $ENTRY >/dev/null 2>&1
    entry_is deny || { warn "The rule $ENTRY can't be changed."; kept=1; }
  fi
  for r in $ENTRY.member $ENTRY.ask; do
    rule_read $r "$W/helper.plist"; [ $? = 1 ] && continue
    security authorizationdb remove $r >/dev/null 2>&1
    rule_read $r "$W/helper.plist"; [ $? = 1 ] || { warn "The rule $r can't be removed."; kept=1; }
  done
  return $kept
}

group_there() { dscl . -read "/Groups/$GROUP" RecordName >/dev/null 2>&1; }
group_out() {
  group_there || return 0
  dseditgroup -o delete "$GROUP" >/dev/null 2>&1
  ! group_there || { warn "The group $GROUP can't be removed."; return 1; }
}

# The service gone, and its guards, also one that hangs. Its file goes first, so that it isn't started again.
stop_service() {
  rm -f "$JOB"
  launchctl bootout "system/$LABEL" >/dev/null 2>&1
  n=0
  while launchctl print "system/$LABEL" >/dev/null 2>&1; do
    n=$((n + 1)); [ $n -lt 60 ] || break
    [ $n != 16 ] || pkill -KILL -U "$OWNER" -x "$NAME" # it had 8 s to put everything right itself
    sleep 0.5
  done
  n=0
  while pgrep -U "$OWNER" -x "$NAME" >/dev/null 2>&1; do
    n=$((n + 1)); [ $n -lt 20 ] || { warn "The unlock service doesn't stop."; return 1; }
    pkill -KILL -U "$OWNER" -x "$NAME"
    sleep 0.2
  done
}

# ---- undo ----
# In our folder, when it is a real folder of root's. From then on names in it, not its path: in a folder others can
# write, the path could be made to lead elsewhere meanwhile.
in_base() {
  cd -P "$BASE" 2>/dev/null && [ "$(stat -f %d:%i .)" = "$(stat -f %d:%i "$BASE")" ] && [ "$(stat -f %u .)" = "$OWNER" ] && return 0
  warn "$BASE isn't the system's own: left alone."
  return 1
}
clean_base() {
  in_base || return 1
  rm -rf state.plist state.plist.new state.lock damaged-*.bundle || return 1
  [ -n "$1" ] || rm -rf keys
}
# Only when all the rest worked: until then undo.sh must be there to run again.
last_base() {
  in_base || return 1
  if safe rule-before.plist; then
    if rule_read $RIGHT "$W/now.plist" && same "$W/now.plist" rule-before.plist; then say "The lock screen's rule is as it was before TwinDesk."; rm -f rule-before.plist
    else say "The lock screen's rule has no TwinDesk entry. It isn't as it was before TwinDesk: another app or macOS changed it since, so it was left alone. The old one, to compare: $SAVED"; fi
  fi
  rm -f undo.sh
  cd / && { rmdir "$BASE" 2>/dev/null; return 0; }
}

# undo_all [keep]: keep the phones' keys (an install that didn't work)
undo_all() {
  bad=0
  # 1. The entry, before anything else. While it can't be taken out, everything stays where it is.
  entry_out || { warn "Nothing was removed. The password still works."; return 1; }
  # 2. The service: it could put the entry in again. Without the add-on it never does (Approval.swift).
  stop_service || bad=1
  rm -rf "$PLUGIN"
  entry_out || return 1
  # 3. The rest.
  rm -f "$BIN"
  helper_rules_out || bad=1
  group_out || bad=1
  rm -rf "$RUN"
  if [ -L "$BASE" ]; then rm -f "$BASE"; elif there "$BASE"; then (clean_base "${1:-}") || bad=1; fi
  for f in "$JOB" "$PLUGIN" "$BIN"; do ! there "$f" || { warn "$f is still there."; bad=1; }; done
  if [ $bad = 0 ] && there "$BASE"; then (last_base) || bad=1; fi
  [ $bad = 0 ] || warn "TwinDesk's entry is out of the lock screen's rule, but not everything could be removed. Run this again."
  return $bad
}

# ---- install ----
folder() { [ -d "$1" ] || mkdir -m 755 "$1" 2>/dev/null; safe "$1" && [ -d "$1" ]; }

failed() { warn "$1"; undo_all keep >/dev/null; die "TwinDesk's unlock service wasn't installed."; }

install_all() {
  src=$1; shift
  case "$src" in /*) ;; *) die "Not a folder." ;; esac
  [ $# = 6 ] || die "Six checksums are needed."
  safe "$LIB" || die "$LIB isn't the system's own: nothing was changed."
  for d in "$TOOLS" "$PLUGINS" "$JOBS"; do folder "$d" || die "$d isn't the system's own: nothing was changed."; done
  if there "$BASE"; then { safe "$BASE" && [ -d "$BASE" ]; } || die "$BASE isn't the system's own: nothing was changed."; fi

  # The copy first, then the check, of the copy: nobody but root can change it any more.
  new=$W/new
  mkdir -p "$new/$BUNDLE/Contents/MacOS" "$new/$BUNDLE/Contents/_CodeSignature" || die "The disk is full: nothing was changed."
  for f in $FILES; do
    want=$1; shift
    { [ -f "$src/$f" ] && [ ! -L "$src/$f" ]; } || die "$f is missing: nothing was changed."
    head -c 50000000 "$src/$f" > "$new/$f" || die "$f can't be copied: nothing was changed."
    got=$(shasum -a 256 < "$new/$f"); got=${got%% *}
    { [ ${#want} = 64 ] && [ "$got" = "$want" ]; } || die "$f isn't as TwinDesk made it: nothing was changed."
  done
  find "$new" -type d -exec chmod 755 {} + && find "$new" -type f -exec chmod 644 {} + || die "Nothing was changed."
  chmod 755 "$new/$NAME" "$new/$BUNDLE/Contents/MacOS/TwinDeskUnlock"
  chown -R root:wheel "$new" || die "Nothing was changed."
  for f in "$NAME" "$BUNDLE"; do codesign --verify --strict --all-architectures "$new/$f" >/dev/null 2>&1 || die "The signature of $f isn't right: nothing was changed."; done
  rule_read $RIGHT "$W/now.plist" || die "The lock screen's rule can't be read: nothing was changed."

  # An older one out of the way, with whatever it left in the rule.
  first=1; { there "$BIN" || there "$PLUGIN"; } && first=""
  entry_out || die "Nothing was installed."
  stop_service || failed "The old service doesn't stop."
  entry_out || die "Nothing was installed."

  # The rule as it is without us, to compare with later.
  mkdir -p "$BASE/keys" && chmod 755 "$BASE" && chmod 700 "$BASE/keys" && chown root:wheel "$BASE" "$BASE/keys" || failed "$BASE can't be made."
  if [ -n "$first" ] || ! safe "$SAVED"; then
    rm -f "$SAVED"
    { rule_read $RIGHT "$W/now.plist" && cp "$W/now.plist" "$W/saved.plist" && mv -f "$W/saved.plist" "$SAVED"; } || failed "The lock screen's rule can't be saved."
  fi

  # The way back is there before anything it takes back.
  mv -f "$new/setup.sh" "$BASE/undo.sh" || failed "undo.sh can't be put in."
  rm -rf "$PLUGIN" "$BIN"
  mv "$new/$BUNDLE" "$PLUGIN" && mv "$new/$NAME" "$BIN" || failed "The files can't be put in."
  for f in "$BIN" "$PLUGIN"; do { safe "$f" && codesign --verify --strict --all-architectures "$f" >/dev/null 2>&1; } || failed "$f isn't right."; done
  # A group of this name that was here already may have people in it: a new one.
  group_out && dseditgroup -o create -r "TwinDesk Unlock" "$GROUP" >/dev/null 2>&1 && group_there || failed "The group can't be made."
  mv "$new/$LABEL.plist" "$JOB" && launchctl bootstrap system "$JOB" >/dev/null 2>&1 9<&- || failed "macOS doesn't start the service."
  n=0
  until [ -S "$RUN/app.sock" ] && entry_is rule; do # not the "no" an earlier undo left
    n=$((n + 1)); [ $n -lt 50 ] || failed "The service didn't start."
    sleep 0.2
  done
  rule_read $RIGHT "$W/now.plist" || failed "The lock screen's rule can't be read."
  count "$W/now.plist"
  [ $ours = 0 ] || failed "The lock screen's rule isn't as expected."
  say "installed"
}

status() {
  for f in "$BIN" "$PLUGIN" "$JOB" "$BASE"; do there "$f" && say "there:   $f" || say "not there: $f"; done
  launchctl print "system/$LABEL" >/dev/null 2>&1 && say "the service is loaded" || say "the service isn't loaded"
  if group_there; then say "there:   the group $GROUP"; else say "not there: the group $GROUP"; fi
  case "$(security authorizationdb read $ENTRY 2>/dev/null)" in
    '') say "not there: the rule $ENTRY" ;;
    *"<string>deny</string>"*) say "there:   the rule $ENTRY, always no (what undo leaves behind, on purpose)" ;;
    *) say "there:   the rule $ENTRY" ;;
  esac
  r=$(security authorizationdb read $RIGHT 2>/dev/null) || { say "the lock screen's rule can't be read"; return 1; }
  case "$r" in *"<string>$ENTRY</string>"*) say "the lock screen's rule HAS TwinDesk's entry (normal only for seconds after the phone's yes)" ;; *) say "the lock screen's rule has no TwinDesk entry" ;; esac
}

main() {
  case "${1:-undo}" in
    status) status ;;
    undo) trap finish EXIT; trap 'exit 1' HUP INT TERM; begin undo; undo_all && say "TwinDesk's unlock service is off this Mac." ;;
    install) shift; trap finish EXIT; trap 'exit 1' HUP INT TERM; begin install; install_all "$@" ;;
    *) die "setup.sh undo | status | install" ;;
  esac
  exit
}
# The last line: sh has read all of it before anything is removed.
main "$@"
