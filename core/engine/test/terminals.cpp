// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// terminals for terminals.js: what the app does, a line in; what it's told, a line out. The files are real, the programs terminals.js's.
#include "../disk.h"
#include "../terminals.h"
#include <iostream>

using namespace td;

namespace {
struct Hands final : Clock { // moves when it's told
  Loop &loop;
  double at = 0;
  int last = 0;
  std::map<int, std::pair<double, std::function<void()>>> timers;
  explicit Hands(Loop &l) : loop(l) {}
  int64_t now() override { return int64_t(at); }
  int after(int ms, std::function<void()> fn) override { return timers[++last] = {at + ms, std::move(fn)}, last; }
  void cancel(int id) override { timers.erase(id); }
  void pass(double ms) {
    at += ms;
    std::vector<std::function<void()>> due;
    for (auto t = timers.begin(); t != timers.end();) if (t->second.first <= at) due.push_back(std::move(t->second.second)), t = timers.erase(t);
      else ++t;
    for (const auto &f : due) f();
  }
};
} // namespace

int main() {
  Loop loop;
  auto disk = std::make_unique<Disk>(loop);
  Hands clock(loop);
  const auto out = [](const Json &j) { std::cout << j.text() << std::endl; };
  std::string l;
  std::getline(std::cin, l);
  Json m, settings, peers, asks, pairs;
  if (!Json::parse(l, m)) return 1;
  settings = m["settings"], clock.at = m["now"].num();
  int going = 0, runs = 0;
  std::map<int, std::function<void(const Json &)>> waiting;
  const auto ask = [&](const char *what, const std::vector<std::string> &c, std::function<void(const Json &)> done) {
    Json a = Json::List{};
    for (const auto &x : c) a.push(x);
    going++, waiting[++runs] = std::move(done);
    out(Json{{what, a}, {"id", runs}});
  };
  TermSystem s;
  s.os = m["os"].s(), s.home = m["home"].s(), s.data = m["data"].s(), s.host = m["host"].s(), s.user = m["user"].s(), s.root = m["root"].s(), s.port = int(m["port"].num()), s.scripts = m["scripts"].s();
  s.away = [&](std::function<std::function<void()>()> job) {
    going++;
    disk->run([&, job = std::move(job)]() -> std::function<void()> { return [&going, after = job()] { going--, after(); }; });
  };
  s.run = [&](const std::vector<std::string> &c, int, const std::function<void(const Firewall::Ran &)> &done) {
    ask("run", c, [done](const Json &r) { done({int(r["code"].num()), r["out"].s(), r["err"].s()}); });
  };
  s.ps = [&](const std::vector<std::string> &c, int, const ps::Done &done) { ask("ps", c, [done](const Json &r) { done(r["why"].s(), r["out"].s()); }); };
  s.alone = [&](const std::vector<std::string> &c) {
    Json a = Json::List{};
    for (const auto &x : c) a.push(x);
    out(Json{{"alone", a}});
    return true;
  };
  Terminals::Hooks h;
  h.id = "self", h.name = m["name"].s(), h.several = m["several"].yes();
  h.settings = [&]() -> const Json & { return settings; };
  h.keep = [&](const char *section, const Json &v) { for (const auto &[k, x] : v.map()) settings.ref(section).set(k, x); };
  h.push = [] {}, h.log = [](const std::string &) {};
  h.send = [&](const std::string &id, const Json &x) { return out(Json{{"sent", Json::List{id, x}}}), true; };
  h.peer = [&](const std::string &id) -> std::optional<Terminals::Peer> {
    for (const auto &p : peers.list()) if (p["id"].is(id) && p["connected"].yes()) return Terminals::Peer{p["name"].s(), p["os"].s(), p["address"].s(), p["ble"].yes(), false};
    return std::nullopt;
  };
  std::string selected;
  h.selected = [&] { return selected; };
  h.connected = [&] {
    std::vector<std::string> o;
    for (const auto &p : peers.list()) if (p["connected"].yes()) o.push_back(p["id"].s());
    return o;
  };
  h.may = [&](const std::string &id, bool o) { return pairs[id][o ? "out" : "in"].yes(); };
  h.asks = [&] { return asks; };
  h.answer = [&](const std::string &id, bool yes) { out(Json{{"answer", Json::List{id, yes}}}); };
  h.peers = [&] { return peers; };
  h.pool = [&] {
    std::vector<clip::PoolPeer> o;
    for (const auto &p : peers.list()) if (p["connected"].yes() && !p["os"].is("android")) o.push_back({p["id"].s(), true, [&, id = p["id"].s()](const Json &x) { return out(Json{{"sent", Json::List{id, x}}}), true; }});
    return o;
  };
  std::unique_ptr<Terminals> t;
  const auto world = [&](const Json &w) { peers = w["peers"], asks = w["asks"], pairs = w["pairs"], selected = w["selected"].s(); };
  world(m["world"]);
  loop.post([&] { t = std::make_unique<Terminals>(clock, s, h); });

  std::function<void(int, Json)> idle = [&](int quiet, const Json &n) { // nothing is on its way any more
    if (going) quiet = 0;
    if (quiet < 3) return void(loop.after(going ? 1 : 0, [&, quiet, n] { idle(quiet + 1, n); }));
    out(Json{{"idle", n}, {"view", t->view()}, {"mesh", t->mesh()}, {"settings", settings}});
  };
  std::thread in([&] {
    while (std::getline(std::cin, l)) {
      auto x = std::make_shared<Json>();
      if (!Json::parse(l, *x)) abort();
      loop.post([&, x] {
        const Json &a = *x;
        const std::string op = a["op"].s(), id = a["id"].s();
        if (a["world"]) world(a["world"]);
        if (op == "ran") {
          const auto f = std::move(waiting[int(a["n"].num())]);
          waiting.erase(int(a["n"].num())), going--, f(a["r"]);
        } else if (op == "idle") idle(0, a["n"]);
        else if (op == "path") setenv("PATH", a["path"].s().c_str(), 1);
        else if (op == "set") {
          for (const auto &[k, v] : a["terminal"].map()) settings.ref("terminal").set(k, v);
          t->apply(a["there"].yes());
        } else if (op == "apply") t->apply();
        else if (op == "welcome") t->welcome(id);
        else if (op == "closed") t->closed(id);
        else if (op == "selected") t->selected(id);
        else if (op == "transport") t->transport(id);
        else if (op == "message") { if (!t->message(a["m"], id)) abort(); }
        else if (op == "forget") t->forget(id);
        else if (op == "act") { if (!t->act(a["name"].s(), a["args"], [&](const Json &r) { out(Json{{"done", r}}); })) abort(); }
        else if (op == "pass") clock.pass(a["ms"].num());
        else if (op == "alias") out(Json{{"done", Json::List{ssh::aliasFor(a["name"].s(), id), ssh::nickname(a["name"].s())}}});
        else abort();
      });
    }
    loop.stop();
  });
  loop.run();
  in.join();
  disk.reset();
  t.reset();
}
