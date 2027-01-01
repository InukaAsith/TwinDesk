// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A viewer with a clock and a stand-in page per incoming window.
#include "../peerapps.h"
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
  bool allowed = false, moves = false;
  std::unique_ptr<PeerApps> apps;
  void emit(Json::List e) { events.push(std::move(e)); }
  void start(const S &os) {
    PeerApps::Hooks h;
    h.os = os;
    h.name = [] { return "Desk"; };
    h.pacing = [] { return ""; };
    h.allowed = [&] { return allowed; };
    h.moves = [&] { return moves; };
    h.send = [&](const Json &m) {
      emit({"send", m});
      return true;
    };
    h.change = [&] { emit({"change"}); };
    h.popup = [&](const S &k, const Json &v) { emit({"popup", k, v}); };
    h.text = [](const S &k, const Json &v) { return v ? v["title"].s() + " (from Desk)" : k; };
    h.window = [&](double id, const S &op, const Json &v) {
      if (op == "tell")
        emit({"tell", id, v});
      else if (op == "open")
        emit({"open", v["title"], v["titleKey"]});
      else if (op == "focus" || op == "close")
        emit({op, id});
    };
    apps = std::make_unique<PeerApps>(*this, std::move(h));
  }
  Json step(const Json &x) {
    events = Json::List{};
    auto &op = x.at(0), &a = x.at(1), &b = x.at(2);
    auto id = a.num();
    if (op.is("start"))
      start(a.s());
    else if (op.is("welcome"))
      apps->welcome(a.s());
    else if (op.is("closed"))
      apps->closed();
    else if (op.is("msg"))
      apps->message(a);
    else if (op.is("apply")) {
      allowed = a.yes();
      moves = b.yes();
      apps->apply();
    } else if (op.is("rz"))
      apps->acceptReZume(a.yes());
    else if (op.is("list"))
      apps->refresh();
    else if (op.is("launch"))
      apps->launch(a);
    else if (op.is("advance"))
      advance(a.i());
    else if (op.is("ready"))
      apps->ready(id);
    else if (op.is("out"))
      apps->out(id, b);
    else if (op.is("key"))
      apps->key(id, b);
    else if (op.is("focus"))
      apps->focus(id, b.yes());
    else if (op.is("resize"))
      apps->resize(id, b.num(), x.at(3).num(), x.at(4).yes());
    else if (op.is("return"))
      apps->returnWindow(id);
    else if (op.is("close"))
      apps->close(id);
    else
      std::abort();
    return Json::List{events, apps->view()};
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
