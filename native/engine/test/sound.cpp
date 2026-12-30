// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// sound.cpp and soundroute.cpp behind sound.js's words: a script on stdin, what they say on stdout.
#include "../sound.h"
#include <deque>
#include <iostream>

using namespace td;

int main() {
  std::unique_ptr<Sound> s;
  Json e, cfg;
  std::deque<Sound::Captured> captures;
  bool timer = false;
  const auto say = [](Json::List m) { std::cout << Json(std::move(m)).text() << "\n"; };
  for (std::string l; std::getline(std::cin, l);) {
    Json o;
    if (!Json::parse(l, o)) return 1;
    const std::string &op = o["op"].s();
    std::cout << l << "\n";
    if (op == "new") {
      e = o["e"], cfg = o["cfg"], captures.clear(), timer = false;
      Sound::Hooks h;
      h.connected = [&] { return e["connected"].yes(); };
      h.send = [&](const Json &m) { say({"send", m}); };
      h.current = [&] { return e["current"]; };
      h.cfg = [&]() -> Json & { return cfg; };
      h.save = [&] { say({"save", cfg}); };
      h.change = [&] { say({"change"}); };
      h.acquire = [&](Sound::Captured f) { say({"acquire"}), captures.push_back(std::move(f)); };
      h.release = [&] { say({"release"}); };
      h.setMute = [&](bool on) { say({"mute", on}); };
      h.open = [&] { say({"open"}); };
      h.close = [&] { say({"close"}); };
      h.toWin = [&](const Json &m) { say({"win", m}); };
      h.soon = [&] { timer = true; };
      h.log = [&](const std::string &t) { say({"log", t}); };
      h.carried = [&] { return e["carried"].yes(); };
      h.ice = [&] { return e["ice"]; };
      if (e["mesh"].yes()) {
        h.id = [&] { return e["id"].s(); };
        h.consent = [&](const std::string &d, const char *dir) { return e["consent"][d + "/" + dir].yes(); };
      }
      s = std::make_unique<Sound>(h);
    } else if (op == "set") for (const auto &x : o["v"].map()) e.set(x.first, x.second);
    else if (op == "cfg") {
      for (const auto &x : o["v"].map()) cfg.set(x.first, x.second);
      s->apply();
    } else if (op == "welcome") s->welcome();
    else if (op == "closed") s->closed(o["name"].s());
    else if (op == "message") s->message(o["m"]);
    else if (op == "out") s->fromWin(o["m"]);
    else if (op == "captured") {
      if (!captures.empty()) {
        const auto f = std::move(captures.front());
        captures.pop_front();
        f(o["ok"].yes(), o["said"].s());
      }
    } else if (op == "time") {
      if (std::exchange(timer, false)) s->idle();
    } else if (op == "speakers") s->setSpeakers(o["list"]);
    else if (op == "route") say({"route", s->setRoute(o["dir"].s(), o["outs"])});
    else return 2;
    say({"view", s->view()});
  }
  return 0;
}
