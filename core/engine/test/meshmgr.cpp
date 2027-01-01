// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One hub, with the clock, links and local controls supplied by the script.
#include "../meshmgr.h"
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
  Json events, devices, battery, can;
  std::vector<S> links;
  std::unique_ptr<MeshMgr> mgr;
  void emit(Json::List event) { events.push(std::move(event)); }
  void start(const Json &x) {
    devices = x["devices"];
    battery = x["battery"];
    can = x["can"];
    MeshMgr::Hooks h;
    h.self = x["self"].s();
    h.os = x["os"].s();
    h.canManage = x["manage"].yes();
    h.pro = x["pro"].yes();
    h.name = [name = h.self] { return name; };
    h.devices = [&] { return devices; };
    h.can = [&] { return can; };
    h.battery = [&] { return battery; };
    h.locked = [] { return false; };
    h.wakes = [] { return Json::List{"B", "bad!"}; };
    h.phone = [](const S &id) { return id == "P"; };
    h.mesh = [&] { return links; };
    h.connected = [&](const S &id) { return std::find(links.begin(), links.end(), id) != links.end(); };
    h.send = [&](const S &to, const Json &m) {
      emit({"send", to, m});
      return true;
    };
    h.power = [&](const S &a) { emit({"power", a}); };
    h.log = [&](const S &s) { emit({"log", s}); };
    h.save = [&](const Json &s) { emit({"save", s}); };
    h.change = [&] { emit({"change"}); };
    h.wake = [&](const S &id) {
      emit({"wake", id});
      return id == "B";
    };
    h.suffix = [] { return "4fzy"; };
    mgr = std::make_unique<MeshMgr>(*this, std::move(h), x["cfg"]);
  }
  Json step(const Json &x) {
    events = Json::List{};
    auto &op = x.at(0), &a = x.at(1), &b = x.at(2);
    auto &id = a.s();
    Json result;
    if (op.is("start"))
      start(a);
    else if (op.is("welcome")) {
      links.push_back(id);
      mgr->welcome(id);
    } else if (op.is("closed")) {
      links.erase(std::remove(links.begin(), links.end(), id), links.end());
      mgr->closed(id);
    } else if (op.is("msg"))
      mgr->message(b, id);
    else if (op.is("advance"))
      advance(a.i());
    else if (op.is("tick")) {
      battery = a;
      mgr->tick();
    } else if (op.is("on"))
      result = mgr->setOn(a.yes());
    else if (op.is("pick"))
      result = mgr->pick(id, b.yes());
    else if (op.is("unlock"))
      result = mgr->setUnlock(id, b.yes());
    else if (op.is("answer"))
      result = mgr->answer(id, b.s(), x.at(3).yes());
    else if (op.is("revoke"))
      result = mgr->revoke(id);
    else if (op.is("act"))
      mgr->act(id, b.s(), [&](Json r) { emit({"result", r}); });
    else
      std::abort();
    Json may = Json::List{};
    for (auto k : {"A", "B", "C", "P"}) may.push(mgr->mayUnlock(k));
    return Json::List{events, result, mgr->settings(), mgr->view(), mgr->phoneView(), may};
  }
};
int main() {
  std::unique_ptr<World> w;
  std::string line;
  while (std::getline(std::cin, line)) {
    Json x;
    if (!Json::parse(line, x)) return 1;
    if (x.at(0).is("start")) w = std::make_unique<World>();
    std::cout << w->step(x).text() << std::endl;
  }
}
