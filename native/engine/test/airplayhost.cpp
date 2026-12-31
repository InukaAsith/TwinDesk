// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/airplayhost.cpp for airplayhost.js: a step a line in, what it did out. "real": its own thread and receiver, a sender's side in the test.
#include "../airplayhost.h"
#include "../crypto.h"
#include "hand.h"
#include <iostream>

using namespace td;
using namespace td::airplay;

namespace {
Json said = Json::List{}, env, view;
std::mutex lock; // "real": the page's come from the other thread
void say(Json::List l) { const std::lock_guard<std::mutex> g(lock); said.push(Json(std::move(l))); }
int wins = 0;
struct Fake final : AirPlayHost::Window {
  explicit Fake(const AirPlayHost::Look &k) : id(++wins), on(k.full) { say({"open", id, k.title, k.show, k.taskbar, k.full}); }
  ~Fake() override { say({"destroy", id}); }
  std::function<void(const Json &)> teller() override { return [id = id](const Json &m) { say({"in", id, m}); }; }
  void title(const std::string &s) override { say({"title", id, s}); }
  void show() override { say({"show", id}); }
  void full(bool f) override { on = f, say({"full", id, f}); }
  bool isFull() const override { return on; }
  AirPlayHost::Box bounds() const override { return at; }
  AirPlayHost::Box area() const override { const Json &a = env["area"]; return {a.at(0).num(), a.at(1).num(), a.at(2).num(), a.at(3).num()}; }
  void ratio(double r) override { say({"ratio", id, r}); }
  void contentSize(int w, int h) override { at.w = w, at.h = h + 30, say({"content", id, w, h}); }
  void position(int x, int y) override { at.x = x, at.y = y, say({"position", id, x, y}); }
  const int id;
  bool on;
  AirPlayHost::Box at{100, 50, 420, 890};
};
struct Far final : AirPlayHost::Rx {
  Far(Receiver::Options o, Receiver::Hooks h) : h(std::move(h)) { say({"make", o.name, o.width, o.height}); }
  ~Far() override { say({"gone"}); }
  void start() override { h.change(); }
  void stop() override { say({"stop"}); if (info) over(); }
  void end() override { say({"end"}); if (info) over(); }
  void over() { info.reset(), h.end(), h.change(); }
  void allowMusic(bool on) override { say({"allow", on}); }
  Json view() const override { return Json{{"on", true}, {"error", ""}, {"port", 7000}, {"name", "PC"}, {"session", info ? info->json() : Json()}}; }
  void remote(const Remote &to, const std::string &cmd, std::function<void(bool)> done) override { say({"dacp", to.ip, to.id, to.remote, cmd}), done(cmd != "previtem"); }
  Receiver::Hooks h;
  std::optional<Info> info;
};
AirPlayHost::Hooks hooks() {
  AirPlayHost::Hooks h;
  h.advertise = false;
  h.name = [] { return std::string("PC"); };
  h.opts = [] { const Json &o = env["opts"]; return AirPlayHost::Opts{o["music"].yes(), o["sound"].yes(), o["full"].yes()}; };
  h.pushState = [] { say({"push"}); };
  h.say = [](const std::string &a, const std::string &b) { say({"say", a, b}); };
  h.t = [](const std::string &k, const Json &v) { std::string s = k; if (const size_t at = s.find("{name}"); at != s.npos) s.replace(at, 6, v["name"].s()); return s; };
  h.open = [](const AirPlayHost::Look &k) { return std::make_unique<Fake>(k); };
  h.display = [] { return std::pair(env["screen"].at(0).i(), env["screen"].at(1).i()); };
  h.thumb = [](const std::string &p, std::function<void(const std::string &)> done) { done(p[0] == 'x' ? "" : "url:" + toHex(p)); };
  h.via = [](const std::string &ip) { return std::string(ip == "10.0.0.1" ? "ethernet" : ip == "10.0.0.2" ? "wifi" : ""); };
  h.log = [](const std::string &s) { if (env["log"].yes()) say({"log", s}); };
  return h;
}
void out(const Json &v) {
  const std::lock_guard<std::mutex> g(lock);
  std::cout << Json{{"said", said}, {"view", v}}.text() << std::endl;
  said = Json::List{};
}
void step(AirPlayHost &a, const Json &m) {
  const Json &op = m.at(0), &x = m.at(1), &y = m.at(2);
  if (op.is("set")) a.set(x.yes());
  else if (op.is("end")) a.end();
  else if (op.is("ctl")) a.ctl(x.s(), [](bool ok) { say({"ctl", ok}); });
  else if (op.is("options")) a.options();
  else if (op.is("ready")) a.ready();
  else if (op.is("control")) a.control(x.s());
  else if (op.is("size")) a.size(x.num(), y.num());
  else if (op.is("wentFull")) a.wentFull(x.yes());
  else if (op.is("key")) say({"key", a.key(x.s())});
  else if (op.is("closed")) a.closed();
}
int real(const std::string &dir) {
  Loop loop;
  auto a = std::make_unique<AirPlayHost>(loop, dir, hooks());
  std::thread in([&] {
    std::string s;
    while (std::getline(std::cin, s)) loop.post([&, s] {
      Json m;
      Json::parse(s, m);
      if (m.at(0).is("env")) env = m.at(1);
      else step(*a, m);
      out(a->view());
    });
    loop.post([&] { a.reset(), loop.stop(); });
  });
  loop.run(), in.join();
  return 0;
}
} // namespace

