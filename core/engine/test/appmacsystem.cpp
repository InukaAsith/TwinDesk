// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// appmacsystem.h for appmacsystem.js: {there, ok, out} on a line, what was run and what came of it on another.
#include "../appmacsystem.h"
#include <iostream>

using namespace td;

int main(int argc, char **) {
#ifdef __APPLE__
  if (argc > 1) return printf("%d\n", mac::consoleUnlocked()), 0;
#else
  (void)argc;
#endif
  for (std::string line; std::getline(std::cin, line);) {
    Json c, ran = Json::List{};
    if (!Json::parse(line, c)) return 1;
    mac::UniversalControl::Hooks h;
    h.there = [&](const std::string &p, std::function<void(bool)> fn) { ran.push(p), fn(c["there"].yes()); };
    h.run = [&](const std::vector<std::string> &l, int ms, std::function<void(bool, const std::string &)> fn) {
      for (const std::string &a : l) ran.push(a);
      ran.push(ms), fn(c["ok"].yes(), c["out"].s());
    };
    mac::UniversalControl::read(h, [&](const Json &v) { std::cout << Json{{"ran", ran}, {"on", v}}.text() << std::endl; });
  }
}
