#!/bin/sh
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Full KVM on Linux (docs/full-kvm.md): installs, changes or removes the system service. Run as root
# through pkexec by the Full KVM tab (native/engine/fullkvm.cpp); the person approves it once. It's
# linux/fullkvm/install.sh for the native app: the service is twindesk-fullkvmd, a program of its own,
# with no Electron, no Node and no boot file. An installation of the app before is taken over by update.
#
#   install.sh install <simple|system> <runtime> <app> [<config dir>]
#   install.sh update <runtime> <app> <linux package.json SHA-256>
#   install.sh mode <simple|system> [<config dir>]
#   install.sh remove
#   install.sh sync [<config dir>]     NixOS only (see below)
#   install.sh unlock-add <id> <kind> <pub> <pam module copy> <name…>
#   install.sh unlock-remove <id>
#
# Biometric unlock (docs/full-kvm.md): the phone's public key for the person who asked (PKEXEC_UID), one
# line in /etc/twindesk/unlock/<uid>.keys (root's only). The first key puts pam_twindesk.so (from
# the copy the app made outside its AppImage) in the system's PAM folder and first in the login
# screen's auth (gdm-password, lightdm, sddm); the last one removed takes both out again.
#
#   runtime     the service's program (twindesk-fullkvmd; twindesk-machine is beside it), or the
#               AppImage (unpacked once into /usr/local/lib/twindesk/runtime: the one in Downloads may
#               move, and unpacking it at every start filled /run)
#   app         the folder with linux/package.json and linux-helper/, or @APPDIR (inside the AppImage:
#               resources/app, with the program in linux/fullkvm/bin)
#   config dir  System-wide: the person's TwinDesk settings folder (~/.config/MacShare), whose
#               certificate, device id and pairings the machine node takes (the same device to
#               the others, at the same place on their map)
#
# NixOS (docs/nixos.md): the service, /etc/twindesk/fullkvm.json (marked "declarative": true), the account
# and /var/lib/twindesk come from the configuration (programs.twindesk.fullKvm), and /etc/systemd and
# /usr/local aren't writable. So install, mode and remove stop here, and the one thing that stays the
# person's, the machine copy of their pairings (System-wide), is `sync`.
set -eu
umask 022

LIB=/usr/local/lib/twindesk
UNIT=/etc/systemd/system/twindesk-fullkvm.service
CONF_DIR=/etc/twindesk
MACHINE=/var/lib/twindesk
ACCOUNT=twindesk

die() { echo "fullkvm: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "run as root (pkexec)"

declared=0
grep -q '"declarative": *true' "$CONF_DIR/fullkvm.json" 2>/dev/null && declared=1
if [ "$declared" = 1 ] || [ -e /etc/NIXOS ]; then
  [ "$declared" = 1 ] && [ "${1:-}" = sync ] || die "Full KVM is set in the NixOS configuration (programs.twindesk.fullKvm and fullKvmMode), not here"
fi

# SELinux (Fedora): a program systemd starts stays in init_t, which may not open /dev/uinput nor reserve
# V8's code memory, unless its file is labelled as a program (bin_t): then it runs as any other
# service (unconfined_service_t). semanage keeps the label over a relabel, where it's installed.
selinux_label() {
  command -v selinuxenabled >/dev/null 2>&1 && selinuxenabled || return 0
  if command -v semanage >/dev/null 2>&1; then
    semanage fcontext -a -t bin_t "$1" >/dev/null 2>&1 || semanage fcontext -m -t bin_t "$1" >/dev/null 2>&1 || true
  fi
  chcon -t bin_t "$1" 2>/dev/null || true
}

# A path in the unit: % and $ stand for something there, and one with a space or a quote goes in quotes.
word() {
  w=$(printf '%s' "$1" | sed 's/["\\]/\\&/g; s/%/%%/g; s/\$/$$/g')
  case "$1" in *[!A-Za-z0-9/._+@:-]*) printf '"%s"' "$w" ;; *) printf '%s' "$w" ;; esac
}

mode_ok() { case "$1" in simple|system) ;; *) die "mode is simple or system" ;; esac; }

write_conf() {
  mkdir -p "$CONF_DIR"
  printf '{"mode":"%s"}\n' "$1" > "$CONF_DIR/fullkvm.json"
  chmod 644 "$CONF_DIR/fullkvm.json"
}

