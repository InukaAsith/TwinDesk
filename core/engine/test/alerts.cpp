// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// alerts.cpp and phonestate.cpp behind alerts.js's words: one step a line in, what it did a line out.
#include "../alerts.h"
#include "../crypto.h"
#include "../phonestate.h"
#include <algorithm>
#include <iostream>

using namespace td;

namespace {

struct World final : Clock {
  struct Timer {
    int64_t at;
    int id;
    std::function<void()> fn;
  };
  int64_t time = 0;
  int ids = 0, keys = 0, notes = 0;
  std::vector<Timer> timers;
  Json said = Json::List{}, settings, infos;
  bool helper = true;
  std::string radio = "on";
  std::map<std::string, const void *> socket, session;
  std::map<std::string, std::string> names;
  int64_t now() override { return time; }
  int after(int ms, std::function<void()> fn) override { return timers.push_back({time + ms, ++ids, std::move(fn)}), ids; }
  void cancel(int id) override { timers.erase(std::remove_if(timers.begin(), timers.end(), [&](const Timer &t) { return t.id == id; }), timers.end()); }
  void pass(int64_t ms) {
    const int64_t to = time + ms;
    for (;;) {
      const auto t = std::min_element(timers.begin(), timers.end(), [](const Timer &a, const Timer &b) { return a.at != b.at ? a.at < b.at : a.id < b.id; });
      if (t == timers.end() || t->at > to) break;
      time = std::max(time, t->at);
      const auto fn = std::move(t->fn);
      timers.erase(t), fn();
    }
    time = to;
  }
  void say(Json::List l) { said.push(std::move(l)); }
  std::string key(int bytes) { // the same as alerts.js's
    const std::string all = unhex(sha256Hex("key" + std::to_string(++keys)));
    return all.substr(0, size_t(bytes));
  }

  BatteryAlerts battery{[this] { return settings["notifs"]["batteryAlerts"].yes(); }, [this](const BatteryAlerts::Alert &a) { say({"battery", a.full ? "full" : "low", a.id, a.name, a.battery}); }};
  DisconnectWatch dropped{*this, {[this] { return settings["notifs"]["disconnectAlerts"].yes(); }, [this](const std::string &id, const std::string &name) { return say({"dropped", id, name}), ++notes; },
    [this](int n) { say({"undropped", n}); }}};
  TaskAlerts tasks{{[this] { return time; }, [this](const std::string &id, const void *s) { const auto x = socket.find(id); return x != socket.end() && x->second == s; },
    [this](const std::string &id, const Json &m) { say({"send", id, m}); }, [this] { return toHex(key(16)); }}};
  std::unique_ptr<PhoneState> phones;

  void begin(const Json &m) {
    settings = m["settings"], helper = m["helper"].yes();
    PhoneState::Hooks h;
    h.settings = [this]() -> const Json & { return settings; };
    h.send = [this](const std::string &id, const Json &x) { say({"send", id, x}); };
    h.name = [this](const std::string &id) { return names[id]; };
    h.info = [this](const std::string &id) { return infos[id]; };
    h.change = [this] { say({"change"}); };
    h.popup = [this](const std::string &k, const Json &v) { say({"popup", k, v}); };
    h.close = [this](const std::string &id) { say({"close", id}); };
    h.movedAway = [this](const std::string &id) { say({"away", id}); };
    h.cameBack = [this](const std::string &id) { say({"back", id}); };
    h.beacon = [this](std::function<void()> change) {
      NearBeacon::Hooks b;
      if (helper) b.ask = [this](const Json &a, std::function<void(const std::string &)> done) { say({"ble", a}), after(5, [this, done] { done(radio); }); };
      b.allowed = [this] { return !settings["net"]["ble"].is(false); };
      b.change = std::move(change), b.now = [this] { return time; }, b.key = [this] { return key(32); };
      return std::make_unique<NearBeacon>(*this, std::move(b));
    };
    phones = std::make_unique<PhoneState>(std::move(h));
  }
  void act(const Json &m) {
    const std::string &op = m["op"].s(), &id = m["id"].s();
    const std::string k = std::to_string(m["key"].i());
    const void *const at = reinterpret_cast<const void *>(intptr_t(m["key"].i()));
    if (op == "begin") begin(m);
    else if (op == "here") {
      names[id] = m["name"].s(), socket[id] = session[id] = at, tasks.prune(), battery.begin({id, k, m["name"].s()}), dropped.begin({id, m["name"].s(), at, true, false});
      if (m["android"].yes()) phones->started(id);
    } else if (op == "gone") {
      const bool mine = session.count(id) && session[id] == at;
      if (mine) socket.erase(id), session.erase(id);
      tasks.prune(), battery.end({id, k, m["name"].s()}), dropped.end({id, m["name"].s(), at, true, m["meant"].yes()});
      if (mine) phones->closed(id), infos.erase(id);
    } else if (op == "moved") socket[id] = reinterpret_cast<const void *>(intptr_t(m["to"].i())), tasks.prune();
    else if (op == "info") battery.info(m["m"], {id, k, m["name"].s()}), infos.set(id, m["m"]);
    else if (op == "got") say({phones->message(id, m["m"])});
    else if (op == "policy") tasks.policy(m["m"], id, at);
    else if (op == "task") {
      Json r = tasks.act(m["what"].s(), m["m"]);
      say({"task", r["code"], r["body"]});
    } else if (op == "gate") say({phones->gate(id)});
    else if (op == "set") settings = m["settings"], battery.setting(), phones->apply(), settings["notifs"]["disconnectAlerts"].yes() ? void() : dropped.reset();
    else if (op == "forget") phones->forget(), battery.forget(id), dropped.forget(id);
    else if (op == "radio") radio = m["to"].s();
    else if (op == "ble") { if (NearBeacon *b = phones->beacon(); b && helper) b->said(m["m"]); }
    else if (op == "ready") { if (NearBeacon *b = phones->beacon(); b && helper) b->ready(); }
    else if (op == "pass") pass(m["ms"].i());
    else if (op == "clear") tasks.clear();
    pass(0); // what Node does before anything else
    said.push(Json(Json::List{"view", phones->view(), int(dropped.pending())}));
  }
};

} // namespace

int main() {
  std::unique_ptr<World> w;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    if (m["op"].is("begin")) w = std::make_unique<World>();
    w->act(m);
    std::cout << w->said.text() << "\n";
    w->said = Json::List{};
  }
}
