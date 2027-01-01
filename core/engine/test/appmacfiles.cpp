// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../appmacfiles.h"
#include <iostream>
using namespace td;

int main() {
  std::string line;
  while (std::getline(std::cin, line)) {
    Json q, point, answer;
    if (!Json::parse(line, q)) return 1;
    mac::DropTarget::Hooks h;
    h.target = [&] {
      std::vector<ScreenDisplay> l;
      for (const auto &d : q["list"].list()) {
        const auto &b = d["bounds"];
        l.push_back({std::to_string(d["id"].i()), "", b["x"].num(), b["y"].num(), b["width"].num(), b["height"].num(), 1, 0, false, d["primary"].yes()});
      }
      return mac::DropTarget::display(l, q["file"], "2", q["apps"].yes());
    };
    h.folder = [] { return "/received"; };
    h.desktop = "/home/me/Desktop";
    h.window = [&](const Json &p, auto done) { point = p; done(q["window"]); };
    h.finder = [&](auto done) { done(q["finder"].s()); };
    h.exists = [](const std::string &path, auto done) { done(path == "/a,b/é/"); };
    mac::DropTarget::point(h, q["offer"], [&](const std::string &d) { answer = Json::List{point, d}; });
    std::cout << answer.text() << '\n';
  }
}
