// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include <windows.h>

namespace td {

// A program without a window still gets a console nobody sees, and Windows runs a program of 6 MB (conhost) for each. One that's
// ours alone goes; a terminal we were started in stays, and so do pipes and files as our output.
inline void leaveConsole() {
  DWORD all[2];
  if (GetConsoleProcessList(all, 2) == 1) FreeConsole();
}

} // namespace td
