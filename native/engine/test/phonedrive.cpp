// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/phonedrive.cpp for phonedrive.js: a step a line in ({op, state}), what it said out.
#include "../phonedrive.h"
#include "hand.h"
#include <iostream>
#include <list>

using namespace td;

namespace {
Json said = Json::List{};
std::string digits(const std::string &b) {
  std::string out;
  for (const char c : b) out += "0123456789abcdef"[uint8_t(c) >> 4], out += "0123456789abcdef"[c & 15];
  return out;
}
void say(const char *what, Json v) { said.push(Json::List{what, std::move(v)}); }

struct Control final : PhoneControl { // scrcpy's
  int n;
  bool ended = false;
  explicit Control(int n) : n(n) {}
  void to(const char *what, Json::List a) {
    if (!ended) a.insert(a.begin(), Json(n)), say(what, Json(std::move(a)));
  }
  bool closed() const override { return ended; }
  void mouse(int a, double x, double y, double w, double h, int b, int all) override { to("mouse", {a, x, y, w, h, b, all}); }
  void scroll(double x, double y, double w, double h, double hs, double vs, int b) override { to("scroll", {x, y, w, h, hs, vs, b}); }
  void key(int a, double k, double m, const std::string &) override { to("key", {a, k, m}); }
  void backOrScreenOn(int a) override { to("back", {a}); }
  void stop() override { ended = true; }
  void touch(int a, int64_t p, double x, double y, double w, double h, double, int, int) override { to("touch", {a, double(p), x, y, w, h}); }
  void text(const std::string &s) override { to("text", {s}); }
  void uhidCreate(int id, int v, int p, const std::string &name, const std::string &d) override { to("uhidCreate", {id, v, p, name, digits(d)}); }
  void uhidInput(int id, const std::string &r) override { to("uhidInput", {id, digits(r)}); }
};
} // namespace

int main() {
  Hand clock;
  std::list<std::function<void()>> soon;
  std::list<std::function<void(bool, const std::string &)>> shells;
  std::list<std::function<void(bool)>> fingers;
  std::list<std::unique_ptr<Control>> controls;
  std::unique_ptr<PhoneDrive> p;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    const Json &op = m["op"], &a = op.at(1), &b = op.at(2), &s = m["state"];
    const std::string &what = op.at(0).s();
    said = Json::List{};
    if (what == "new") {
      p.reset(), soon.clear(), shells.clear(), fingers.clear(), controls.clear();
      const int64_t at = clock.at;
      clock.pass(60000), clock.at = at; // what still waited does nothing now
      PhoneDrive::Hooks h;
      h.kvm = [](const Json &v) { say("kvm", v); };
      h.send = [](const Json &v) { say("send", v); };
      h.popup = [](const Json &v) { say("popup", v); };
      h.kick = [] { say("kick", {}); };
      h.change = [] { say("change", {}); };
      h.soon = [&](std::function<void()> fn) { soon.push_back(std::move(fn)); };
      h.shell = [&](const std::string &serial, const std::string &l, int ms, std::function<void(bool, const std::string &)> fn) {
        say("shell", Json::List{serial, l, ms}), shells.push_back(std::move(fn));
      };
      h.finger = [&](std::function<void(bool)> fn) { say("finger", {}), fingers.push_back(std::move(fn)); };
      p = std::make_unique<PhoneDrive>(clock, a.is("mac") ? PhoneDrive::Mac : a.is("windows") ? PhoneDrive::Windows : PhoneDrive::Linux, b.yes(), h);
    }
    PhoneDrive::State k;
    k.state = s["state"].s(), k.serial = s["serial"].s(), k.name = s["name"].s(), k.app = s["app"].s();
    k.display = s["display"], k.phone = s["phone"], k.kvm = s["kvm"];
    k.swap = s["swap"].yes(), k.phoneInput = s["phoneInput"].yes(), k.typesThere = s["typesThere"].yes(), k.blocked = s["blocked"].yes();
    k.resting = s["resting"].yes(), k.tv = s["tv"].yes(), k.a11y = s["a11y"].yes(), k.finger = s["finger"].yes();
    p->know(k);
    if (what == "up") controls.push_back(std::make_unique<Control>(a.i())), p->up(controls.back().get(), b.yes());
    if (what == "lost" || what == "drop") {
      controls.back()->ended = true;
      what == "lost" ? p->lost() : p->drop();
      controls.pop_back();
    }
    if (what == "handle") p->handle(a);
    if (what == "end") p->end(a.yes());
    if (what == "pass") clock.pass(a.i());
    if (what == "answer" && !shells.empty()) {
      const auto fn = std::move(shells.front());
      shells.pop_front(), fn(a.yes(), b.s());
    }
    if (what == "finger" && !fingers.empty()) {
      const auto fn = std::move(fingers.front());
      fingers.pop_front(), fn(a.yes());
    }
    while (!soon.empty()) {
      const auto fn = std::move(soon.front());
      soon.pop_front(), fn();
    }
    say("driving", p->driving()); // and whether it's up
    std::cout << said.text() << '\n';
  }
}
