// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For settings.js: a line in, a line out. ["win", what a file holds] or ["win", settings, section, change].
#include "../settings.h"
#include <iostream>

int main() {
  using namespace td;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return std::cerr << "a bad line\n", 1;
    if (m.at(0).is("mac")) {
      std::cout << settings::mac(m.at(1)).text() << "\n";
      continue;
    }
    const bool win = m.at(0).is("win");
    Json s = settings::normalize(m.at(1), win);
    if (m.list().size() < 3) std::cout << s.text() << "\n";
    else {
      const bool changed = settings::apply(s, m.at(2).s(), m.at(3), win);
      std::cout << Json(Json::List{changed, s}).text() << "\n";
    }
  }
}
