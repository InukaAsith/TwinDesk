// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// devctl, devlocal and perf in the made-up world of devctl.js: an op a line in, what was sent, run and said out. With "real": the system's own
// programs, started and stopped.
#include "../devlocal.h"
#include "../perf.h"
#include <cmath>
#include <fstream>
#include <iostream>
#ifndef _WIN32
#include <csignal>
#include <unistd.h>
#endif

using namespace td;

namespace {

struct World final : Clock {
  struct Timer { int64_t at; int id; std::function<void()> fn; };
  int64_t time = 0;
  int next = 0;
  std::vector<Timer> timers;
  Json said = Json::List{}, env;
  std::vector<DevLocal::Ran> runs;
  std::vector<std::function<void(bool)>> shells;
  std::vector<std::function<void()>> rings;
  std::unique_ptr<DevLocal> local;
  std::unique_ptr<Perf> perf;
  std::unique_ptr<DevCtl> solo;
  std::unique_ptr<DevCtlSet> set;

  int64_t now() override { return time; }
  int after(int ms, std::function<void()> fn) override { return timers.push_back({time + ms, ++next, std::move(fn)}), next; }
  void cancel(int id) override { timers.erase(std::remove_if(timers.begin(), timers.end(), [&](const Timer &t) { return t.id == id; }), timers.end()); }
  void pass(int ms) {
    for (const int64_t end = time + ms;;) {
      const auto t = std::min_element(timers.begin(), timers.end(), [](const Timer &a, const Timer &b) { return a.at != b.at ? a.at < b.at : a.id < b.id; });
      if (t == timers.end() || t->at > end) return void(time = end);
      time = t->at;
      const auto fn = std::move(t->fn);
      timers.erase(t);
      fn();
    }
  }
  std::optional<DevCtl::Peer> peer(const std::string &id) const {
    const Json &p = env["peers"][id];
    return p["up"].yes() ? std::optional<DevCtl::Peer>({id, p["name"].s(), p["os"].s()}) : std::nullopt;
  }
  DevCtl::Shell adb() {
    if (!env["adb"].yes()) return {};
    return [this](const std::string &line, int ms, std::function<void(bool)> done) { said.push(Json::List{"adb", line, ms}), shells.push_back(std::move(done)); };
  }

