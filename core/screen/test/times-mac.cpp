// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../framegen.h"
#include <iostream>
int main() {
  td::FrameTimes times;
  double now;
  int frame;
  while (std::cin >> now >> frame) {
    if (frame) times.came(now);
    auto s = times.refresh(now);
    std::cout << s.what << ' ' << s.at << '\n';
  }
}
