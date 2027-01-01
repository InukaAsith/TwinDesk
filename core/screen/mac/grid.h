// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "../screen.h"
#include <cmath>
namespace td {
inline Rect4 grid(Rect4 area, int n, int of) {
  if (n < 0 || n >= of) return {};
  const int cols = int(std::ceil(std::sqrt(of))), rows = 1 + (of - 1) / cols;
  int w = area.w / cols, h = area.h / rows;
  return {area.x + (n % cols) * w, area.y + (n / cols) * h, w, h};
}
}