  void begin(const Json &m) {
    solo.reset(), set.reset(), perf.reset(), local.reset();
    timers.clear(), runs.clear(), shells.clear(), rings.clear(), said = Json::List{};
    setenv("XDG_CURRENT_DESKTOP", m["desktop"].c(), 1), setenv("SystemRoot", "/win", 1);
    DevLocal::System s;
    s.platform = m["platform"].s(), s.root = m["root"].s();
    s.which = [this](const std::string &t) { return env["tools"][t].yes(); };
    s.run = [this](const std::vector<std::string> &c, int ms, DevLocal::Ran done) {
      Json::List l;
      for (const auto &a : c) l.push_back(a);
      said.push(Json::List{"run", std::move(l), ms}), runs.push_back(std::move(done));
    };
    s.ring = [this](const std::vector<std::string> &c, std::function<void()> gone) -> std::function<void()> {
      Json::List l;
      for (const auto &a : c) l.push_back(a);
      said.push(Json::List{"spawn", std::move(l)}), rings.push_back(std::move(gone));
      return [this, n = rings.size() - 1] { said.push(Json::List{"kill", n}); };
    };
    s.note = [this](const Json &n) { said.push(Json::List{"note", n}); };
    local = std::make_unique<DevLocal>(*this, std::move(s));
    Perf::Hooks p;
    p.memTotal = m["memTotal"].num();
    p.look = [this](const std::function<void(Perf::Look)> &done) {
      const Json &l = env["look"];
      done({l["idle"].num(), l["all"].num(), l["net"] ? std::optional<Perf::Net>({l["net"]["down"].num(), l["net"]["up"].num()}) : std::nullopt});
    };
    p.levels = [this](const std::function<void(Perf::Levels)> &done) {
      const Json &l = env["levels"], &d = env["disk"];
      done({l["ram"].num(NAN), l["temp"].num(NAN), d ? std::optional(std::pair{d["used"].num(), d["total"].num()}) : std::nullopt});
    };
    p.battery = [this] { return local->batteryKnown(); };
    perf = std::make_unique<Perf>(*this, std::move(p));
    const auto ask = [this](std::function<void(Json)> done) { perf->get(std::move(done)); };
    const auto old = [this](const DevCtl::Outdated &o) { said.push(Json::List{"outdated", Json{{"name", o.name}, {"version", o.version}, {"missing", o.missing}, {"phone", o.phone}}}); };
    const auto changed = [this] { said.push(Json::List{"change"}); };
    if (m["solo"].yes()) {
      DevCtl::Hooks h;
      h.send = [this](const Json &x) { said.push(Json::List{"send", "a", x}); };
      h.peer = [this] { return peer("a"); };
      h.version = m["version"].s();
      if (m["called"]) h.name = [n = m["called"].s()](const Json &) { return n; };
      if (m["watches"].yes()) h.watching = [this] { return env["watching"].yes(); };
      h.adb = [this] { return adb(); };
      if (m["perf"].yes()) h.perf = ask;
      h.changed = changed, h.outdated = old;
      solo = std::make_unique<DevCtl>(*this, local.get(), std::move(h));
    } else {
      DevCtlSet::Hooks h;
      h.selected = [this] { return env["selected"].s(); };
      h.send = [this](const std::string &id, const Json &x) { said.push(Json::List{"send", id, x}); };
      h.peer = [this](const std::string &id) { return peer(id); };
      h.version = m["version"].s();
      if (m["watches"].yes()) h.watching = [this] { return env["watching"].yes(); };
      h.adb = [this](const std::string &) { return adb(); };
      h.perf = ask, h.changed = changed, h.outdated = old;
      set = std::make_unique<DevCtlSet>(*this, *local, std::move(h));
    }
  }
  Json op(const Json &m) {
    const std::string what = m["op"].s(), id = m["id"].s();
    DevCtl *d = solo ? solo.get() : set ? set->of(id) : nullptr;
    if (what == "begin") begin(m);
    else if (what == "pass") pass(m["ms"].i());
    else if (what == "up") solo ? solo->welcome() : set->welcome(id);
    else if (what == "down") solo ? solo->closed() : set->closed(id);
    else if (what == "message") solo ? solo->message(m["m"]) : set->message(id, m["m"]);
    else if (what == "act") solo ? solo->act(m["c"]) : set->act(m["c"]);
    else if (what == "look") solo ? solo->look() : set->look();
    else if (what == "peek") { if (d) d->peek(); }
    else if (what == "ran") runs[size_t(m["n"].i())](m["ok"].yes(), m["out"].s());
    else if (what == "shell") shells[size_t(m["n"].i())](m["ok"].yes());
    else if (what == "rung") rings[size_t(m["n"].i())]();
    else if (what == "click") local->stopRinging();
    else if (what == "battery") return m["known"].yes() ? local->batteryKnown() : local->batteryNow();
    else if (what == "powerCan") return local->powerCan();
    else if (what == "power") local->power(m["act"].s());
    else if (what == "versions") return Json(Json::List{appinfo::compare(m["a"].s(), m["b"].s()), appinfo::clean(Json{{"v", m["a"]}, {"f", m["f"]}}), appinfo::check(m["a"].s(), appinfo::clean(Json{{"v", m["b"]}, {"f", m["f"]}}), m["phone"].yes())});
    else if (what == "ram") return Json(Perf::linuxRam(m["text"].s()));
    else if (what == "net") {
      const auto n = Perf::linuxNet(m["root"].s());
      return n ? Json{{"down", n->down}, {"up", n->up}} : Json();
    }
    return solo ? solo->view() : set ? set->view() : Json();
  }
};

int real() {
#ifndef _WIN32
  Loop loop;
  const DevLocal::System s = DevLocal::here(loop);
  int left = 5;
  bool bad = false;
  const auto over = [&](bool ok, const char *what) {
    if (!ok) bad = true, std::cout << "FAIL " << what << std::endl;
    if (!--left) loop.stop();
  };
  s.run({"/bin/sh", "-c", "echo; echo ' hi '; exit 3"}, 5000, [&](bool ok, const std::string &out) { over(!ok && out == "hi", "what a failed one said"); });
  s.run({"/bin/sh", "-c", "echo yes"}, 5000, [&](bool ok, const std::string &out) { over(ok && out == "yes", "what one said"); });
  s.run({"no-such-program-here"}, 5000, [&](bool ok, const std::string &out) { over(!ok && out.empty(), "one that isn't there"); });
  s.ring({"/bin/sh", "-c", "exit 0"}, [&] { over(true, ""); });
  const std::string file = "out/devctl-ring." + std::to_string(::getpid());
  const auto stop = s.ring({"/bin/sh", "-c", "(while :; do echo x >> " + file + "; sleep 0.02; done) & wait"}, [&] { over(false, "told it ended by itself"); });
  const auto size = [&] { std::error_code e; const auto n = std::filesystem::file_size(file, e); return e ? 0 : n; };
  std::function<void(int)> look = [&](int tries) {
    if (size() < 6) return void(loop.after(20, [&look, tries] { look(tries + 1); }));
    stop();
    loop.after(200, [&] { loop.after(300, [&, was = size()] { over(size() == was, "the player goes on"), std::remove(file.c_str()); }); });
  };
  look(0);
  loop.after(20000, [&] { std::cout << "FAIL stuck, " << left << " left" << std::endl, std::_Exit(1); });
  // This computer, read
  Perf p(loop, Perf::here([](const std::function<std::function<void()>()> &job) { job()(); }, nullptr, nullptr));
  left++;
  p.get([&](const Json &v) {
    const auto part = [&](const char *k) { return v[k].num(-1) >= 0 && v[k].num() <= 1; };
#ifdef __APPLE__
    const bool ram = !v.has("ram"); // without the helper
#else
    const bool ram = part("ram");
#endif
    over(part("cpu") && ram && v["memTotal"].num() > 1e8 && v["disk"]["total"].num() >= v["disk"]["used"].num() && v["disk"]["used"].num() > 0, ("how busy it is: " + v.text()).c_str());
  });
  loop.run();
  if (!bad) std::cout << "devctl: programs run and stopped" << std::endl;
  return bad;
#else
  return 0;
#endif
}

} // namespace

int main(int n, char **a) {
  if (n > 1 && std::string(a[1]) == "real") return real();
  World w;
  std::string l;
  while (std::getline(std::cin, l)) {
    Json m;
    if (!Json::parse(l, m)) abort();
    w.env = m["env"], w.time = int64_t(m["now"].num());
    const Json v = w.op(m);
    std::cout << Json(Json::List{std::exchange(w.said, Json::List{}), v}).text() << std::endl;
  }
}
