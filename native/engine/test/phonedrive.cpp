// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonedrive.js's other half: the same steps, one JSON a line, and what came of each.
#include "../phonedrive.h"
#include "time.h"
#include <iostream>
using namespace td;

static Json out = Json::List{}, last = Json::List{};
struct Control final : PhoneHand {
  void say(Json::List l) { out.push(Json(std::move(l))); }
  void mouse(int a, double x, double y, double w, double h, int b, int all) override { say({"mouse", a, x, y, w, h, b, all}); }
  void scroll(double x, double y, double w, double h, double a, double b, int all) override { say({"scroll", x, y, w, h, a, b, all}); }
  void key(int a, double k, double m, const std::string &) override { say({"key", a, k, m}); }
  void backOrScreenOn(int a) override { say({"back", a}); }
  void stop() override {}
  bool fingers() const override { return true; }
  void finger(int a, int64_t n, double x, double y, double w, double h) override { say({"touch", a, double(n), x, y, w, h}); }
};

int main() {
  Time clock;
  std::unique_ptr<PhoneDrive> d;
  Control control;
  PhoneDrive::Phone p;
  bool on = false;
  bool own = false; // it goes through TwinDesk there, picked
  const auto told = [&] { p.ble = p.input && (!on || own), d->phone(p); }; // today the pointer is told less often that way
  for (std::string line; std::getline(std::cin, line);) {
    Json q;
    if (!Json::parse(line, q)) return 1;
    const std::string &op = q.at(0).s();
    const Json &v = q.at(1);
    if (op == "new") {
      d = nullptr, out = Json::List{}, on = false, p = {};
      p.id = "t";
      d = std::make_unique<PhoneDrive>(clock, v, PhoneDrive::Hooks{[](const Json &m) { out.push(Json(Json::List{"send", m})); }, [](const Json &m) { last.push(Json(Json::List{"answer", m})); }, [](const Json &m) { out.push(Json(Json::List{"popup", m["key"]})); }, [](bool) {}});
      own = v["phone"]["input"].is("phone"), told();
    } else if (op == "settings") own = v["phone"]["input"].is("phone"), told(), d->settings(v);
    else if (op == "display") p.display = {v["w"].num(), v["h"].num(), v["dpi"].num()}, told();
    else if (op == "input") p.input = v.yes(), told();
    else if (op == "app") p.app = v.s(), told();
    else if (op == "control") on = v.yes(), told(), d->control(on ? &control : nullptr);
    else if (op == "msg") d->message(v);
    else if (op == "pass") clock.forward(v.i());
    for (const Json &x : last.list()) out.push(x); // answers come after everything else
    std::cout << out.text() << "\n";
    out = Json::List{}, last = Json::List{};
  }
}
