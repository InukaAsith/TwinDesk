// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// appmacdock.h, asked by appmacdock.js: appmacdock-test <home> <stub>, one JSON a line in and out.
#include "../appmacdock.h"
#include <condition_variable>
#include <cstdio>
#include <iostream>

using namespace td;
int main(int argc, char **argv) {
  if (argc < 3) return 2;
  mac::Dock::Options o;
  o.stub = argv[2], o.home = argv[1];
  const mac::Dock::Files f(o);
  for (std::string line; std::getline(std::cin, line);) {
    Json m, out;
    if (!Json::parse(line, m)) return 2;
    const std::string &op = m["op"].s();
    const mac::Dock::App a{m["id"].s(), m["name"].s(), m["icon"].s()};
    if (op == "bundle") out = f.bundle(a, m["keep"].yes());
    else if (op == "sweep") out = f.sweep({});
    else if (op == "services") out = mac::services(argv[1]);
    else if (op == "url") out = mac::Dock::url(m["dir"].s());
    else if (op == "paths") { out = Json::List{}; for (const std::string &p : mac::Dock::paths(m["text"].s())) out.push(p); }
    else if (op == "link") {
      const mac::Opened l = mac::link(m["url"].s());
      out = Json{{"what", l.what}, {"value", l.value}, {"paths", Json::List{}}};
      for (const std::string &p : l.paths) out.ref("paths").push(p);
    } else if (op == "run") { // an icon that runs: what it says, its menu, and its end
      Loop loop;
      std::string said;
      o.log = [&](const std::string &s) { said += s + ";"; };
      auto d = std::make_unique<mac::Dock>(loop, o);
      std::map<std::string, mac::Dock::Icon> icons;
      icons["k"] = {a, {"One", "Two"}, [&](const std::string &what, int n) {
        said += what + std::to_string(n) + ";";
        if (what != "quit") return;
        d->show("g", {});
        loop.after(1500, [&] { loop.stop(); });
      }};
      d->show("g", icons);
      loop.after(10000, [&] { said += "late", loop.stop(); });
      loop.run();
      d.reset();
      out = said;
    }
    printf("%s\n", out.text().c_str());
    fflush(stdout);
  }
}
