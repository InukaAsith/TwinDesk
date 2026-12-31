// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// meshkvm.cpp and kvm.cpp a line at a time for kvm.js and kvm1.js: ["what", …] in, all that came of it out. The clock is
// the test's.
#include "../kvm.h"
#include <iostream>
using namespace td;

struct Fake : Clock {
  int64_t at = 1000000;
  int next = 0;
  std::map<std::pair<int64_t, int>, std::function<void()>> timers;
  std::function<void()> settle;
  int64_t now() override { return at; }
  int after(int ms, std::function<void()> fn) override { return timers[{at + std::max(ms, 1), ++next}] = std::move(fn), next; }
  void cancel(int id) override {
    for (auto x = timers.begin(); x != timers.end(); ++x) if (x->first.second == id) return void(timers.erase(x));
  }
  void pass(int ms) {
    const int64_t to = at + ms;
    while (!timers.empty() && timers.begin()->first.first <= to) {
      at = timers.begin()->first.first;
      const auto fn = std::move(timers.begin()->second);
      timers.erase(timers.begin()), fn(), settle();
    }
    at = to;
  }
};

int main() {
  Fake clock;
  Json log = Json::List{}, env = kNone;
  const auto say = [&](Json::List l) { log.push(Json(std::move(l))); };
  std::vector<std::function<void()>> soon, turn;
  std::vector<std::pair<std::string, std::function<void(bool, const Json &)>>> asked;
  const auto run = [](std::vector<std::function<void()>> &l) {
    while (!l.empty()) {
      const auto now = std::exchange(l, {});
      for (const auto &fn : now) fn();
    }
  };
  clock.settle = [&] { run(soon); };
  const auto among = [&](const char *what, const std::string &id) { return std::any_of(env[what].list().begin(), env[what].list().end(), [&](const Json &x) { return x.is(id); }); };
  const auto mode = [](MeshKvm::Mode m) { return m == MeshKvm::Home ? "home" : m == MeshKvm::Driving ? "driving" : "driven"; };
  std::unique_ptr<LayoutSync> layout;
  std::unique_ptr<MeshKvm> kvm;
  std::unique_ptr<Kvm> one;
  int drags = 0;
  const auto hooks = [&](MeshKvm::Hooks &h) {
    h.send = [&](const std::string &id, const Json &m) { say({"send", id, m}); };
    h.save = [&](const Json &s) { say({"save", s}); };
    h.select = [&](const std::string &id) { say({"select", id}); };
    h.allowed = [&](const std::string &id, bool out) { return !among(out ? "noOut" : "noIn", id); };
    h.busy = [&](const std::string &id, bool on) { say({"busy", id, on}); };
    h.heard = [&](const std::string &id) { return env["heard"][id].num(); };
    h.queued = [&](const std::string &) { return env["queued"].num(); };
    h.bleQueued = [&] { return env["bleQueued"].num(); };
    h.request = [&](const std::string &cmd, Json args, int ms, std::function<void(bool, const Json &)> done) {
      const auto ask = [&, cmd, args, ms, done] { say({"ask", cmd, args, ms}), asked.emplace_back(cmd, done); };
      cmd == "keyLayout" ? soon.push_back(ask) : ask(); // today's asks for it a moment later
    };
    h.helper = [&](const std::string &cmd, Json args) { say({"helper", cmd, args}); };
    h.inject = [&](double x, double y) { say({"move", x, y}); };
    h.phoneOf = [&](const std::string &id) { return id == "phone" && env["bridge"].yes(); };
    h.phoneReady = [&](const std::string &) { return env["ready"].yes(); };
    h.phone = [&](const Json &m, const std::string &id) { say({"phone", m, id}); };
    h.prepare = [&](const std::vector<std::string> &paths, const std::string &) {
      MeshKvm::Drag d;
      for (const std::string &p : paths) if (p != "bad") d.count++;
      d.files = d.count * 2, d.bytes = d.count * 1000;
      if (!d.count) return std::optional<MeshKvm::Drag>();
      d.id = "d" + std::to_string(++drags);
      return std::optional<MeshKvm::Drag>(d);
    };
    h.begin = [&](const MeshKvm::Drag &d) { say({"begin", d.id}); };
    h.unsent = [&](const std::string &id) { say({"unsent", id}); };
    h.takesDrags = [&](const std::string &id) { return !among("noDrags", id); };
    h.dragSides = [&] { return env["dragSides"].yes(); };
    h.carried = [&] {
      MeshKvm::Drag d;
      d.id = env["carried"].s();
      return d;
    };
    h.dragHere = [&] { say({"dragHere"}); };
    h.dragPlaced = [&] { say({"dragPlaced"}); };
    h.dragBack = [&](const std::string &from) { say({"dragBack", from}); };
    h.dragCancel = [&] { say({"dragCancel"}); };
    h.dragDrop = [&] { say({"dragDrop"}); };
    h.dragGone = [&] { say({"dragGone"}); };
    h.blocked = [&](const std::string &side) { return env["blocked"].is(side) || env["blocked"].is("all"); };
    h.fileKeys = [&](const Json &ev) { return ev["code"].is("F13"); };
    h.fileKeysReset = [&] { say({"fileKeysReset"}); };
    h.clipboard = [&] { say({"clip"}); };
    h.moveWindow = [&](const Json &m, const std::string &to) { say({"window", m, to}); };
    h.flick = [&](const Json &m) { say({"flick", m}); };
    h.strip = [&](const Json &m) { say({"strip", m}); };
    h.flash = [&](Side s, bool leaving) { say({"flash", s == NoSide ? Json() : Json(kSides[s]), leaving}); };
    h.releaseInput = [&] { say({"releaseInput"}); };
    h.accel = [] { return Json{{"accelProfile", "flat"}, {"accelSpeed", 0.5}}; };
    h.missionControl = [&](const std::string &x) { say({"mission", x}); };
    h.launcher = [&](std::function<void()> none) { say({"launcher"}), env["noLauncher"].yes() ? none() : void(); };
    h.change = [&] { say({"change"}); };
    h.linked = [&](bool on, bool here, bool ble) { say({"linked", on, here, ble}); };
    h.lock = [&, mode](bool on, MeshKvm::Mode m) { say({"lock", on, mode(m)}); };
    h.where = [&, mode](MeshKvm::Mode m, MeshKvm::Mode was) { say({"where", mode(m), mode(was)}); };
    h.log = [&](const std::string &s) { say({"log", s}); };
  };
  const auto peerOf = [](const Json &a) {
    Kvm::Peer p;
    p.id = a["id"].s(), p.name = a["name"].s(), p.os = a["os"].s(), p.ble = a["ble"].yes(), p.dialled = a["dialled"].yes();
    return p;
  };
  const auto osOf = [](const Json &o) { return o.is("mac") ? MeshKvm::Mac : o.is("windows") ? MeshKvm::Win : MeshKvm::Linux; };
  const auto alone = [&](const Json::List &q) {
    const std::string what = q[0].s();
    const Json none, &a = q.size() > 1 ? q[1] : none, &b = q.size() > 2 ? q[2] : none;
    if (what == "new") {
      env = a["env"];
      Kvm::Options o;
      o.os = osOf(a["os"]), o.settings = a["settings"], o.displays = normalizeDisplays(env["mine"]);
      o.soon = [&](std::function<void()> fn) { soon.push_back(std::move(fn)); };
      o.later = [&](std::function<void()> fn) { turn.push_back(std::move(fn)); };
      o.flickOff = [&] { return env["flickOff"].yes(); };
      o.dockSwipes = env["dock"].yes(), o.gestureKeys = env["gestureKeys"].yes();
      Kvm::Hooks h;
      hooks(h);
      h.forgetDrag = [&](const std::string &id) { say({"forgetDrag", id}); };
      h.arming = [&] { return env["arming"].yes(); };
      h.numbers = [&](const std::string &list) { say({"numbers", list}); };
      one = std::make_unique<Kvm>(clock, std::move(o), std::move(h));
      one->helperReady(false);
    }
    if (what == "up") one->up(peerOf(a));
    if (what == "down") one->down();
    if (what == "ble") one->transport(a.yes());
    if (what == "settings") one->settings(a);
    if (what == "config") one->config();
    if (what == "msg") one->message(a);
    if (what == "ready") one->helperReady();
    if (what == "exit") one->helperExit();
    if (what == "helper") one->helperEvent(a.s(), b);
    if (what == "shared") one->setShared(a.yes());
    if (what == "linked") one->setLinked(a.yes());
    if (what == "locked") one->setLocked(a.yes());
    if (what == "toggle") one->toggleLock();
    if (what == "portals") say({"set", one->setPortals(a, b.s())});
    if (what == "jump") say({"jump", one->jumpTo(a.s(), b)});
    if (what == "home") one->home();
    if (what == "view") say({"view", one->view(), one->peerDrags()});
    if (what == "windowTo") {
      const auto f = one->windowTo(a.s(), b.num(-1));
      say({"windowTo", f ? Json{{"to", f->to}, {"offset", f->offset ? Json(*f->offset) : Json()}, {"displays", f->displays}} : Json()});
    }
    if (what == "flickTo") {
      const auto f = one->flickTo(a.s(), b.num());
      say({"flickTo", f ? *f : Json()});
    }
    if (what == "displays") env.set("mine", a), one->displays(normalizeDisplays(a));
    if (what == "layout") one->setLayout(a.s());
    if (what == "moveTo") one->moveTo(a.s(), b);
    if (what == "identify") one->identify();
    if (what == "dragDone") one->dragDone(a.s());
    if (what == "dragStarted") env.set("arming", false), one->dragStarted();
    if (what == "portalDrag") {
      std::vector<std::string> l;
      for (const Json &p : a.list()) l.push_back(p.s());
      const bool can = one->canPortalDrag(), did = one->portalDrag(l);
      say({"portalDrag", can, did});
    }
    if (what == "shutdown") one->shutdown();
  };
  std::string line;
  while (std::getline(std::cin, line)) {
    Json q;
    if (!Json::parse(line, q)) return 2;
    const std::string what = q.at(0).s();
    const Json &a = q.at(1), &b = q.at(2), &c = q.at(3);
    if (what == "new" ? a["one"].yes() : one != nullptr) alone(q.list());
    else if (what == "new") {
      const Json &o = a;
      env = o["env"];
      LayoutSync::Options l;
      l.self = "pc", l.stored = o["layout"], l.keptDisplays = o["displays"];
      l.peers = [] { return std::vector<clip::PoolPeer>(); };
      l.store = l.keepDisplays = [](const Json &) {};
      l.knownIds = [ids = o["known"]] {
        Ids x;
        for (const Json &i : ids.list()) x.push_back(i.s());
        return x;
      };
      l.myDisplays = [&] { return env["mine"]; };
      l.endsChain = [](const std::string &id) { return id == "phone" || id == "iph" || id == "tab"; };
      l.onChange = [&] { if (kvm) kvm->layoutChanged(); };
      layout = std::make_unique<LayoutSync>(std::move(l));
      MeshKvm::Options k;
      k.os = osOf(o["os"]);
      k.self = "pc", k.settings = o["settings"], k.selected = o["selected"].s();
      k.soon = [&](std::function<void()> fn) { soon.push_back(std::move(fn)); };
      k.later = [&](std::function<void()> fn) { turn.push_back(std::move(fn)); };
      k.flickOff = [&] { return env["flickOff"].yes(); };
      k.dockSwipes = env["dock"].yes(), k.gestureKeys = env["gestureKeys"].yes();
      MeshKvm::Hooks h;
      hooks(h);
      kvm = std::make_unique<MeshKvm>(clock, *layout, std::move(k), std::move(h));
      kvm->helperReady(false);
    }
    if (what == "env") env.set(a.s(), b);
    if (what == "pass") clock.pass(a.i());
    if (what == "turn") run(turn);
    if (what == "answer") for (size_t n = asked.size(); n; n--) { // all asked till now, one after another
      const auto x = std::move(asked.front());
      asked.erase(asked.begin());
      const bool no = std::any_of(a.list().begin(), a.list().end(), [&](const Json &y) { return y.is(x.first); });
      x.second(!no, no ? Json("no") : b[x.first]), run(soon);
    }
    if (kvm) {
      if (what == "up") {
        const Kvm::Peer x = peerOf(a);
        MeshKvm::Peer p;
        p.id = x.id, p.name = x.name, p.os = x.os, p.ble = x.ble, p.mesh = a["mesh"].yes(), p.dialled = x.dialled;
        kvm->up(p);
      }
      if (what == "down") kvm->down(a.s());
      if (what == "ble") kvm->transport(a.s(), b.yes());
      if (what == "select") say({"select", a}), kvm->selected(a.s());
      if (what == "settings") kvm->settings(a);
      if (what == "config") kvm->config();
      if (what == "msg") kvm->message(a, b.s());
      if (what == "ready") kvm->helperReady();
      if (what == "exit") kvm->helperExit();
      if (what == "helper") kvm->helperEvent(a.s(), b);
      if (what == "shared") kvm->setShared(a.yes());
      if (what == "linked") kvm->setLinked(a.yes());
      if (what == "linkedFor") kvm->setLinkedFor(a.s(), b.yes());
      if (what == "locked") kvm->setLocked(a.yes());
      if (what == "toggle") kvm->toggleLock();
      if (what == "portals") say({"set", kvm->setPortals(a, b.s())});
      if (what == "jump") say({"jump", kvm->jumpTo(a.s(), b)});
      if (what == "home") kvm->home();
      if (what == "view") say({"view", kvm->view(), kvm->peerDrags()});
      if (what == "windowTo") {
        const auto f = kvm->windowTo(a.s(), b.num(-1));
        say({"windowTo", f ? Json{{"to", f->to}, {"offset", f->offset ? Json(*f->offset) : Json()}, {"displays", f->displays}} : Json()});
      }
      if (what == "flickTo") {
        const auto f = kvm->flickTo(a.s(), b.num());
        say({"flickTo", f ? *f : Json()});
      }
      if (what == "displays") env.set("mine", a), layout->displaysChanged();
      if (what == "place") layout->place(a.s(), b.num(), c.num());
      if (what == "dragDone") kvm->dragDone(a.s());
      if (what == "forget") kvm->forget(a.s());
      if (what == "shutdown") kvm->shutdown();
    }
    run(soon);
    std::cout << std::exchange(log, Json::List{}).text() << std::endl;
  }
}
