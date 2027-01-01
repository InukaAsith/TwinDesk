// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../screenset.h"
#include "../layoutsync.h"
#include "world.h"
#include <memory>
using namespace td;
namespace {
World w;
Json facts;
struct Fake final : ScreenUnit { // a PcScreen that says what it's told
  std::string name, m = "off", at, there, error;
  bool busy_ = false, multi = false, accept = false;
  const std::string &mode() const override { return m; }
  bool busy() const override { return busy_; }
  std::string monitor() const override { return at; }
  std::string placed() const override { return there; }
  bool takesMore() const override { return multi; }
  bool watched() const override { return accept; }
  std::pair<std::string, std::string> how() const override { return {m == "off" ? "off" : "live", error}; }
  void place(const std::string &d, const std::string &p) override { at = d, there = p; }
  void place(const std::string &p) override { there = p; }
  void setMode(std::string x) override { w.say({"mode", name, x}); if (!busy_) m = x, error.clear(); }
  void sendState() override { w.say({"state", name, at, there}); }
  void fail(const std::string &e) override { error = e; }
};
std::map<std::string, std::unique_ptr<Fake>> units;
std::unique_ptr<ScreenSet> set;
Fake &unit(const std::string &id, int ch) {
  auto &u = units[id + "#" + std::to_string(ch)];
  if (!u) u = std::make_unique<Fake>(), u->name = id + "#" + std::to_string(ch);
  return *u;
}
Json took(const std::string &op, const Json &q) {
  w.log = Json::List{};
  const Json &a = q.at(1), &b = q.at(2);
  Json r;
  if (op == "new") {
    units.clear(), facts = a;
    ScreenSet::Hooks h;
    h.connected = [] { std::vector<std::string> l; for (const Json &x : facts["ids"].list()) l.push_back(x.s()); return l; };
    h.selected = [] { return facts["selected"].s(); }, h.device = [](const std::string &id) { return Json{{"name", "The " + id}, {"os", "win"}}; };
    h.displays = [] { return normalizeDisplays(facts["displays"]); }, h.unit = [](const std::string &id, int ch) -> ScreenUnit & { return unit(id, ch); }, h.change = [] { w.say({"change"}); };
    set = std::make_unique<ScreenSet>(h);
  } else if (op == "facts") { for (const auto &[k, v] : a.map()) facts.set(k, v); }
  else if (op == "came") set->came(a.s());
  else if (op == "gone") set->gone(a.s());
  else if (op == "unit") { Fake &u = unit(a.s(), b.i()); const Json &v = q.at(3); if (v.has("busy")) u.busy_ = v["busy"].yes(); if (v.has("multi")) u.multi = v["multi"].yes(); if (v.has("accept")) u.accept = v["accept"].yes(); if (v.has("mode")) u.m = v["mode"].s(); }
  else if (op == "set") r = set->setTarget(a.s(), b);
  return Json::List{w.log, r, set->view()};
}
} // namespace
int main() { return questions(took); }
