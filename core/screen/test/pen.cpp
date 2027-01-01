// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// pen.js's program: a pen's events a line in, what the viewer says of them out.
#include "../hands.h"
#include <iostream>
#include <sstream>
using namespace td;

int main() {
  std::cout.precision(17);
  for (std::string line; std::getline(std::cin, line);) { // a scene: events by ;
    Hands h;
    h.still = true;
    h.say = [](const Hand &x) {
      if (x.what != Hand::Move && x.what != Hand::Down && x.what != Hand::Up) return;
      std::cout << (x.what == Hand::Move ? "mm" : x.what == Hand::Down ? "md" : "mu") << ' ' << x.x << ' ' << x.y << ' ' << x.button << ' ' << x.ink.p << ' ' << x.ink.tx << ' ' << x.ink.ty << ' ' << x.ink.tw << ' ' << x.ink.c << x.ink.er << x.ink.bar << x.ink.out << ';';
    };
    h.on(true);
    const Hands::Box b{1000, 1000, 1920, 960};
    double now = 1000, next = -1;
    std::istringstream all(line);
    for (std::string one; std::getline(all, one, ';');) {
      std::istringstream in(one);
      std::string what;
      double wait;
      int which = -1, n = 0;
      in >> what >> wait >> which >> n;
      std::vector<PenSample> l(static_cast<size_t>(n));
      for (auto &s : l) in >> s.ms >> s.x >> s.y >> s.p >> s.tx >> s.ty >> s.tw >> s.buttons;
      for (const double to = now + wait; next >= 0 && now + next <= to;) now += next, next = h.run(now), wait = to - now;
      now += wait;
      if (what == "down") h.penDown(l.back(), which, b, now);
      else if (what == "up") h.penUp(l.back(), which, b, now);
      else if (what == "move") h.penMove(l, b, now);
      else if (what == "away") h.penAway(now);
      else if (what == "blur") h.focus(false);
      next = h.run(now);
      std::cout << (h.penRecent(now) ? "r;" : "-;");
    }
    std::cout << "\n";
  }
}
