#!/bin/sh
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# The programs of TwinDesk 4's Linux packages, in the container of Dockerfile; `npm run dist -- native` packs them.
# FFmpeg and x264 go into tdscreen itself: each system has other versions of them, under other names.
set -e
cd "$(dirname "$0")/../.."
FF=7.1.1 NV=12.1.14.0
D=native/screen/out/ffmpeg
if [ ! -e $D/lib/libavcodec.a ]; then
  mkdir -p $D/src $D/nv
  curl -sSfL https://codeload.github.com/FFmpeg/FFmpeg/tar.gz/refs/tags/n$FF | tar xz -C $D/src --strip-components=1
  curl -sSfL https://codeload.github.com/FFmpeg/nv-codec-headers/tar.gz/refs/tags/n$NV | tar xz -C $D/nv --strip-components=1
  make -s -C $D/nv install PREFIX="$PWD/$D" >/dev/null
  (cd $D/src && PKG_CONFIG_PATH="$PWD/../lib/pkgconfig" ./configure --quiet --prefix="$PWD/.." --enable-gpl --enable-pic --disable-autodetect --disable-everything --disable-programs --disable-doc \
    --disable-avformat --disable-avfilter --disable-avdevice --disable-swresample --enable-libx264 --enable-vaapi --enable-ffnvcodec --enable-nvenc \
    --enable-encoder=libx264,h264_vaapi,hevc_vaapi,h264_nvenc,hevc_nvenc --enable-decoder=h264,hevc --enable-hwaccel=h264_vaapi,hevc_vaapi --enable-parser=h264,hevc \
    && make -s -j"$(nproc)" && make -s install)
fi
export PKG_CONFIG_PATH="$PWD/$D/lib/pkgconfig"
# x264 and FFmpeg as archives, with what they need in turn; the rest as the system has it.
export FFMPEG_STATIC="-Wl,-Bstatic $(PKG_CONFIG_PATH="$PWD/$D/lib/pkgconfig" pkg-config --static --libs-only-l libavcodec libswscale libavutil | tr ' ' '\n' | grep -E '^-l(avcodec|avutil|swscale|x264)$' | awk '!s[$0]++' | tr '\n' ' ')-Wl,-Bdynamic -lva -lva-drm -lva-x11 -ldrm -lX11"
export CXXFLAGS="$CXXFLAGS -include stddef.h" # which a newer compiler brings in by itself
sh native/screen/build-linux.sh
sh native/shell/build-linux.sh
sh native/engine/build-linux.sh
[ -n "$TWINDESK_HELPERS_PREBUILT" ] || sh linux-helper/build.sh
TWINDESK_SIGNER_ANY_IPA=1 sh ios-signer/build.sh || echo "note: no iOS signing helper"
sh ios-control/build.sh || echo "note: no iOS control helper"
strip native/screen/out/tdscreen native/screen/out/tdsound native/shell/out/twindesk-shell native/shell/out/twindesk-shell-pages native/engine/out/twindesk-engine native/engine/out/twindesk-fullkvmd native/engine/out/twindesk-machine
