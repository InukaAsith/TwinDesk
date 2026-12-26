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

# ---- places (test/setup.js puts stand-ins between these two lines) ----
PATH=/usr/bin:/bin:/usr/sbin:/sbin
LIB="/Library/Application Support"
BASE="$LIB/TwinDesk Unlock"
TOOLS=/Library/PrivilegedHelperTools
PLUGINS=/Library/Security/SecurityAgentPlugins
JOBS=/Library/LaunchDaemons
RUN=/var/run/twindesk-unlock
OWNER=0
# ---- end of places ----
export PATH
unset ENV BASH_ENV CDPATH PERL5LIB PERL5OPT TMPDIR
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
W=$LIB/.twindesk-unlock # the work folder, and the lock: one of us at a time
MINE=""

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

begin() {
  [ "$(id -u)" = 0 ] || die "This needs an administrator: use sudo."
  safe "$LIB" || die "$LIB isn't the system's own: nothing was changed."
  if ! mkdir "$W" 2>/dev/null; then
    p=$(cat "$W/pid" 2>/dev/null)
    # One left by a run that was killed: its number may be another program's by now. None of us takes 10 minutes.
    [ -z "$(find "$W" -maxdepth 0 -mmin +10 2>/dev/null)" ] || p=0
    case "$p" in ''|*[!0-9]*) sleep 1; p=$(cat "$W/pid" 2>/dev/null) ;; esac # it may only just have begun
    case "$p" in
      ''|*[!0-9]*) ;;
      *) case "$(ps -o comm= -p "$p" 2>/dev/null)" in *sh) die "Another TwinDesk setup is running (process $p). Try again when it is done." ;; esac ;;
    esac
    rm -rf "$W"
    mkdir "$W" || die "$W can't be made: nothing was changed."
  fi
  MINE=1
  echo $$ > "$W/pid" || { rm -rf "$W"; die "The disk is full: nothing was changed."; }
}
finish() { [ -z "$MINE" ] || rm -rf "$W"; }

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
    rule_read $RIGHT "$W/now.plist" || { warn "The lock screen's rule can't be read."; return 1; }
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

helper_rules_out() {
  kept=0
  for r in $ENTRY $ENTRY.member $ENTRY.ask; do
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
# undo_all [keep]: keep the phones' keys (an install that didn't work)
undo_all() {
  bad=0; keep=${1:-}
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
  if there "$BASE"; then
    if safe "$BASE"; then
      if safe "$SAVED"; then
        rule_read $RIGHT "$W/now.plist"
        if same "$W/now.plist" "$SAVED"; then say "The lock screen's rule is as it was before TwinDesk."; rm -f "$SAVED"
        else say "The lock screen's rule has no TwinDesk entry. It isn't as it was before TwinDesk: another app or macOS changed it since, so it was left alone. The old one, to compare: $SAVED"; fi
      fi
      rm -f "$BASE/state.plist" "$BASE/state.plist.new" "$BASE/state.lock"
      rm -rf "$BASE"/damaged-*.bundle
      if [ -z "$keep" ]; then rm -rf "$BASE/keys"; fi
      rm -f "$BASE/undo.sh"
      rmdir "$BASE" 2>/dev/null
    else rm -rf "$BASE"; fi # not made by us: a link goes, not what it points to
  fi
  for f in "$JOB" "$PLUGIN" "$BIN"; do ! there "$f" || { warn "$f is still there."; bad=1; }; done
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
  mv "$new/$LABEL.plist" "$JOB" && launchctl bootstrap system "$JOB" >/dev/null 2>&1 || failed "macOS doesn't start the service."
  n=0
  until [ -S "$RUN/app.sock" ] && rule_read $ENTRY "$W/helper.plist"; do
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
  r=$(security authorizationdb read $RIGHT 2>/dev/null) || { say "the lock screen's rule can't be read"; return 1; }
  case "$r" in *"<string>$ENTRY</string>"*) say "the lock screen's rule HAS TwinDesk's entry (normal only for seconds after the phone's yes)" ;; *) say "the lock screen's rule has no TwinDesk entry" ;; esac
}

main() {
  case "${1:-undo}" in
    status) status ;;
    undo) begin; trap finish EXIT; trap 'exit 1' HUP INT TERM; undo_all && say "TwinDesk's unlock service is off this Mac." ;;
    install) shift; begin; trap finish EXIT; trap 'exit 1' HUP INT TERM; install_all "$@" ;;
    *) die "setup.sh undo | status | install" ;;
  esac
  exit
}
# The last line: sh has read all of it before anything is removed.
main "$@"
