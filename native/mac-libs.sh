#!/bin/bash
# The package's OpenSSL, libpng and Opus, static, built here for macOS 13: Homebrew's are made for the builder's own macOS and may ask
# an older one for what it doesn't have. Into native/out/mac-libs/{openssl@3,libpng,opus}; build-mac.sh of engine and screen take them
# from there when MAC_LIBS says so (native/build-app-mac.sh). Built again only when this file changes. Needs cmake and perl.
set -eo pipefail
cd "$(dirname "$0")"
export MACOSX_DEPLOYMENT_TARGET=13.0
out=$PWD/out/mac-libs
want=$(shasum -a 256 mac-libs.sh)
[ "$(cat "$out/made" 2>/dev/null)" = "$want" ] && exit 0
rm -rf "$out"
mkdir -p "$out/src"
cd "$out/src"
get() { # name, address, checksum
  curl -sSfL --retry 3 -o "$1.tgz" "$2"
  echo "$3  $1.tgz" | shasum -a 256 -c - >/dev/null
  mkdir "$1" && tar xzf "$1.tgz" -C "$1" --strip-components 1
}
get openssl https://github.com/openssl/openssl/releases/download/openssl-3.5.10/openssl-3.5.10.tar.gz 809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03
get png https://github.com/pnggroup/libpng/archive/refs/tags/v1.6.59.tar.gz 2540302a1844ad2b2b501977abecfa850f265f97b78f065a712ab4074a89f5b5
get opus https://github.com/xiph/opus/archive/refs/tags/v1.6.1.tar.gz bf0b97ec7a65890b8db90ef94c4d6c18de12584c3085031953a10986f5917745
j=$(getconf _NPROCESSORS_ONLN)
quiet() { "$@" > "$out/log" 2>&1 || { tail -40 "$out/log"; exit 1; }; }
make_() { quiet cmake -S "$1" -B "$1/b" -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$2" -DCMAKE_INSTALL_LIBDIR=lib "${@:3}"; quiet cmake --build "$1/b" -j"$j" --target install; }
make_ png "$out/libpng" -DPNG_SHARED=OFF -DPNG_FRAMEWORK=OFF -DPNG_TESTS=OFF -DPNG_TOOLS=OFF
make_ opus "$out/opus" -DOPUS_BUILD_TESTING=OFF -DOPUS_BUILD_PROGRAMS=OFF
cd openssl
quiet ./Configure no-shared no-tests no-apps no-docs no-module no-legacy --prefix="$out/openssl@3" --libdir=lib --openssldir=/private/etc/ssl
quiet make -j"$j" build_libs
quiet make install_dev
cd "$out"
if newer=$(otool -l */lib/*.a | awk '$1=="minos" && $2+0>13' | sort | uniq -c) && [ -n "$newer" ]; then echo "made for a newer macOS: $newer"; exit 1; fi
rm -rf src log
echo "$want" > made
