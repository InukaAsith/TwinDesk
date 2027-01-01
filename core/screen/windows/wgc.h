// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A monitor through Windows Graphics Capture, its pointer in the picture. Windows 10 draws a yellow border around it.
#pragma once
#include "win.h"
#include <memory>

namespace td {

class Wgc {
public:
  static bool borderless(); // Windows 11: without that border
  static std::unique_ptr<Wgc> open(ID3D11Device *device, const RECT &monitor, bool cursor); // null: not here, or no such monitor
  virtual ~Wgc() = default;
  // Waits up to `ms` for a new picture, which is copied into `to` (w × h). lost: it gives no more.
  virtual bool next(int ms, ID3D11DeviceContext *context, ID3D11Texture2D *to, int w, int h, bool &lost) = 0;
};

} // namespace td