int main(int argc, char **argv) {
  if (argc > 1) return real(argv[1]);
  Hand clock;
  std::unique_ptr<AirPlayHost> a;
  Far *far = nullptr;
  std::string line;
  while (std::getline(std::cin, line)) {
    Json m;
    if (!Json::parse(line, m)) continue;
    const Json &op = m.at(0), &x = m.at(1);
    if (op.is("new")) {
      a.reset(), said = Json::List{}, wins = 0, far = nullptr, clock.at = 1000000;
      AirPlayHost::Lanes l;
      l.there = l.here = [](std::function<void()> fn) { fn(); };
      l.make = [&](Receiver::Options o, Receiver::Hooks h) { auto f = std::make_unique<Far>(std::move(o), std::move(h)); far = f.get(); return f; };
      a = std::make_unique<AirPlayHost>(clock, "/x", hooks(), std::move(l));
      continue;
    }
    if (op.is("env")) env = x, a->options();
    else if (op.is("pass")) clock.pass(x.i());
    else if (op.is("rx")) {
      const Json &e = x.at(0);
      const Receiver::Hooks &h = far->h;
      if (e.is("session")) {
        if (far->info) far->over();
        far->info = Info{x.at(1).s(), x.at(2).s(), "iPhone", x.at(3).s(), 5, x.at(4).yes()}, h.session(*far->info), h.change();
      } else if (e.is("config")) h.config(unhex(x.at(1).s()), "avc1.x", x.at(2).i(), x.at(3).i());
      else if (e.is("frame")) h.frame(unhex(x.at(1).s()), x.at(2).yes());
      else if (e.is("audio")) h.audio(x.at(1).i(), 352, unhex(x.at(2).s()), x.at(3).i());
      else if (e.is("volume")) h.volume(x.at(1).num());
      else if (e.is("meta")) h.meta({x.at(1).s(), x.at(2).s(), x.at(3).s()});
      else if (e.is("art")) h.art(unhex(x.at(1).s()), "image/jpeg");
      else if (e.is("progress")) h.progress(x.at(1).num(), x.at(2).num());
      else if (e.is("flush")) h.flush();
      else if (e.is("remote")) h.remote({far->info->ip, "ID", "R"});
      else if (e.is("over")) { if (far->info) far->over(); }
    } else step(*a, m);
    out(a->view());
  }
  a.reset();
  return 0;
}