account() {
  id "$ACCOUNT" >/dev/null 2>&1 || useradd --system --home-dir "$MACHINE" --no-create-home --shell /usr/sbin/nologin "$ACCOUNT"
  mkdir -p "$MACHINE"
  chown "$ACCOUNT:$ACCOUNT" "$MACHINE"
  chmod 700 "$MACHINE"
}

# The person's identity and pairings for the machine node: only from their own settings folder.
copy_state() {
  src=$1
  [ -n "$src" ] || die "System-wide needs the settings folder"
  src=$(readlink -f "$src")
  [ -d "$src" ] || die "no settings folder $src"
  if [ -n "${PKEXEC_UID:-}" ]; then
    [ "$(stat -c %u "$src")" = "$PKEXEC_UID" ] || die "the settings folder isn't yours"
  fi
  account
  for f in identity device.json paired.json paired-mesh.json pairing.json pairings.json multi.json settings.json; do
    rm -rf "${MACHINE:?}/$f"
    [ -e "$src/$f" ] && cp -a "$src/$f" "$MACHINE/$f"
  done
  chown -R "$ACCOUNT:$ACCOUNT" "$MACHINE"
  chmod -R go-rwx "$MACHINE"
}

wipe_state() {
  rm -rf "${MACHINE:?}"/* 2>/dev/null || true
}

UNLOCK=$CONF_DIR/unlock
PAM_LINE='auth sufficient pam_twindesk.so # TwinDesk Biometric unlock'

pam_dir() {
  for d in /usr/lib/x86_64-linux-gnu/security /lib/x86_64-linux-gnu/security /usr/lib/aarch64-linux-gnu/security /lib/aarch64-linux-gnu/security \
           /usr/lib64/security /lib64/security /usr/lib/security /lib/security; do
    [ -e "$d/pam_unix.so" ] && { echo "$d"; return 0; }
  done
  return 1
}

# Before the system's own password step (common-auth, system-auth or password-auth), after the checks
# above it (nologin, root refused). A file without one is left alone.
pam_on() {
  for svc in gdm-password lightdm sddm; do
    f=/etc/pam.d/$svc
    [ -f "$f" ] || continue
    grep -q pam_twindesk.so "$f" && continue
    awk -v line="$PAM_LINE" 'BEGIN{d=0} !d && ($0 ~ /^@include[ \t]+common-auth/ || $0 ~ /^-?auth[ \t]+(substack|include)[ \t]/) {print line; d=1} {print} END{if(!d) exit 3}' "$f" > "$f.twindesk" \
      && cat "$f.twindesk" > "$f"
    rm -f "$f.twindesk"
  done
}

pam_off() {
  for svc in gdm-password lightdm sddm; do
    f=/etc/pam.d/$svc
    [ -f "$f" ] && grep -q pam_twindesk.so "$f" && sed -i '/pam_twindesk\.so/d' "$f"
  done
  d=$(pam_dir) && rm -f "$d/pam_twindesk.so"
  rm -rf "$UNLOCK"
}

unlock_any() {
  ls "$UNLOCK"/*.keys >/dev/null 2>&1
}

reload_service() {
  systemctl kill -s HUP twindesk-fullkvm.service 2>/dev/null || systemctl restart twindesk-fullkvm.service
}

# Keep the previous executable and unit until the new service has opened its socket.
# The staging directory is on the same filesystem as runtime, so the swaps are renames.
service=twindesk-fullkvm.service
rollback=0
finish_update() {
  if [ "$rollback" = 1 ]; then
    echo "fullkvm: update failed, restoring the previous service" >&2
    systemctl stop "$service" || true
    if [ -d "$stage/previous" ]; then
      rm -rf "${LIB:?}/runtime"
      mv "$stage/previous" "$LIB/runtime"
    elif [ "$replacing" = 1 ]; then
      rm -rf "${LIB:?}/runtime"
    fi
    cp -p "$stage/old-unit" "$UNIT"
    if [ -f "$stage/old-boot" ]; then cp -p "$stage/old-boot" "$LIB/fullkvm-boot.js"; fi
    systemctl daemon-reload
    if [ "$running" = 1 ]; then systemctl restart "$service"; fi
  fi
  rm -rf "${stage:?}"
}

begin_update() {
  [ -f "$UNIT" ] && [ -f "$CONF_DIR/fullkvm.json" ] || die "not installed"
  stage=$(mktemp -d "$LIB/.update.XXXXXXXX")
  trap finish_update EXIT
  trap 'exit 1' HUP INT TERM
  cp -p "$UNIT" "$stage/old-unit"
  if [ -f "$LIB/fullkvm-boot.js" ]; then cp -p "$LIB/fullkvm-boot.js" "$stage/old-boot"; fi # the app before had one
  replacing=0
}

activate_update() {
  running=0
  systemctl is-active --quiet "$service" && running=1
  systemctl stop "$service"
  rollback=1
  if [ -d "$stage/runtime" ]; then
    if [ -d "$LIB/runtime" ]; then mv "$LIB/runtime" "$stage/previous"; fi
    replacing=1
    mv "$stage/runtime" "$LIB/runtime"
  fi
  cp "$stage/unit" "$UNIT"
  selinux_label "$runtime"
  systemctl daemon-reload
  systemctl restart "$service"
  # Type=simple can report success before the service has done anything.
  tries=0
  until [ -S /run/twindesk/kvm.sock ] && systemctl is-active --quiet "$service"; do
    tries=$((tries + 1))
    [ "$tries" -lt 50 ] || die "the updated service did not start"
    sleep 0.2
  done
  rollback=0
  rm -f "$LIB/TwinDesk-FullKVM.AppImage" "$LIB/fullkvm-boot.js"
  echo "updated"
}

case "${1:-}" in
  install|update)
    if [ "$1" = update ]; then
      # Serialize concurrent requests from different desktop sessions.
      exec 9<"$LIB"
      flock -n 9 || die "another service update is in progress"
      runtime=${2:-}; app=${3:-}
      begin_update
      unit_file="$stage/unit"
    else
      mode=${2:-}; runtime=${3:-}; app=${4:-}; cfg=${5:-}
      mode_ok "$mode"
      mkdir -p "$LIB"
      stage=$LIB
      unit_file=$UNIT
    fi
    [ -x "$runtime" ] || die "no runtime $runtime"
    # An AppImage: the app says so with @APPDIR (its APPIMAGE), as AppImage managers may drop the
    # file's .AppImage (#510); the name alone for an older app.
    appimage=""
    case "$runtime" in *.AppImage|*.appimage) appimage=1 ;; esac
    if [ "$app" = @APPDIR ]; then appimage=1; fi
    if [ -n "$appimage" ]; then
      cp -f "$runtime" "$stage/TwinDesk-FullKVM.AppImage"
      chmod 755 "$stage/TwinDesk-FullKVM.AppImage"
      rm -rf "$stage/squashfs-root"
      if (cd "$stage" && ./TwinDesk-FullKVM.AppImage --appimage-extract >/dev/null 2>&1) &&
         [ -x "$stage/squashfs-root/resources/app/linux/fullkvm/bin/twindesk-fullkvmd" ]; then
        if [ "$1" = install ]; then
          systemctl stop "$service" >/dev/null 2>&1 || true
          rm -rf "$LIB/runtime"
        fi
        mv "$stage/squashfs-root" "$stage/runtime"
        chown -R 0:0 "$stage/runtime" 2>/dev/null || true
        chmod -R u+rwX,go+rX,go-w "$stage/runtime"
        rm -f "$stage/TwinDesk-FullKVM.AppImage"
        runtime="$LIB/runtime/resources/app/linux/fullkvm/bin/twindesk-fullkvmd"
        app="$LIB/runtime/resources/app"
      else
        rm -rf "$stage/squashfs-root" "$stage/TwinDesk-FullKVM.AppImage"
        die "could not unpack the Full KVM AppImage"
      fi
    fi
    source_app=$app
    if [ -n "$appimage" ] && [ "$1" = update ]; then source_app="$stage/runtime/resources/app"; fi
    [ -f "$source_app/linux/package.json" ] || die "no TwinDesk in $app"
    if [ "$1" = update ]; then
      manifest=$(sha256sum < "$source_app/linux/package.json")
      [ "${manifest%% *}" = "${4:-}" ] || die "the package changed, reopen TwinDesk before updating"
      bin="$source_app/linux-helper/bin/macshare-linuxhelper"
      [ -x "$bin-multi" ] || [ -x "$bin" ] || die "missing Full KVM helper"
    fi
    if [ "$1" = install ]; then
      selinux_label "$runtime"
      write_conf "$mode"
      if [ "$mode" = system ]; then copy_state "$cfg"; fi
    fi
    cat > "$unit_file" <<EOF
[Unit]
Description=TwinDesk Full KVM: the mesh's mouse and keyboard on the lock and login screens
After=systemd-logind.service
# A runtime that can't start (203/EXEC) isn't tried forever: 10 tries a minute, then it stays failed.
StartLimitIntervalSec=60
StartLimitBurst=10

[Service]
Type=simple
ExecStart=$(word "$runtime") $(word "$app")
Restart=always
RestartSec=2

[Install]
WantedBy=graphical.target
EOF
    if [ "$1" = update ]; then
      activate_update
    else
      systemctl daemon-reload
      systemctl enable "$service" >/dev/null 2>&1
      systemctl restart "$service"
      rm -f "$LIB/fullkvm-boot.js"
      echo "installed ($mode)"
    fi
    ;;
  mode)
    mode=${2:-}; cfg=${3:-}
    mode_ok "$mode"
    [ -f "$UNIT" ] || die "not installed"
    write_conf "$mode"
    if [ "$mode" = system ]; then copy_state "$cfg"; else wipe_state; fi
    reload_service
    echo "mode $mode"
    ;;
  sync)
    cfg=${2:-}
    grep -q '"mode": *"system"' "$CONF_DIR/fullkvm.json" 2>/dev/null || die "sync is for System-wide (fullKvmMode = \"system\")"
    copy_state "$cfg"
    reload_service
    echo synced
    ;;
  unlock-add)
    id=${2:-}; kind=${3:-}; pub=${4:-}; so=${5:-}
    shift 5 2>/dev/null || die "unlock-add <id> <kind> <pub> <module> <name>"
    name=$(printf '%s' "$*" | tr -cd 'A-Za-z0-9 ._()-' | cut -c1-64)
    uid=${PKEXEC_UID:-}
    [ -n "$uid" ] || die "unlock-add is for pkexec (whose key it is)"
    [ -f "$UNIT" ] || die "turn Full KVM on first"
    printf '%s' "$id" | grep -Eq '^[A-Za-z0-9_-]{8,64}$' || die "bad key id"
    case "$kind" in fingerprint|face|touch|mac|hello) ;; *) die "bad kind" ;; esac
    printf '%s' "$pub" | grep -Eq '^[A-Za-z0-9+/=]{80,1000}$' || die "bad key"
    d=$(pam_dir) || die "no PAM folder here"
    [ -f "$so" ] || die "no pam_twindesk.so"
    install -m 644 -o root -g root "$so" "$d/pam_twindesk.so"
    mkdir -p "$UNLOCK"
    chmod 700 "$UNLOCK"
    f=$UNLOCK/$uid.keys
    touch "$f"
    chmod 600 "$f"
    grep -v "^$id " "$f" > "$f.new" || true
    [ "$(wc -l < "$f.new")" -lt 10 ] || { rm -f "$f.new"; die "10 phones at most"; }
    printf '%s %s %s %s %s\n' "$id" "$kind" "$(date +%s)" "$pub" "${name:-Phone}" >> "$f.new"
    mv -f "$f.new" "$f"
    pam_on
    echo "unlock added"
    ;;
  unlock-remove)
    id=${2:-}
    uid=${PKEXEC_UID:-}
    [ -n "$uid" ] || die "unlock-remove is for pkexec"
    printf '%s' "$id" | grep -Eq '^[A-Za-z0-9_-]{8,64}$' || die "bad key id"
    f=$UNLOCK/$uid.keys
    if [ -f "$f" ]; then
      grep -v "^$id " "$f" > "$f.new" || true
      if [ -s "$f.new" ]; then mv -f "$f.new" "$f"; else rm -f "$f" "$f.new"; fi
    fi
    unlock_any || pam_off
    echo "unlock removed"
    ;;
  remove)
    pam_off
    systemctl disable --now twindesk-fullkvm.service >/dev/null 2>&1 || true
    rm -f "$UNIT" "$LIB/fullkvm-boot.js" "$LIB/TwinDesk-FullKVM.AppImage" "$CONF_DIR/fullkvm.json"
    rm -rf "${LIB:?}/runtime" "$LIB/squashfs-root"
    rmdir "$LIB" "$CONF_DIR" 2>/dev/null || true
    systemctl daemon-reload
    rm -rf "${MACHINE:?}"
    id "$ACCOUNT" >/dev/null 2>&1 && userdel "$ACCOUNT" 2>/dev/null || true
    rm -rf /run/twindesk
    echo removed
    ;;
  *) die "install | update | mode | sync | remove" ;;
esac
