// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What's in a plugin's window without a page (../drawing.h): Window (window.h) has the window, this paints it and hears its pointer.
#pragma once
#include "../drawing.h"
#include "shell.h"

namespace td {

class Drawn {
public:
  Drawn(HWND win, std::function<void(Json)> say);
  ~Drawn();
  Drawn(const Drawn &) = delete;
  void on(const std::string &op, const Json &m); // win.draw, win.image, win.measure
  void seen(bool on);
  bool said(UINT m, WPARAM a, LPARAM b, LRESULT &r); // false: not one it has a use for

private:
  struct Data;
  std::unique_ptr<Data> d_;
};

} // namespace td
