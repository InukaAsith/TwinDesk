// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The capture path must not accept part of an ID or substitute a screen token.
#include "../windowcapture.h"
#include <cassert>
#include <iostream>
#include <string>

int main() {
  using namespace td::windowcapture;
  for (const auto bad : {"", "screen:1:0", "window:", "window::0", "window:0:0", "window:-1:0", "window: 1:0", "window:1",
                         "window:1:0x", "window:1x:0", "window:4294967296:0", "window:18446744073709551617:0", "portal:2"})
    assert(!source(bad));
  assert(!portal("portal:12") && !portal("portal:window:") && !portal("portal:window:1a") && portal("portal:window:12"));
  assert(source("window:4294967295:1") == UINT32_MAX);
  assert(fit(0, 10, 0, 0, false).first == 0);
  assert(fit(3840, 2160, 1280, 1080, false) == std::make_pair(1280,720));
  assert(fit(25, 41, 1280, 1080, true) == std::make_pair(192,320));
  for (unsigned i = 1; i <= 10000; ++i) {
    const auto s = "window:" + std::to_string(i) + ":0";
    assert(source(s) == i && !source(s + "a"));
    const auto [w,h] = fit(i, i*3, 1920, 1080, false);
    assert(w > 0 && h > 0 && !(w%2) && !(h%2) && w <= 1920 && h <= 1080);
  }
  std::cout << "10000 window IDs and sizes, invalid sources refused\n";
}
