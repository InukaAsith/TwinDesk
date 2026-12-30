// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// remoteinput.cpp for remoteinput.js: a line {on, swap, rect, m | release} in, what the helper was told out.
#include "../remoteinput.h"
#include <iostream>

using namespace td;

int main() {
  bool on = true, swap = false;
  Json::List said;
  RemoteInput r({[&] { return on; }, [&] { return swap; }, [&](const std::string &c, const Json &a) { said.push_back(Json::List{c, a}); }});
  for (std::string l; std::getline(std::cin, l);) {
    Json o;
    if (!Json::parse(l, o)) return 1;
    on = o["on"].yes(), swap = o["swap"].yes(), said.clear();
    const Json &q = o["rect"];
    auto w = r.screen(q["x"].num(), q["y"].num(), q["width"].num(), q["height"].num());
    if (o["plain"].yes()) w.pen = nullptr, w.touch = nullptr, w.before = [&] { said.push_back(Json::List{"before"}); };
    if (o["release"].yes()) r.release();
    else r.handle(o["m"], w, o["force"].yes());
    std::cout << Json(said).text() << "\n";
  }
}
