// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// small.js' calls, a JSON line each, answered by a JSON line each.
#include "../clipact.h"
#include "../modules.h"
#include <iostream>

using namespace td;

int main() {
  for (std::string l; std::getline(std::cin, l);) {
    Json o;
    if (!Json::parse(l, o)) return 2;
    Json r;
    if (o["op"].is("act")) {
      const clipact::Act a = clipact::of(o["t"].s());
      if (!a.kind.empty()) r = Json{{"kind", a.kind}, {"url", a.url}};
    } else if (o["op"].is("set")) r = modules::set(o["c"], o["i"].s(), o["on"].yes(), o["was"].yes(), o["gone"].yes());
    else if (o["op"].is("restored")) r = modules::restored(o["c"], o["i"].s());
    else r = modules::view(o["c"], o["a"]);
    std::cout << r.text() << "\n";
  }
}
