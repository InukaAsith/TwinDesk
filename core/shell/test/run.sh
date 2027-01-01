#!/bin/sh
# The shell's test on a display of its own; ASAN=1: with the address, leak and undefined-behaviour checkers.
cd "$(dirname "$0")/.."
B=twindesk-shell
if [ "$ASAN" ]; then
  B=twindesk-shell-asan
  CXXFLAGS="-O1 -g -fsanitize=address,undefined -fno-omit-frame-pointer" OUT=$B ./build-linux.sh || exit 1
  # GTK, fontconfig and the graphics driver keep things to the end; ours are all in td::
  export ASAN_OPTIONS=detect_leaks=1:exitcode=23 LSAN_OPTIONS="suppressions=$PWD/test/leaks.txt:print_suppressions=0" UBSAN_OPTIONS=halt_on_error=1 G_SLICE=always-malloc
fi
H=$(mktemp -d)
HOME=$H XDG_CONFIG_HOME=$H/.config XDG_CACHE_HOME=$H/.cache XDG_RUNTIME_DIR=$H GDK_BACKEND=x11 \
  timeout ${LIMIT:-100} xvfb-run -a -s '-screen 0 1280x800x24' dbus-run-session -- out/$B --app=test "$@" >$H/log 2>&1
R=$?
# The desktop's own services say much here.
sed '/ERROR: LeakSanitizer/,$d' $H/log | grep -vE 'dbus-daemon|portal|dbind|DRI3|libEGL|max threads|^$' | head -${LINES_:-90}
# Leaks: GTK, fontconfig and the drivers keep things to the end; one with a line of ours in it fails this.
if [ "$ASAN" ]; then
  awk -v RS= '/leak of/ && /linux\/(window|system|shelf)\.cpp|engine\.h|json\.h/ || /ERROR: AddressSanitizer|runtime error/' $H/log > $H/ours
  if [ -s $H/ours ]; then echo "ours:"; head -60 $H/ours; R=1; elif [ $R = 23 ]; then echo "no leaks of ours"; R=0; fi
fi
# Asked to end, as at a logout: the app hears of it and quits by itself.
mkdir "$H/quit" && echo '{"name":"quit","main":"main.js"}' > "$H/quit/package.json"
cat > "$H/quit/main.js" << 'EOF'
const { app } = require('electron');
app.on('will-quit', () => console.log('it quits'));
app.whenReady().then(() => process.kill(process.ppid, 'SIGTERM'));
EOF
HOME=$H XDG_CONFIG_HOME=$H/.config XDG_CACHE_HOME=$H/.cache XDG_RUNTIME_DIR=$H GDK_BACKEND=x11 \
  timeout 20 xvfb-run -a dbus-run-session -- out/$B --app=$H/quit > $H/log 2>&1
C=$?
if grep -q '^it quits' $H/log && { [ $C = 0 ] || [ "$ASAN$C" = 123 ]; }; then echo "ok   asked to end"; else echo "FAIL asked to end ($C)"; tail -20 $H/log; R=1; fi
rm -rf "$H"
exit $R
