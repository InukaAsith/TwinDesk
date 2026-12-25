#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
proto=${PLASMA_WAYLAND_PROTOCOLS:-/usr/share/plasma-wayland-protocols}
for name in zkde-screencast-unstable-v1 keystate; do
  wayland-scanner client-header "$proto/$name.xml" "$tmp/$name.h"
  wayland-scanner private-code "$proto/$name.xml" "$tmp/$name.c"
done
cc -std=gnu11 -Wall -Wextra -Werror -O2 -I"$tmp" capture.c node.c "$tmp"/*.c \
  $(pkg-config --cflags --libs libpipewire-0.3 wayland-client gstreamer-video-1.0 gstreamer-app-1.0) -o "$tmp/kde-capture"
install -m755 "$tmp/kde-capture" ./kde-capture
