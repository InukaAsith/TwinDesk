// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Shelf's window (../shelf.h): what the engine says of it (native/engine/fileshelf.h) comes to on().
#pragma once
#include "shell.h"

namespace td {

class ShelfWindow {
public:
  ShelfWindow(Shell &s, const Json &m);
  ~ShelfWindow();
  ShelfWindow(const ShelfWindow &) = delete;
  void on(const std::string &op, const Json &m);
  GtkWindow *gtk() const;

private:
  struct Data;
  std::unique_ptr<Data> d_;
};

} // namespace td
