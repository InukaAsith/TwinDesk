#!/usr/bin/env bash
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# fullkvm-install.sh, really run as root: this computer's /etc, /usr/local, /run and /var/lib are covered by copies that go away with it, and systemctl
# is a stand-in that starts the real service. test/fullkvm-install.sh <the service's program>
set -u
cd "$(dirname "$0")/.."
D=$(realpath "$1"); I=$PWD/fullkvm-install.sh
if [ "${2:-}" != in ]; then
  R=; if [ "$(id -u)" != 0 ]; then sudo -n true 2>/dev/null || { echo "SKIP fullkvm-install: not root"; exit 0; }; R="sudo -n"; fi
  T=$($R mktemp -d)
  $R unshare -m "$BASH" "$PWD/test/fullkvm-install.sh" "$D" in "$T"; r=$?
  $R rm -rf "$T"; exit $r
fi
T=$3; mount --make-rprivate / && mount -t tmpfs none "$T" || exit 1
for d in /etc /usr/local /run /var/lib; do n=$T/o$(echo $d | tr / _); mkdir -p "$n/up" "$n/work"; mount -t overlay overlay -o "lowerdir=$d,upperdir=$n/up,workdir=$n/work" $d 2>/dev/null || { mkdir -p "$n/copy"; [ $d = /etc ] && cp -a /etc/. "$n/copy"; mount --bind "$n/copy" $d; } || exit 1; done
bad=0; is() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: '$2', not '$3'"; bad=1; fi; }
U=/etc/systemd/system/twindesk-fullkvm.service; L=/usr/local/lib/twindesk
rm -rf /etc/twindesk /run/twindesk /var/lib/twindesk $L $U /etc/NIXOS /etc/pam.d/{gdm-password,lightdm,sddm}; mkdir -p /etc/systemd/system "$T/bin" /etc/pam.d
cat > "$T/bin/systemctl" <<EOF
#!/usr/bin/env bash
echo "\$*" >> $T/said
start() { eval "c=(\$(sed -n 's/^ExecStart=//p' $U))"; [ -x "\${c[0]}" ] || return 1; setsid "\${c[@]}" >> $T/log 2>&1 9>&- & echo \$! > $T/pid; }
stop() { [ -f $T/pid ] && { kill \$(cat $T/pid) 2>/dev/null; while kill -0 \$(cat $T/pid) 2>/dev/null; do sleep .02; done; rm -f $T/pid; }; true; }
case "\$*" in
  is-active*) [ -f $T/pid ] && kill -0 \$(cat $T/pid) 2>/dev/null ;;
  stop*|"disable --now"*) stop ;;
  restart*) stop; start ;;
  kill*HUP*) kill -HUP \$(cat $T/pid) ;;
esac
EOF
chmod +x "$T/bin/systemctl"; export PATH=$T/bin:$PATH
app() { mkdir -p "$1/linux/fullkvm/bin" "$1/linux-helper/bin"; echo "{\"version\":\"$2\"}" > "$1/linux/package.json"; cp "$1/linux/package.json" "$1/package.json"; cp "$D" "$1/linux/fullkvm/bin/twindesk-fullkvmd"; printf '#!/bin/sh\necho hi\ncat\n' > "$1/linux-helper/bin/macshare-linuxhelper"; chmod +x "$1/linux-helper/bin/"*; }
sum() { sha256sum < "$1/linux/package.json" | cut -d' ' -f1; }
run() { out=$(sh "$I" "$@" 2>&1); code=$?; last=$(tail -1 <<< "$out"); }
up() { "$T/bin/systemctl" is-active && [ -S /run/twindesk/kvm.sock ] && echo up || echo down; }
for k in 1 2 3; do app "$T/app$k" 4.0.$k; done
A="$T/an \"odd\" 100% \$place"; app "$A" 4.0.0; B="$A/linux/fullkvm/bin/twindesk-fullkvmd"

