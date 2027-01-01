// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// decksys.cpp behind deck-sys.js's words: a script on stdin; what it asks the helper, runs and answers on stdout.
#include "../decksys.h"
#include <iostream>
#include <map>
using namespace td;

int main() {
  Json log, zones, tools, cpu, apps, load, ram, there;
  int64_t clock = 0;
  int next = 0, calls = 0;
  bool helper = true;
  std::map<std::pair<int64_t, int>, std::function<void()>> timers;
  std::map<int, DeckSys::Reply> asked;
  std::unique_ptr<DeckSystem> sys;
  const auto say = [&](Json::List l) { log.push(std::move(l)); };
  const auto ask = [&](const char *how, Json what, Json args, int ms, DeckSys::Reply r) { say({how, ++calls, std::move(what), std::move(args), ms}), asked[calls] = std::move(r); };
  for (std::string line; std::getline(std::cin, line);) {
    Json q;
    if (!Json::parse(line, q)) return 2;
    const std::string &op = q.at(0).s();
    const Json &a = q.at(1), &b = q.at(2);
    log = Json::List{};
    if (op == "new") {
      if (a.at(1).yes()) for (auto &[k, r] : asked) r("", "late"); // half of the time they come first
      sys.reset();
      const auto gone = std::exchange(asked, {});
      for (auto &[k, r] : gone) r("", Json());
      for (auto &[k, f] : std::exchange(timers, {})) f();
      calls = next = 0, clock = 1790000000000, helper = true, log = Json::List{};
      zones = b["zones"], tools = b["tools"], cpu = b["cpu"], apps = b["apps"], load = b["load"], ram = b["ram"], there = b["there"];
      DeckSystem::Hooks h;
      h.platform = a.at(0).s(), h.x11 = b["x11"].yes();
      h.request = [&](const char *cmd, Json args, int ms, DeckSys::Reply r) { ask("ask", cmd, std::move(args), ms, std::move(r)); };
      h.press = [&](const std::vector<std::string> &c) {
        Json::List l(c.begin(), c.end());
        return helper ? say({"press", std::move(l)}), true : false;
      };
      h.run = [&](const std::vector<std::string> &c, int ms, DeckSys::Reply r) { ask("run", c[0], Json::List(c.begin() + 1, c.end()), ms, std::move(r)); };
      h.which = [&](const std::string &t) { return tools.has(t.c_str()); };
      h.apps = [&](DeckSys::Reply r) { say({"apps"}), r("", apps); };
      h.launch = [&](const Json &e) -> std::string { return say({"launch", e}), e["bad"].yes() ? "No command to run" : ""; };
      h.openUrl = [&](const std::string &u, DeckSys::Reply r) { ask("url", u, Json(), 0, std::move(r)); };
      h.openPath = [&](const std::string &u, DeckSys::Reply r) { ask("path", u, Json(), 0, std::move(r)); };
      h.there = [&](const std::string &p) { return there[p.c_str()].i(); };
      h.displays = [] { return Json(); };
      h.now = [&] { return clock; };
      h.after = [&](int ms, std::function<void()> f) { return timers[{clock + ms, ++next}] = std::move(f), next; };
      h.thermal = [&] { return !zones.list().empty(); };
      h.zones = [&](auto then) {
        std::vector<std::pair<std::string, double>> l;
        for (const Json &z : zones.list()) l.emplace_back(z.at(0).s(), z.at(1).num());
        then(l);
      };
      h.cpu = [&] { return std::pair<double, double>(cpu.at(0).num(), cpu.at(1).num()); };
      h.load = [&] { return load.num(); };
      h.ram = [&] { return ram.num(); };
      sys = std::make_unique<DeckSystem>(h);
    } else if (op == "call") sys->ask(a.s().c_str(), b, [&, n = q.at(3)](const std::string &why, const Json &v) { say({"answer", n, why, why.empty() ? v : Json()}); });
    else if (op == "answer") {
      const auto f = asked.find(a.i());
      if (f == asked.end()) say({"never asked", a});
      else {
        const DeckSys::Reply r = std::move(f->second);
        asked.erase(f), r(b.s(), q.at(3));
      }
    } else if (op == "tick") {
      const int64_t to = clock + a.i();
      while (!timers.empty() && timers.begin()->first.first <= to) {
        const auto f = std::move(timers.begin()->second);
        clock = timers.begin()->first.first, timers.erase(timers.begin()), f();
      }
      clock = to;
    } else if (op == "caps") say({"caps", sys->caps()});
    else if (op == "tools") tools = a;
    else if (op == "cpu") cpu = a;
    else if (op == "helper") helper = a.yes();
    else if (op == "perf") say({"perf", sys->perf(a)});
    else if (op == "winKeys") {
      const auto k = sys->winKeys(a.s());
      say({"keys", k.empty() ? Json() : Json(Json::List(k.begin(), k.end()))});
    } else return 4;
    std::cout << log.text() << '\n';
  }
}
