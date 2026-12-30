// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's own clipboard, for clip.h. One file for each system: board_mac.mm; Linux's in board_linux.h.
#pragma once
#include "clip.h"
#include "loop.h"

namespace td {

// copied: another program put something on it, told while the clipboard is watched. It works on a thread of its own
// (apart.h); it's asked, and answers, on the loop's. log: a line for the log.
std::unique_ptr<Board> systemBoard(Loop &loop, std::function<void(const Clip::Copy &)> copied, std::function<void(std::string)> log = {});

} // namespace td
