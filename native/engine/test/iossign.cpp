// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/iossign.cpp for iossign.js: a step a line in, what it did and what it shows out. "real <settings> <signer>": the host, with its
// thread, files and a helper that runs.
#include "../iossign.h"
#include "../crypto.h"
#include "hand.h"
#include <deque>
#include <iostream>
#include <thread>

using namespace td;

namespace {
Json said = Json::List{}, cfg, w, session; // w: the world: what the helper would find
std::string vault;
bool late = false; // the vault and the disk answer later
std::deque<std::function<void()>> soon;
void say(Json::List l) { said.push(Json(std::move(l))); }
struct Fake;
Fake *run = nullptr;
struct Fake final : IosSign::Proc {
  Fake(IosSign::Said s, std::function<void()> g) : on(std::move(s)), gone(std::move(g)) {}
  ~Fake() override { *alive = false; if (run == this) run = nullptr, say({"killed"}); }
  void say(const Json &m) override {
    const std::string op = m["op"].s();
    if (run == this) return ::say({"wrote", m});
    if (op == "install") return run = this, ::say({"run", m});
    Json::List l;
    if (op == "info") l = w["info"].list();
    else if (op == "devices") l = {Json{{"ev", "devices"}, {"devices", w["devices"]}}};
    else if (op == "apps") l = {Json{{"ev", "apps"}, {"apps", w["apps"][m["udid"].s()]}}};
    else if (op == "appids") ::say({"appids", m["state"]}), l = w["ids"].list();
    soon.push_back([this, alive = alive, l] {
      if (!*alive) return;
      for (const Json &x : l) on(x);
      const auto g = gone;
      if (*alive) g();
    });
  }
  IosSign::Said on;
  std::function<void()> gone;
  std::shared_ptr<bool> alive = std::make_shared<bool>(true);
};
void then(std::function<void()> fn) { late ? soon.push_back(std::move(fn)) : fn(); }
IosSign::Hooks hooks() {
  IosSign::Hooks h;
  h.current = [] { return session; };
  h.send = [](const Json &m) { say({"send", m}); };
  h.nearby = [] { return w["near"]; };
  h.invite = [](const std::string &id) { say({"invite", id}); };
  h.usbSerials = [] { std::vector<std::string> o; for (const Json &x : w["usb"].list()) o.push_back(x.s()); return o; };
  h.cfg = []() -> const Json & { return cfg; };
  h.setCfg = [](const Json &p) { for (const auto &[k, v] : p.map()) v.kind() == Json::Null ? cfg.erase(k) : cfg.set(k, v); };
  if (!w["noVault"].yes()) {
    h.possible = [](std::function<void(bool)> f) { then([f] { f(true); }); };
    h.exists = [] { return !vault.empty(); };
    h.load = [](std::function<void(const std::string &)> f) { then([f, v = vault] { f(v); }); };
    h.save = [](const std::string &s) { vault = s, say({"vault", s}); };
  }
  h.spawn = [](size_t, IosSign::Said s, std::function<void()> g) -> std::unique_ptr<IosSign::Proc> { return std::make_unique<Fake>(std::move(s), std::move(g)); };
  h.release = [](std::function<void(const std::string &)> f) { soon.push_front([f] { f(w["tag"].s()); }); };
  h.disk = [](const std::function<std::function<void()>()> &job) { const auto t = job(); if (t) then(t); };
  h.changed = [] { say({"change"}); };
  h.expired = [](const Json &x) { say({"expired", x}); };
  h.handed = [] { say({"handed"}); };
  h.log = [](const std::string &s) { say({"log", s}); };
  return h;
}
void settle() { while (!soon.empty()) { const auto f = std::move(soon.front()); soon.pop_front(); f(); } }

void pass(Hand &c, int ms) { // one timer at a time, and what comes of it
  for (const int64_t until = c.at + ms;;) {
    auto n = c.timers.end();
    for (auto i = c.timers.begin(); i != c.timers.end(); ++i) if (i->second.first <= until && (n == c.timers.end() || i->second.first < n->second.first)) n = i;
    if (n == c.timers.end()) return void(c.at = until);
    const auto fn = std::move(n->second.second);
    c.at = n->second.first, c.timers.erase(n);
    fn(), settle();
  }
}

int real(const std::string &settings, const std::string &signer) {
  Loop loop;
  IosSignHost::Hooks h;
  h.current = [] { return session; }, h.send = [](const Json &m) { say({"send", m}); }, h.changed = [] {}, h.log = [](const std::string &s) { say({"log", s}); };
  h.t = [](const std::string &k, const Json &) { return k; }, h.notify = [](const std::string &a, const std::string &b) { say({"notify", a, b}); };
  h.warn = [&](const std::string &m, const std::string &, const std::string &b, std::function<void(bool)> f) { say({"warn", m, b}), loop.post([f] { f(true); }); };
  h.pick = [](const std::function<void(const std::string &)> &f) { f(""); };
  Safe::System s{Safe::Kind::Linux, [](bool) { return std::vector<std::string>{"a password"}; }, {}, {}, {}};
  auto host = std::make_unique<IosSignHost>(loop, settings, signer, [s] { return Safe(s); }, h);
  std::thread in([&] {
    std::string line;
    while (std::getline(std::cin, line)) loop.post([&, line] {
      Json m;
      Json::parse(line, m);
      if (m.at(0).is("session")) session = m.at(1), host->sign().welcome();
      else if (m.at(0).is("msg")) host->sign().message(m.at(1));
      else if (m.at(0).is("act")) host->act(m.at(1));
      std::cout << Json{{"said", std::exchange(said, Json::List{})}, {"view", host->sign().view()}}.text() << std::endl;
    });
    loop.post([&] { host->sign().close(), host.reset(), loop.after(300, [&] { loop.stop(); }); });
  });
  loop.run(), in.join();
  return 0;
}
} // namespace

int main(int argc, char **argv) {
  if (argc > 3) return real(argv[2], argv[3]);
  Hand clock;
  std::unique_ptr<IosSign> a;
  std::string line;
  while (std::getline(std::cin, line)) {
    Json m;
    if (!Json::parse(line, m)) continue;
    const Json &op = m.at(0), &x = m.at(1);
    if (op.is("url")) { const auto u = IosSign::serverUrl(x.s()); std::cout << (u ? Json(*u) : Json()).text() << std::endl; continue; }
    if (op.is("plain")) { std::cout << Json(IosSign::plain(x.s())).text() << std::endl; continue; }
    if (op.is("new")) {
      a.reset(), soon.clear(), run = nullptr, said = Json::List{}, clock.timers.clear();
      cfg = x["cfg"], w = x["world"], session = x["session"], vault = x["vault"].s(), late = x["late"].yes(), clock.at = int64_t(x["at"].num());
      a = std::make_unique<IosSign>(clock, hooks(), x["seed"], x["dir"].s());
    } else if (op.is("world")) w = x;
    else if (op.is("session")) session = x, x ? a->welcome() : a->closed();
    else if (op.is("msg")) a->message(x);
    else if (op.is("act")) a->act(x);
    else if (op.is("ipa")) a->setIpa(x.s());
    else if (op.is("ev")) { if (run) { const auto on = run->on; on(x); } }
    else if (op.is("over")) { if (run) { const auto g = run->gone; g(); } }
    else if (op.is("pass")) pass(clock, x.i());
    clock.pass(0), settle(), a->view(), settle(); // the page asks, and may set the vault's question going
    std::cout << Json{{"said", std::exchange(said, Json::List{})}, {"view", a->view()}, {"cfg", cfg}}.text() << std::endl;
    settle();
  }
  a.reset();
  return 0;
}
