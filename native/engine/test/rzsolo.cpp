// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../rzsolo.h"
#include <iostream>
using namespace td;
int main() {
  std::string line;
  while (std::getline(std::cin, line)) {
    Json x;
    if (!Json::parse(line, x)) return 1;
    Json p, events, result = Json::List{};
    std::vector<std::string> c;
    int64_t now = 0;
    RzSolo::Hooks h{[&] { return now; },
                    [&] { return c; },
                    [&](auto &id) { return x["devices"][id]; },
                    [&] { return p; },
                    [&](Json v) {
                      p = v;
                      events.push(Json::List{"save", v});
                    },
                    [&](auto &d, auto &m) { events.push(Json::List{d, m}); },
                    [&] { events.push("up"); },
                    [&] { events.push("down"); }};
    if (!x["partner"]) {
      h.get = {};
      h.set = {};
    }
    RzSolo link(h);
    for (auto &s : x["steps"].list()) {
      events = Json::List{};
      now = s["now"].i();
      c.clear();
      for (auto &k : s["c"].list()) c.push_back(k.s());
      auto d = s["d"].s();
      switch (s["a"].i()) {
      case 0:
        link.welcome(d);
        break;
      case 1:
        link.recheck();
        break;
      case 2:
        link.choose(d);
        break;
      case 3:
        link.message(s["m"], d);
        break;
      default:
        link.send(s["m"]);
      }
      result.push(Json::List{events, link.id(), link.blocked(), link.view(), link.peer()});
    }
    std::cout << result.text() << std::endl;
  }
}