run install odd "$B" "$A"; is "a mode that isn't" "$code $last" "1 fullkvm: mode is simple or system"
run mode simple; is "nothing to change" "$last" "fullkvm: not installed"
P=$T/app1/linux/fullkvm/bin/twindesk-fullkvmd
run install simple "$P" "$T/app1"; is install "$code $last" "0 installed (simple)"; for k in $(seq 50); do [ -S /run/twindesk/kvm.sock ] && break; sleep .1; done
is "it runs" "$(up)" up; is "its line" "$(grep ExecStart $U)" "ExecStart=$P $T/app1"
is "its mode" "$(cat /etc/twindesk/fullkvm.json)" '{"mode":"simple"}'
me=$T/me; mkdir -p "$me/identity"; echo '{"id":"x"}' > "$me/device.json"; echo key > "$me/identity/key.pem"; echo no > "$me/other"; chown -R 1000 "$me"
PKEXEC_UID=1001 run mode system "$me"; is "someone else's settings" "$last" "fullkvm: the settings folder isn't yours"
PKEXEC_UID=1000 run mode system "$me"; is System-wide "$code $last" "0 mode system"
is "what the machine has" "$(cd /var/lib/twindesk && find . -type f | sort | xargs)" "./device.json ./identity/key.pem"
is "whose it is" "$(stat -c '%U %a' /var/lib/twindesk /var/lib/twindesk/device.json | xargs)" "twindesk 700 twindesk 600"
sleep .3; is "it was told" "$(grep -c 'mode system' "$T/log")" 1
run update "$P" "$T/app2" nonsense; is "a package that changed" "$last" "fullkvm: the package changed, reopen TwinDesk before updating"; is "it still runs" "$(up)" up
run update "$T/app2/linux/fullkvm/bin/twindesk-fullkvmd" "$T/app2" "$(sum "$T/app2")"; is update "$code $last" "0 updated"; is "the new one runs" "$(up) $(grep -c app2 $U)" "up 1"
printf '#!/bin/sh\nexit 1\n' > "$T/app3/linux/fullkvm/bin/twindesk-fullkvmd"
run update "$T/app3/linux/fullkvm/bin/twindesk-fullkvmd" "$T/app3" "$(sum "$T/app3")"; is "one that doesn't start" "$code $(tail -2 <<< "$out" | xargs -0 | tr '\n' ' ')" "1 fullkvm: the updated service did not start fullkvm: update failed, restoring the previous service  "
for k in $(seq 50); do [ "$(up)" = up ] && break; sleep .1; done; is "the one before runs again" "$(up) $(grep -c app2 $U)" "up 1"
# An AppImage, over what the app before left.
echo old > $L/fullkvm-boot.js; mkdir -p $L/runtime; echo old > $L/runtime/twindesk
app "$T/img" 5.0.0; cat > "$T/Twin Desk" <<EOF
#!/bin/sh
[ "\$1" = --appimage-extract ] && mkdir -p squashfs-root/resources && cp -a $T/img squashfs-root/resources/app
EOF
chmod +x "$T/Twin Desk"
run update "$T/Twin Desk" @APPDIR "$(sum "$T/img")"; is "an AppImage" "$code $last $(up)" "0 updated up"; is "where it is" "$(grep ExecStart $U)" "ExecStart=$L/runtime/resources/app/linux/fullkvm/bin/twindesk-fullkvmd $L/runtime/resources/app"
is "nothing left over" "$(ls -A $L)" runtime
printf '#!/bin/sh\nexit 1\n' > "$T/bad"; chmod +x "$T/bad"; run update "$T/bad" @APPDIR x; is "one that can't be unpacked" "$last" "fullkvm: could not unpack the Full KVM AppImage"; is "still that one" "$(up) $(ls -A $L)" "up runtime"
# Unlocking.
if [ -n "$(ls /usr/lib/x86_64-linux-gnu/security/pam_unix.so /lib/*/security/pam_unix.so 2>/dev/null)" ]; then
  mount -t tmpfs none /dev/shm 2>/dev/null; d=$(dirname "$(ls /usr/lib/x86_64-linux-gnu/security/pam_unix.so /lib/*/security/pam_unix.so 2>/dev/null | head -1)")
  mkdir -p "$T/sec"; cp -a "$d/." "$T/sec"; mount --bind "$T/sec" "$d"
  printf 'auth requisite pam_nologin.so\n@include common-auth\nauth optional x.so\n' > /etc/pam.d/gdm-password; cp /etc/pam.d/gdm-password "$T/pam"; echo so > "$T/pam_twindesk.so"
  K=$(head -c 90 /dev/zero | tr '\0' A)
  run unlock-add key_phone1 face "$K" "$T/pam_twindesk.so" P; is "nobody's key" "$last" "fullkvm: unlock-add is for pkexec (whose key it is)"
  export PKEXEC_UID=1000
  run unlock-add 'a b' face "$K" "$T/pam_twindesk.so" P; is "a bad key" "$last" "fullkvm: bad key id"
  run unlock-add key_phone1 face "$K" "$T/pam_twindesk.so" 'Pixel; 9$'; is "a phone" "$code $last" "0 unlock added"; run unlock-add key_phone2 face "$K" "$T/pam_twindesk.so" Two
  is "its line there" "$(cut -d' ' -f1,2,4- /etc/twindesk/unlock/1000.keys | head -1) $(stat -c %a /etc/twindesk/unlock)" "key_phone1 face $K Pixel 9 700"
  is "the login screen asks it" "$(sed -n 2p /etc/pam.d/gdm-password) $(ls "$d/pam_twindesk.so")" "auth sufficient pam_twindesk.so # TwinDesk Biometric unlock $d/pam_twindesk.so"
  run unlock-remove key_phone1; is "one left" "$(grep -c twindesk /etc/pam.d/gdm-password)" 1
  run unlock-remove key_phone2; is "none left" "$(cmp /etc/pam.d/gdm-password "$T/pam" && ls "$d" | grep -c twindesk) $(ls /etc/twindesk)" "0 fullkvm.json"
fi
run remove; is remove "$code $last $(up)" "0 removed down"; is "all of it" "$(ls -d $L $U /etc/twindesk /var/lib/twindesk /run/twindesk 2>/dev/null; id twindesk 2>/dev/null)" ""
run install simple "$B" "$A"; for k in $(seq 50); do [ "$(up)" = up ] && break; sleep .1; done; echo "     $(grep ExecStart $U)"
is "a place with odd letters" "$(grep ExecStart $U | sed 's/%%/%/g; s/\$\$/$/g; s/^ExecStart=//' | { read -r l; l=${l//\$/\\\$}; eval "c=($l)"; [ "${c[0]}" = "$B" ] && [ "${c[1]}" = "$A" ] && echo right; })" right
echo '{"declarative": true,"mode":"simple"}' > /etc/twindesk/fullkvm.json; run remove; is NixOS "$last" "fullkvm: Full KVM is set in the NixOS configuration (programs.twindesk.fullKvm and fullKvmMode), not here"
"$T/bin/systemctl" stop; tail -3 "$T/log" | grep -i "sanitizer" && bad=1
exit $bad
