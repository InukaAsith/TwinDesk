// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// enginesview.js's program: a session a line in, state.engines out.
#include "../enginesview.h"
#include <iostream>

using namespace td;

int main() {
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    Json::parse(line, m);
    engines::Session x{m["ble"].yes(), m["address"].s(), std::nullopt, m["tcp"].yes()};
    if (m.has("lane")) x.lane = m["lane"].i();
    std::cout << engines::view(x, m["net"], m["lan"].s(), m["files"], m["engine"].s(), m["screen"]).text() << "\n";
  }
}
