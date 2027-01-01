// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// soundmesh.cpp behind soundmesh.js's words: a script on stdin, what each device's Sound says on stdout.
#include "../soundmesh.h"
#include <deque>
#include <iostream>

using namespace td;

int main() {
  std::unique_ptr<SoundMesh> s;
  Json e, cfg;
  std::deque<Sound::Captured> captures;
  std::vector<std::string> timers;
  const auto say = [](Json::List m) { std::cout << Json(std::move(m)).text() << "\n"; };
  const auto device = [](const Json &d) { return SoundMesh::Device{d["id"].s(), d["name"].s(), d["os"].s(), d["connected"].yes()}; };
  for (std::string l; std::getline(std::cin, l);) {
    Json o;
    if (!Json::parse(l, o)) return 1;
    const std::string &op = o["op"].s(), &id = o["id"].s();
    std::cout << l << "\n";
    if (op == "new") {
      s.reset(), captures.clear(), timers.clear();
      e = o["e"], cfg = o["cfg"];
      SoundMesh::Hooks h;
      h.edge = [&](const std::string &id) {
        Sound::Hooks x;
        x.send = [&, id](const Json &m) { say({id, "send", m}); };
        x.save = [&] { say({"save"}); };
        x.change = [&] { say({"change"}); };
        x.acquire = [&](Sound::Captured f) { say({"acquire"}), captures.push_back(std::move(f)); };
        x.release = [&] { say({"release"}); };
        x.setMute = [](bool) {};
        x.open = [&, id] { say({id, "open"}); };
        x.close = [&, id] { say({id, "close"}); };
        x.toWin = [&, id](const Json &m) { say({id, "win", m}); };
        x.soon = [&, id] { timers.erase(std::remove(timers.begin(), timers.end(), id), timers.end()), timers.push_back(id); };
        x.log = [&](const std::string &t) { say({"log", t}); };
        return x;
      };
      h.cfg = [&]() -> Json & { return cfg; };
      h.self = [&] { return device(e["self"]); };
      h.devices = [&] {
        std::vector<SoundMesh::Device> r;
        for (const Json &d : e["devices"].list()) r.push_back(device(d));
        return r;
      };
      h.selected = [&] { return e["selected"].s(); };
      if (e["consent"].kind() == Json::Object) h.consent = [&](const std::string &d, const char *dir) { return e["consent"][d + "/" + dir].yes(); };
      s = std::make_unique<SoundMesh>(h);
    } else if (op == "set") for (const auto &x : o["v"].map()) e.set(x.first, x.second);
    else if (op == "cfg") {
      for (const auto &x : o["v"].map()) cfg.set(x.first, x.second);
      s->apply();
    } else if (op == "up") {
      for (Json &d : e.ref("devices").items()) if (d["id"].is(id)) d.set("connected", true);
      if (Sound *x = s->of(id)) x->welcome();
      s->added(id);
    } else if (op == "down") {
      for (Json &d : e.ref("devices").items()) if (d["id"].is(id)) d.set("connected", false);
      if (Sound *x = s->of(id)) x->closed(o["name"].s());
      s->removed();
    } else if (op == "select") e.set("selected", id), s->changed();
    else if (op == "message") {
      if (Sound *x = s->of(id)) x->message(o["m"]);
    } else if (op == "out") {
      if (Sound *x = s->of(id)) x->fromWin(o["m"]);
    } else if (op == "captured") {
      if (!captures.empty()) {
        const auto f = std::move(captures.front());
        captures.pop_front();
        f(o["ok"].yes(), "TwinDesk-Sound");
      }
    } else if (op == "time") for (const auto &t : std::exchange(timers, {})) s->of(t)->idle();
    else if (op == "speakers") s->setSpeakers(o["list"]);
    else if (op == "route") say({"route", s->setRoute(id, o["dir"].s(), o["outs"])});
    else return 2;
    say({"view", s->view()});
  }
  return 0;
}
