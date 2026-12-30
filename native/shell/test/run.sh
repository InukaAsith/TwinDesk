#!/bin/sh
# The shell's test on a display of its own; ASAN=1: with the address, leak and undefined-behaviour checkers.
cd "$(dirname "$0")/.."
B=twindesk-shell
if [ "$ASAN" ]; then
  B=twindesk-shell-asan
  CXXFLAGS="-O1 -g -fsanitize=address,undefined -fno-omit-frame-pointer" OUT=$B ./build-linux.sh || exit 1
  # GTK, fontconfig and the graphics driver keep things to the end; ours are all in td::
  export ASAN_OPTIONS=detect_leaks=1 LSAN_OPTIONS="suppressions=$PWD/test/leaks.txt:print_suppressions=0" UBSAN_OPTIONS=halt_on_error=1 G_SLICE=always-malloc
fi
H=$(mktemp -d)
HOME=$H XDG_CONFIG_HOME=$H/.config XDG_CACHE_HOME=$H/.cache XDG_RUNTIME_DIR=$H GDK_BACKEND=x11 \
  timeout ${LIMIT:-100} xvfb-run -a -s '-screen 0 1280x800x24' dbus-run-session -- out/$B --app=test "$@" >$H/log 2>&1
R=$?
# The desktop's own services say much here.
grep -vE 'dbus-daemon|portal|dbind|DRI3|libEGL|max threads|^$' $H/log | head -${LINES_:-90}
rm -rf "$H"
exit $R
