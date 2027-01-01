// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What's in a plugin's window without a page (../drawing.h): Window (window.h) has the window, this is the view in it.
#pragma once
#include "../drawing.h"
#include "shell.h"

namespace td {

class Drawn {
public:
  Drawn(NSView *in, std::function<void(Json)> say);
  ~Drawn();
  Drawn(const Drawn &) = delete;
  void on(const std::string &op, const Json &m); // win.draw, win.image, win.measure
  void seen(bool on);

private:
  struct Data;
  std::unique_ptr<Data> d_;
};

} // namespace td
