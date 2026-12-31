// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume behind the same commands as test/rezume.js.
#include "../rezume.h"
#include <deque>
#include <iostream>
using namespace td;
using S = std::string;

struct World final : Clock {
  int64_t at = 1700000000000;
  int counter = 0;
  std::map<std::pair<int64_t, int>, std::function<void()>> timers;
  std::deque<std::function<void()>> soon; // what today's awaits
  Json env, events = Json::List{};
  std::function<void()> changed, held;
  std::map<S, S> ids; // ours are made up: the first is "1"
  std::unique_ptr<ReZume> rz;

  int64_t now() override { return at; }
  int after(int ms, std::function<void()> fn) override { return timers[{at + ms, ++counter}] = std::move(fn), counter; }
  void cancel(int id) override {
    for (auto i = timers.begin(); i != timers.end(); ++i) if (i->first.second == id) return void(timers.erase(i));
  }
  void drain() {
    while (!soon.empty()) {
      const auto fn = std::move(soon.front());
      soon.pop_front(), fn();
    }
  }
  void advance(int ms) {
    const auto end = at + ms;
    while (!timers.empty() && timers.begin()->first.first <= end) {
      auto t = timers.extract(timers.begin());
      at = t.key().first, t.mapped()(), drain();
    }
    at = end;
  }
  S name(const S &id) {
    if (id.size() == 16) return ids.emplace(id, std::to_string(ids.size() + 1)).first->second;
    return id;
  }
  void say(Json::List l) { events.push(std::move(l)); }
  void start() {
    ReZume::Hooks h;
    h.cfg = [this] { return env["cfg"]; };
    h.put = [this](const char *k, const Json &v) { env.ref("cfg").set(k, v); };
    h.save = [this] { say({"save"}); };
    h.send = [this](Json m) {
      if (m["t"].is("rz.offer") || m["t"].is("rz.clear") || m["t"].is("rz.done")) m.set("id", name(m["id"].s()));
      say({"send", m});
    };
    h.peer = [this] { return env["peer"]; };
    h.detect = [this](auto done) { soon.push_back([this, done] { done(env["front"]); }); };
    h.appIcon = [this](const S &app, auto done) { soon.push_back([app, done] { done(app == "noicon" ? "" : "data:image/png;base64,QQ=="); }); };
    h.size = [this](const S &p, auto done) { soon.push_back([p, done] { done(p.find("gone") != p.npos ? -1. : p.find("big") != p.npos ? 3e9 : 5.); }); };
    h.openUrl = [this](const S &u) { say({"url", u}); };
    h.openFile = [this](const S &u) { say({"file", u}); };
    h.openPhoneApp = [this](const S &a, const S &n) { say({"phoneApp", a, n}); };
    h.sendFile = [this](const S &p, const S &b) { return say({"sendFile", p, "rz-" + name(b.substr(3))}), env["sends"].yes(); };
    h.expectFile = [this](const S &b) { say({"expect", b}); };
    auto adb = std::make_shared<ReZume::Adb>();
    adb->front = [this](auto done) { soon.push_back([this, done] { done(env["phoneFront"].s()); }); };
    adb->openUrl = [this](const S &u, auto done) { say({"adbUrl", u}), soon.push_back([this, done] { done(env["sends"].yes()); }); };
    h.adb = [this, adb] { return env["adb"].yes() ? adb.get() : nullptr; };
    h.phoneApps = [this] { return env["apps"]; };
    h.pick = [this](const Json &o, const Json &ways, auto done) { say({"pick", o["name"], ways}), soon.push_back([this, done] { done(env["how"].s()); }); };
    h.position = [this](const S &, auto done) { soon.push_back([done] { done(83); }); };
    h.hold = [this](const S &k, auto fn) { return say({"hold", k}), held = fn, env["holds"].yes(); };
    h.release = [this](const S &k) { say({"release", k}); };
    h.change = [] {};
    h.offer = [this](const Json &o) { o ? say({"offer", o["id"]}) : say({"gone"}); };
    h.opened = [this](const S &t, const S &how) { say({"opened", t, how}); };
    h.log = [](const S &) {};
    if (env["windows"].yes()) {
      h.window = std::make_unique<ReZume::Window>();
      h.window->canSend = [this] { return env["canSend"].yes(); };
      h.window->send = [this](const S &a) { return say({"winSend", a}), env["sends"].yes(); };
      h.window->accept = [this](bool on, auto done) { say({"winAccept", on}), soon.push_back(done); };
      h.window->stop = [this](const S &a) { say({"winStop", a}); };
    }
    if (env["liveHere"].yes()) {
      h.live = std::make_unique<ReZume::Live>();
      h.live->share = [this](const S &p, auto done) { say({"share", p}), soon.push_back([this, done] { env["sends"].yes() ? done(Json{{"port", 1}}, "") : done({}, "no"); }); };
      h.live->mount = [this](const Json &i, auto done) { say({"mount", i}), soon.push_back([this, done] { env["sends"].yes() ? done("/mnt/x", "") : done("", "no"); }); };
      h.live->stop = [this] { say({"liveStop"}); };
    }
    if (env["watch"].yes()) {
      h.watch = std::make_unique<ReZume::Watch>();
      h.watch->start = [this](auto fn, auto ok) { say({"watch"}), changed = fn, soon.push_back([this, ok] { ok(env["holds"].yes()); }); };
      h.watch->stop = [this] { say({"unwatch"}); };
    }
    rz = std::make_unique<ReZume>(*this, std::move(h));
  }
  Json step(const Json &x) {
    events = Json::List{};
    const Json &op = x.at(0), &a = x.at(1), &b = x.at(2);
    if (op.is("start")) env = a, start();
    else if (op.is("env")) for (const auto &[k, v] : a.map()) env.set(k, v);
    else if (op.is("cfg")) { for (const auto &[k, v] : a.map()) env.ref("cfg").set(k, v); rz->apply(); }
    else if (op.is("welcome")) rz->welcome();
    else if (op.is("closed")) rz->closed();
    else if (op.is("msg")) {
      Json m = a;
      for (const auto &[real, n] : ids) if (m["id"].is(n)) m.set("id", real);
      rz->message(m);
    } else if (op.is("take")) rz->take(a.s());
    else if (op.is("dismiss")) rz->dismiss();
    else if (op.is("push")) rz->push();
    else if (op.is("front")) rz->front();
    else if (op.is("allow")) rz->allow(a.s(), b.s(), x.at(3).yes());
    else if (op.is("forget")) rz->forget(a.s(), b.s());
    else if (op.is("received")) rz->received(a);
    else if (op.is("changed")) { if (changed) changed(); }
    else if (op.is("shutdown")) rz->shutdown();
    else if (op.is("advance")) advance(a.i());
    else std::abort();
    drain();
    const Json v = rz->view();
    drain();
    return Json::List{events, v};
  }
};
int main() {
  std::unique_ptr<World> w;
  std::string line;
  while (std::getline(std::cin, line)) {
    Json x;
    if (!Json::parse(line, x)) return 1;
    if (x.at(0).is("start")) w = std::make_unique<World>();
    std::cout << w->step(x).text() << '\n';
  }
}
