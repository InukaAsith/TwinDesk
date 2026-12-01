#!/usr/bin/env bash
set -euo pipefail
umask 022
archive=$(cd "$(dirname "$0")" && pwd)
[[ $(uname -m) == aarch64 ]] || { echo 'Use a native Ubuntu ARM64 build host.' >&2; exit 1; }
run=$(mktemp -d "$archive/build.XXXXXX")
printf 'Build workspace: %s\n' "$run"
mkdir -p "$run"/{source,node,sysroot}
tar -xzf "$archive/input/twindesk-upstream-693a1ad5.tar.gz" -C "$run/source"
install -m 644 "$archive/changes/"{build,arm64}.js "$run/source/linux/installer/"
install -m 644 "$archive/changes/fetch-adb.js" "$run/source/linux/scripts/"
tar -xf "$archive/input/node-v22.23.5-linux-arm64.tar.xz" -C "$run/node" --strip-components=1
for deb in "$archive"/input/debs/*.deb; do
  dpkg-deb -x "$deb" "$run/sysroot"
done
root="$run/sysroot"
lib="$root/usr/lib/aarch64-linux-gnu"
while IFS= read -r -d '' link; do
  target=$(basename "$(readlink "$link")")
  if [[ -e /usr/lib/aarch64-linux-gnu/$target ]]; then
    ln -sfn "/usr/lib/aarch64-linux-gnu/$target" "$link"
  fi
done < <(find -L "$lib" -maxdepth 1 -type l -print0)
export PATH="$root/usr/bin:$run/node/bin:$PATH"
export PKG_CONFIG_LIBDIR="$lib/pkgconfig:$root/usr/share/pkgconfig:/usr/lib/aarch64-linux-gnu/pkgconfig:/usr/share/pkgconfig"
export PKG_CONFIG_SYSROOT_DIR="$root"
export C_INCLUDE_PATH="$root/usr/include:$root/usr/include/aarch64-linux-gnu"
export LIBRARY_PATH="$lib"
export LD_LIBRARY_PATH="$lib"
export npm_config_cache="$archive/cache/npm"
export XDG_CACHE_HOME="$archive/cache"
export ELECTRON_BUILDER_CACHE="$archive/cache/electron-builder"
export LC_ALL=C TZ=UTC SOURCE_DATE_EPOCH=1794715831
export TWINDESK_APPIMAGE_RUNTIME="$archive/runtime-aarch64"
export TWINDESK_NO_TDFAST=1 TWINDESK_HELPERS_PREBUILT=1

cd "$run/source"
sh linux-helper/build.sh > "$run/helper.log" 2>&1
if command -v cargo >/dev/null 2>&1; then sh ios-control/build.sh > "$run/ios-control.log" 2>&1; fi
file linux-helper/bin/*
cd linux
npm ci --no-audit --no-fund > "$run/npm.log" 2>&1
node node_modules/electron/install.js >> "$run/npm.log" 2>&1
npm run dist > "$run/package.log" 2>&1
cd dist
version=$(python3 -c 'import json; print(json.load(open("../package.json"))["version"])')
sha256sum "TwinDesk-${version}-arm64.deb" "TwinDesk-${version}-arm64.AppImage" | tee "$run/SHA256SUMS"
