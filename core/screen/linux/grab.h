// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A picture of the screen, from X11 or from PipeWire.
#pragma once
#include "../screen.h"

namespace td {

struct Shot {
  const uint8_t *data = nullptr; // 4 bytes a pixel, B first (rgb: R first)
  int w = 0, h = 0, stride = 0;
  bool rgb = false;
  bool i420 = false, bt709 = true; // three planes instead, one after the other without a gap
  uint64_t at = 0;    // µs, clockUs
  void *own = nullptr; // the grab's
};

class Grab {
public:
  virtual ~Grab() = default;
  // Waits up to `ms` for the screen to change.
  virtual bool changed(int ms) = 0;
  // The screen as it is now. False: nothing to take (error() says if that's for good).
  virtual bool take(Shot &) = 0;
  virtual void done(Shot &) {}
  virtual std::string error() const { return ""; }
  static std::unique_ptr<Grab> x11(const ShareOptions &, std::string &why);
  static std::unique_ptr<Grab> window(const ShareOptions &, std::string &why); // X11's `window`
  static std::unique_ptr<Grab> pipewire(const ShareOptions &, std::string &why);
};

} // namespace td
