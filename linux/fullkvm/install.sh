#!/bin/sh
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Full KVM on Linux (docs/full-kvm.md): installs, changes or removes the system service. Run as root
# through pkexec by the Full KVM tab (fullkvm/manager.js); the person approves it once.
#
#   install.sh install <simple|system> <runtime> <app> [<config dir>]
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
#   runtime     the Electron binary that runs service.js as Node (ELECTRON_RUN_AS_NODE=1), or the
#               AppImage (unpacked once into /usr/local/lib/twindesk/runtime: the one in Downloads may
#               move, and unpacking it at every start filled /run; copied whole where it can't be)
#   app         the folder with linux/fullkvm/service.js, or @APPDIR (inside the AppImage)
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

case "${1:-}" in
  install)
    mode=${2:-}; runtime=${3:-}; app=${4:-}; cfg=${5:-}
    mode_ok "$mode"
    [ -x "$runtime" ] || die "no runtime $runtime"
    mkdir -p "$LIB"
    extra=""
    # An AppImage: the app says so with @APPDIR (its APPIMAGE), as AppImage managers may drop the
    # file's .AppImage (#510); the name alone for an older app.
    appimage=""
    case "$runtime" in *.AppImage|*.appimage) appimage=1 ;; esac
    if [ "$app" = @APPDIR ]; then appimage=1; fi
    if [ -n "$appimage" ]; then
      cp -f "$runtime" "$LIB/TwinDesk-FullKVM.AppImage"
      chmod 755 "$LIB/TwinDesk-FullKVM.AppImage"
      rm -rf "$LIB/squashfs-root"
      (cd "$LIB" && ./TwinDesk-FullKVM.AppImage --appimage-extract >/dev/null 2>&1) || true
      if [ -x "$LIB/squashfs-root/twindesk" ] && [ -f "$LIB/squashfs-root/resources/app/linux/fullkvm/service.js" ]; then
        systemctl stop twindesk-fullkvm.service >/dev/null 2>&1 || true
        rm -rf "$LIB/runtime"
        mv "$LIB/squashfs-root" "$LIB/runtime"
        chown -R 0:0 "$LIB/runtime" 2>/dev/null || true
        chmod -R u+rwX,go+rX,go-w "$LIB/runtime"
        rm -f "$LIB/TwinDesk-FullKVM.AppImage"
        runtime="$LIB/runtime/twindesk"
        app="$LIB/runtime/resources/app"
      else
        rm -rf "$LIB/squashfs-root"
        runtime="$LIB/TwinDesk-FullKVM.AppImage"
        extra="Environment=APPIMAGE_EXTRACT_AND_RUN=1"
        app=@APPDIR
      fi
    fi
    if [ "$app" = @APPDIR ]; then
      root='process.env.APPDIR + "/resources/app"'
    else
      [ -f "$app/linux/fullkvm/service.js" ] || die "no service.js in $app"
      root=$(printf '%s' "$app" | sed 's/["\\]/\\&/g')
      root="\"$root\""
    fi
    cat > "$LIB/fullkvm-boot.js" <<EOF
// Written by install.sh: starts the Full KVM service from the TwinDesk app.
require(${root} + '/linux/fullkvm/service.js').main();
EOF
    selinux_label "$runtime"
    write_conf "$mode"
    if [ "$mode" = system ]; then copy_state "$cfg"; fi
    cat > "$UNIT" <<EOF
[Unit]
Description=TwinDesk Full KVM: the mesh's mouse and keyboard on the lock and login screens
After=systemd-logind.service
# A runtime that can't start (203/EXEC) isn't tried forever: 10 tries a minute, then it stays failed.
StartLimitIntervalSec=60
StartLimitBurst=10

[Service]
Type=simple
Environment=ELECTRON_RUN_AS_NODE=1
$extra
ExecStart=$runtime $LIB/fullkvm-boot.js
Restart=always
RestartSec=2

[Install]
WantedBy=graphical.target
EOF
    systemctl daemon-reload
    systemctl enable twindesk-fullkvm.service >/dev/null 2>&1
    systemctl restart twindesk-fullkvm.service
    echo "installed ($mode)"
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
  *) die "install | mode | sync | remove" ;;
esac
