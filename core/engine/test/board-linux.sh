#!/bin/sh
# On Linux: board_x11.cpp against Electron's clipboard, on an X server of its own (Xvfb), and board_wl.cpp against
# linux/wlclip.js: on a Wayland compositor of its own (sway, with nothing to see), as on KDE, and without data-control.
# ELECTRON=<path to electron>. Needs xvfb, sway and wl-clipboard.
set -e
cd "$(dirname "$0")/.."
mkdir -p out
cc="${CXX:-c++} -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-missing-field-initializers -fsanitize=address,undefined -fno-sanitize-recover=all"
ids=
for f in loop clip cliprules png board_x11 board_wl test/board; do $cc -c $f.cpp -o "out/$(echo $f | tr / -)-x.o" & ids="$ids $!"; done
for id in $ids; do wait "$id"; done
$cc out/loop-x.o out/clip-x.o out/cliprules-x.o out/png-x.o out/board_x11-x.o out/board_wl-x.o out/test-board-x.o -o out/board-test -lcrypto -lxcb -lpng -lpthread

at=$(mktemp -d); sway=
trap '[ -z "$sway" ] || kill $sway 2>/dev/null; rm -rf "$at"' EXIT
# KDE's: wl-paste refuses to watch, and qdbus6 asks a Klipper that keeps its text in a file.
mkdir "$at/kde" "$at/none" "$at/run"; chmod 700 "$at/run"
printf '#!/bin/sh\n[ "$1" = --watch ] && exit 1\necho "$@" >>"%s/asked"\nexit 1\n' "$at" >"$at/none/wl-paste"
printf '#!/bin/sh\nexit 1\n' >"$at/none/wl-copy"
cp "$at/none/wl-paste" "$at/none/wl-copy" "$at/kde"
cat >"$at/kde/qdbus6" <<Q
#!/bin/sh
[ "\$1 \$2" = "org.kde.klipper /klipper" ] || exit 2
case "\$3" in getClipboardContents) cat "$at/klipper"; echo;; setClipboardContents) printf %s "\$4" >"$at/klipper";; *) exit 2;; esac
Q
chmod +x "$at"/*/wl-* "$at/kde/qdbus6"; : >"$at/klipper"
printf 'xwayland disable\n' >"$at/sway.conf"
XDG_RUNTIME_DIR="$at/run" WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 WLR_RENDERER=pixman sway -c "$at/sway.conf" >"$at/sway.log" 2>&1 & sway=$!
for _ in 1 2 3 4 5 6 7 8 9 10; do w=$(cd "$at/run" && ls | grep -E '^wayland-[0-9]+$' | head -1) && [ -n "$w" ] && break; sleep 0.5; done
[ -n "$w" ] || { cat "$at/sway.log"; exit 1; }

bad=; ids=
env -u WAYLAND_DISPLAY xvfb-run -a node test/board.js out/board-test & ids="$ids $!"
XDG_RUNTIME_DIR="$at/run" WAYLAND_DISPLAY=$w XDG_CURRENT_DESKTOP=sway xvfb-run -a node test/board-wl.js out/board-test wlroots & ids="$ids $!"
PATH="$at/kde:$PATH" WAYLAND_DISPLAY=none XDG_CURRENT_DESKTOP=KDE xvfb-run -a node test/board-wl.js out/board-test kde & ids="$ids $!"
PATH="$at/none:$PATH" WAYLAND_DISPLAY=none XDG_CURRENT_DESKTOP=Some xvfb-run -a node test/board-wl.js out/board-test none & ids="$ids $!"
for id in $ids; do wait "$id" || bad=1; done
[ ! -e "$at/asked" ] || { echo "FAIL wl-paste was asked without data-control:"; cat "$at/asked"; bad=1; }
exit ${bad:-0}
