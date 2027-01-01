// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Mac app launchers, behind the same commands as test/macapps.js.
#include "../macapps.h"
#include <iostream>
using namespace td;
using S = std::string;

struct World final : Clock {
  int64_t at = 1700000000000;
  int counter = 0;
  std::map<std::pair<int64_t, int>, std::function<void()>> timers;
  int64_t now() override { return at; }
  int after(int ms, std::function<void()> fn) override {
    timers[{at + ms, ++counter}] = std::move(fn);
    return counter;
  }
  void cancel(int id) override {
    for (auto i = timers.begin(); i != timers.end(); ++i)
      if (i->first.second == id) {
        timers.erase(i);
        return;
      }
  }
  void advance(int ms) {
    const auto end = at + ms;
    while (!timers.empty() && timers.begin()->first.first <= end) {
      auto t = timers.extract(timers.begin());
      at = t.key().first;
      t.mapped()();
    }
    at = end;
  }
  Json events;
  bool allowed = false, win = false, fail = false;
  std::unique_ptr<MacApps> apps;
  void emit(Json::List e) { events.push(std::move(e)); }
  void start(bool windows) {
    win = windows;
    MacApps::Hooks h;
    h.windows = win;
    h.peerName = [] { return "Laptop"; };
    h.allowed = [&] { return allowed; };
    h.send = [&](const Json &m) {
      emit({"send", m});
      return true;
    };
    h.watch = [&] { emit({"watch"}); };
    h.change = [&] { emit({"change"}); };
    h.popup = [&](const Json &m) { emit({"popup", m}); };
    h.monitor = [&](const Json &m) { emit({"monitor", m}); };
    h.shortcutName = [](const S &, auto cb) { cb(""); };
    h.placeholder = [&](const S &, const S &, const Json &) { emit({"placeholder"}); };
    h.destroy = [&](const S &) { emit({"destroy"}); };
    h.write = [&](const Json &a, auto cb) {
      if (win)
        emit({"link", MacApps::linkName(a["name"].s()), MacApps::shortcut(a, "Laptop", "TwinDesk.exe", "")});
      else
        emit({"desktop", "twindesk-mac-" + MacApps::key(a["id"].s()) + ".desktop", MacApps::desktop(a, "Laptop", {"/Apps/Twin Desk"}, "")});
      cb(fail ? "read only" : "");
    };
    apps = std::make_unique<MacApps>(*this, std::move(h));
  }
  Json step(const Json &x) {
    events = Json::List{};
    auto &op = x.at(0), &a = x.at(1);
    Json result;
    if (op.is("start"))
      start(a.yes());
    else if (op.is("closed"))
      apps->closed();
    else if (op.is("msg"))
      apps->message(a);
    else if (op.is("allowed"))
      allowed = a.yes();
    else if (op.is("list"))
      apps->refresh();
    else if (op.is("launch"))
      apps->launch(a);
    else if (op.is("advance"))
      advance(a.i());
    else if (op.is("pin")) {
      fail = x.at(2).yes();
      apps->pin(a.s(), true, [&](bool ok) { result = ok; });
      fail = false;
    } else if (op.is("dress")) {
      auto d = apps->dress(a.num(), {}, 2, Json{{"width", 1280}, {"height", 720}});
      if (d) result = Json::List{d["title"], d["width"], d["height"], d["aspect"]};
    } else
      std::abort();
    return Json::List{events, result, apps->view(), apps->opening()};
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
