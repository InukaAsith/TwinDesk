// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// desktopapps.cpp and deckhost.cpp for desktopapps.js: a question on stdin, an answer on stdout.
#include "../deckhost.h"
#include "../desktopapps.h"
#include "../js.h"
#include "../png.h"
#include <iostream>
using namespace td;

int main() {
  for (std::string line; std::getline(std::cin, line);) {
    Json q, o;
    if (!Json::parse(line, q)) return 2;
    const std::string &op = q.at(0).s();
    if (op == "env") q.at(2).kind() == Json::String ? setenv(q.at(1).s().c_str(), q.at(2).s().c_str(), 1) : unsetenv(q.at(1).s().c_str());
    else if (op == "list") o = desktopapps::list();
    else if (op == "argv") {
      const auto a = desktopapps::argv(q.at(1).s(), q.at(2));
      o = Json::List(a.begin(), a.end());
    } else if (op == "file") o = desktopapps::iconFile(q.at(1).s());
    else if (op == "launch") {
      const std::string why = desktopapps::launch(q.at(1), &o);
      if (!why.empty()) o = why;
    } else if (op == "icon") {
      const std::string s = desktopapps::icon(q.at(1), unsigned(q.at(2).i()));
      const auto b = s.empty() ? nullptr : png::open(js::unbase64(s.substr(s.find(',') + 1)));
      if (b) o = Json::List{int(b->w), int(b->h), js::base64(b->px)};
    } else if (op == "host") {
      const auto [idle, all] = host::cpu();
      o = Json::List{idle, all, host::load(), host::ram(), host::which(q.at(1).s()), host::there(q.at(2).s()), host::thermal()};
    } else if (op == "run") { // one tool
      Loop loop;
      host::Tools t(loop);
      std::vector<std::string> c;
      for (const Json &x : q.at(1).list()) c.push_back(x.s());
      t.run(c, q.at(2).i(), [&](const std::string &why, const std::string &out) { o = Json::List{why, out}, loop.stop(); });
      loop.run();
    } else return 4;
    std::cout << o.text() << std::endl;
  }
}
