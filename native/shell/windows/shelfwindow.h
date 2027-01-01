// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Shelf's window (../shelf.h): what the engine says of it (native/engine/fileshelf.h) comes to on().
#pragma once
#include "shell.h"

namespace td {

// Files dragged from a window, until they're let go: other windows and the engine go on meanwhile. at: where the icon has the pointer.
void dragFiles(const std::vector<std::string> &files, const Picture &icon, POINT at);

class ShelfWindow : public std::enable_shared_from_this<ShelfWindow> {
public:
  ShelfWindow(Shell &s, const Json &m);
  ~ShelfWindow();
  ShelfWindow(const ShelfWindow &) = delete;
  void on(const std::string &op, const Json &m); // it may be gone from the shell's list when this returns
  HWND hwnd() const;
  void cover(bool on) { SetWindowDisplayAffinity(hwnd(), on ? 0x11 /* WDA_EXCLUDEFROMCAPTURE */ : WDA_NONE); } // left out of screen shares

private:
  struct Data;
  std::shared_ptr<Data> d_;
};

} // namespace td
