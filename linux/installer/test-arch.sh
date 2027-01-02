#!/bin/bash
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Arch's two packages from the .debs beside linux/aur/PKGBUILD: made, installed, no library missing, started, taken out again.
# As root in Arch's container, from the repository's top, VERSION set.
set -e
export LANG=C.UTF-8 XDG_RUNTIME_DIR=/tmp/run HOME=/root
fail() { echo "FAIL $*"; tail -40 /tmp/app.log 2>/dev/null; exit 1; }
pacman -Syu --noconfirm --needed xorg-server-xvfb xorg-xauth openbox iproute2 procps-ng >/dev/null
useradd -m builder; echo 'builder ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/builder
mkdir -p $XDG_RUNTIME_DIR /root/.config/MacShare; chmod 700 $XDG_RUNTIME_DIR
for k in "twindesk-bin TwinDesk" "twindesk-fullkvm-bin TwinDesk-FullKVM"; do
  set -- $k; deb=$2-$VERSION-amd64.deb; d=/tmp/$1; mkdir $d; cp linux/aur/PKGBUILD linux/aur/$deb $d
  sed -i -e "s/^pkgname=.*/pkgname=$1/" -e "s/^pkgver=.*/pkgver=$VERSION/" -e "s/^_deb=.*/_deb=$deb/" -e "s/^pkgrel=.*/pkgrel=1/" \
    -e "s/^sha256sums=.*/sha256sums=('$(sha256sum linux/aur/$deb | cut -d' ' -f1)')/" $d/PKGBUILD
  chown -R builder $d; (cd $d && sudo -u builder makepkg -sf --noconfirm >/tmp/make.log 2>&1) || { tail -30 /tmp/make.log; fail "makepkg $1"; }
  pacman -Q twindesk-bin >/dev/null 2>&1 && pacman -R --noconfirm twindesk-bin >/dev/null
  pacman -U --noconfirm $d/$1-*.pkg.tar.zst >/dev/null || fail "it isn't installed"
  test -z "$(find /opt/TwinDesk -type f -perm /022 -print -quit)" || fail "files others can write"
  missing=$(for f in /opt/TwinDesk/twindesk /opt/TwinDesk/twindesk-pages /opt/TwinDesk/twindesk-engine $(find /opt/TwinDesk/resources/app/core /opt/TwinDesk/resources/app/linux-helper -type f -perm -1); do ldd "$f" 2>/dev/null | grep 'not found' | sed "s|^|$f: |"; done)
  [ -z "$missing" ] || fail "missing: $missing"
  WEBKIT_DISABLE_COMPOSITING_MODE=1 xvfb-run -a -s "-screen 0 1280x800x24" dbus-run-session -- sh -c 'openbox & exec twindesk' > /tmp/app.log 2>&1 & p=$!
  for i in $(seq 40); do sleep 1; ss -ltnp | grep -q ':47800 .*twindesk-engine' && break; done
  ss -ltnp | grep -q ':47800 .*twindesk-engine' || fail "nothing on its port"
  sleep 4; pgrep -f WebKitWebProcess >/dev/null || fail "no page"
  pkill -x twindesk || true; wait $p 2>/dev/null || true
  cp $d/$1-*.pkg.tar.zst linux/aur/; echo "ok   $1 $VERSION"
done
