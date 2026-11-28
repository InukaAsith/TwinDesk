#!/bin/sh
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Builds the iOS control helper: bin/<x64|arm64>/twindesk-ios-control (mac/iosusb.js looks there).
# `build.sh [x64|arm64]`, this machine's architecture when left out. Optional: an app without it shows
# a cabled iPhone's screen without control.
set -e
cd "$(dirname "$0")"
command -v cargo >/dev/null 2>&1 || { echo "note: no cargo: no iOS control helper" >&2; exit 0; }
ARCH=${1:-$(uname -m)}
case "$ARCH" in x86_64|amd64) ARCH=x64 ;; aarch64) ARCH=arm64 ;; esac
case "$(uname -s)-$ARCH" in
  Darwin-x64) T=x86_64-apple-darwin ;;
  Darwin-arm64) T=aarch64-apple-darwin ;;
  Linux-x64) T=x86_64-unknown-linux-gnu ;;
  Linux-arm64) T=aarch64-unknown-linux-gnu ;;
  *) echo "note: no iOS control helper for $(uname -s) $ARCH" >&2; exit 0 ;;
esac
cargo build --release --locked --target "$T"
mkdir -p "bin/$ARCH"
cp "target/$T/release/twindesk-ios-control" "bin/$ARCH/twindesk-ios-control"
echo "ios-control: bin/$ARCH/twindesk-ios-control"
