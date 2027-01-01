// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux's clipboards: X11's (board_x11.cpp), and what a Wayland desktop needs (board_wl.cpp, which has systemBoard).
#pragma once
#include "board.h"

namespace td {

std::unique_ptr<Board> x11Board(Loop &loop); // on the loop's own thread
bool wlClipboardMissing(); // Wayland that needs wl-clipboard, which isn't installed: the Clipboard tab says so

} // namespace td
