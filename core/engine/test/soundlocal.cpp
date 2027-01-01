// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// soundlocal.cpp behind soundlocal.js's words: a script on stdin, what it asks for and says on stdout.
#include "../soundlocal.h"
#include <deque>
#include <iostream>

using namespace td;

int main() {
  std::unique_ptr<SoundLocal> s;
  Json e;
  std::deque<std::function<void()>> later;
  const auto say = [](Json::List m) { std::cout << Json(std::move(m)).text() << "\n"; };
  for (std::string l; std::getline(std::cin, l);) {
    Json o;
    if (!Json::parse(l, o)) return 1;
    const std::string &op = o["op"].s();
    std::cout << l << "\n";
    if (op == "new") {
      e = o["e"];
      SoundLocal::Hooks h;
      h.later = [&](std::function<void()> f) { later.push_back(std::move(f)); };
      if (o["linux"].yes()) h.pactl = [&](const std::vector<std::string> &a, SoundLocal::Done done) {
        const bool set = a[0] == "set-sink-volume";
        if (set) say({"pactl", a[0], a[1], a[2]});
        const std::string what = set ? "set" : a[0] == "list" ? "sinks" : "def";
        later.push_back([&, what, done] { done(e[what].kind() == Json::String, e[what].s()); });
      };
      else {
        h.request = [&](const char *cmd, Json args, int, std::function<void(bool, const Json &)> done) {
          say({"request", cmd, args.kind() == Json::Null ? Json(std::initializer_list<std::pair<std::string, Json>>{}) : args});
          const std::string c = cmd;
          later.push_back([&, c, done] { const Json r = e[c]; done(r.kind() == Json::Object, r); });
        };
        h.send = [&](const char *cmd, Json args) { say({"send", cmd, args}); };
      }
      s = std::make_unique<SoundLocal>(h);
    } else if (op == "set") e = o["e"];
    else if (op == "volume") s->volume(o["level"], [&](const Json &r) { say({"volume", r}); });
    else if (op == "acquire") s->acquire([](bool, const std::string &) {});
    else if (op == "release") s->release();
    else if (op == "mute") s->setMute(o["on"].yes());
    else if (op == "quit") s->shutdown();
    else return 2;
    while (!later.empty()) {
      const auto f = std::move(later.front());
      later.pop_front();
      f();
    }
  }
  return 0;
}
