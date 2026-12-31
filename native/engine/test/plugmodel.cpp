// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// plugmodel.cpp and plugstore.cpp a line at a time for plugmodel.js: [what, arguments…] in, the answer out.
#include "../plugstore.h"
#include <iostream>
using namespace td;

static Json answer(const Json &q) {
  const std::string &op = q.at(0).s();
  const Json &a = q.at(1), &b = q.at(2);
  const auto checked = [](const plug::Checked &c) { return c ? Json{{"m", c.m}} : Json{{"why", c.why}}; };
  if (op == "manifest") return checked(plug::manifest(a));
  if (op == "fit") return plug::fit(a, b.s(), q.at(3).s());
  if (op == "settings") return plug::settings(a, b);
  if (op == "page") return plug::page(a);
  if (op == "one") return plug::one(a);
  if (op == "about") return plug::about(a.s());
  if (op == "compare") return plug::compare(a.s(), b.s());
  if (op == "satisfies") return plug::satisfies(a.s(), b.s());
  if (op == "from") return plug::from(a.s());
  if (op == "caps") {
    Json o = Json::List{};
    for (const auto &c : plug::caps()) o.push(Json::List{c.id, c.label, c.ask});
    return o;
  }
  if (op == "index") {
    const auto i = plug::parseIndex(a.s(), b.s(), q.at(3).s(), q.at(4).num());
    return i.list ? i.list : Json{{"why", i.why}};
  }
  if (op == "pick") return plug::pick(a, b.s(), q.at(3).s(), q.at(4).s());
  if (op == "count") {
    Json n = b;
    const bool more = plug::count(a, n);
    return Json{{"counts", n}, {"more", more}};
  }
  if (op == "unzip") return plug::unzip(js::unbase64(a.s()), b.s());
  if (op == "inflate") {
    std::string out;
    return plug::inflate(js::unbase64(a.s()), size_t(b.num()), out) ? Json(js::base64(out)) : Json();
  }
  return "?";
}

int main() {
  std::ios::sync_with_stdio(false);
  for (std::string l; std::getline(std::cin, l);) {
    Json q;
    if (!Json::parse(l, q)) return 2;
    std::cout << answer(q).text() << '\n';
  }
}
