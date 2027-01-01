// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// layout.cpp a line at a time for layout.js: { f, … } in, the answer out.
#include "../layout.h"
#include <iostream>
using namespace td;

static Ids ids(const Json &v) {
  Ids o;
  for (const Json &x : v.list()) o.push_back(x.s());
  return o;
}
static Json list(const Ids &l) {
  Json o{Json::List{}};
  for (const std::string &x : l) o.push(x);
  return o;
}
static Json place(const world::Place &p) { return {{"x", p.x}, {"y", p.y}}; }
static world::World raw(const Json &v) { // as it's given
  world::World o;
  for (const auto &[id, p] : v.map()) {
    o[id] = {p["x"].num(), p["y"].num(), {}};
    if (p.has("ox")) o[id].origin = {p["ox"].num(), p["oy"].num()};
  }
  return o;
}
static Json edit(const layout::Edit &e) {
  Json o{{"ok", e.ok}, {"layout", layout::json(e.layout)}};
  if (!e.error.empty()) o.set("error", e.error);
  return o;
}
static layout::Cells cells(const Json &v) {
  layout::Cells o;
  for (const auto &[id, c] : v.map()) o[id] = {c["x"].num(), c["y"].num()};
  return o;
}
static Json said(const layout::Cells &c) {
  Json o = kNone;
  for (const auto &[id, x] : c) o.set(id, {{"x", x.x}, {"y", x.y}});
  return o;
}

static Json answer(const Json &q) {
  const std::string f = q["f"].s(), id = q["id"].s(), by = q["by"].s();
  const auto among = [](const Json &v) { return [l = ids(v)](const std::string &x) { return std::find(l.begin(), l.end(), x) != l.end(); }; };
  const Displays d = displaysOf(q["displays"]);
  world::Map m{d, ids(q["ids"]), among(q["phones"]), among(q["present"]), {!(q["skip"].kind() == Json::Bool && !q["skip"].yes()), ids(q["whole"])}};
  const world::World w = raw(q["world"]);
  const double x = q["x"].num(), y = q["y"].num();
  if (f == "wnormalize") return world::json(world::normalize(q["v"]));
  if (f == "anchor") return world::json(world::anchor(w, d));
  if (f == "pin") return world::json(world::pin(w, d));
  if (f == "placed") {
    Json o{Json::List{}};
    for (const auto &p : world::placed(w, d, m.ids, m.phone)) o.push({{"dev", p.dev}, {"id", p.id}, {"x", p.x}, {"y", p.y}, {"w", p.w}, {"h", p.h}});
    return o;
  }
  if (f == "complete") return world::json(world::complete(w, cells(q["cells"]), d, m.ids, m.phone));
  if (f == "fromCells") return world::json(world::fromCells(cells(q["cells"]), d, m.phone));
  if (f == "stretches") {
    const auto st = world::stretches(w, m, id);
    Json o = kNone, blocked{Json::List{}};
    for (int s = 0; s < 4; s++) {
      Json l{Json::List{}};
      for (const auto &e : st.side[s]) {
        Json j{{"from", e.from}, {"to", e.to}, {"at", e.at}, {"dev", e.dev}, {"display", e.display}, {"gap", e.gap}};
        if (e.whole) j.set("whole", true), j.set("tf", e.tf), j.set("tt", e.tt);
        l.push(std::move(j));
      }
      o.set(kSides[s], std::move(l));
    }
    for (const auto &b : st.blocked) blocked.push({{"side", kSides[b.side]}, {"from", b.from}, {"to", b.to}, {"at", b.at}, {"dev", b.dev}});
    return Json(Json::List{o, blocked, world::zonesText(w, m, id, st)});
  }
  if (f == "cross") {
    const auto c = world::cross(w, m, id, sideOf(q["side"]), q["offset"].num());
    return c ? Json{{"to", c->to}, {"offset", c->offset}} : Json();
  }
  if (f == "land") return world::land(w, m, id, sideOf(q["side"]), q["offset"].num(), q["dev"].s());
  if (f == "drop") return place(world::drop(w, m, id, x, y, q["snap"].num()));
  if (f == "settle") return world::json(world::settle(w, d, m.ids, m.phone, q["keep"].s()));
  if (f == "keep") return world::json(world::keep(raw(q["stored"]), w, id, d, m.ids, m.phone));
  if (f == "groupsOf") {
    Json o{Json::List{}};
    for (const Ids &g : world::groupsOf(w, d, m.ids, m.phone)) o.push(list(g));
    return o;
  }
  if (f == "pack") return said(layout::pack(cells(q["cells"]), q["keep"].s()));
  if (f == "fromEdges") return layout::json(layout::fromEdges(id, q["edges"]));
  const layout::Layout l = layout::normalize(q["l"]);
  if (f == "normalize") return layout::json(l);
  if (f == "canonical") return layout::canonical(l);
  if (f == "newer") return layout::newer(l, layout::normalize(q["other"]));
  if (f == "neighbors") {
    const auto n = layout::neighbors(l, id);
    Json o = kNone;
    for (int s = 0; s < 4; s++) o.set(kSides[s], n.side[s].empty() ? Json() : Json(n.side[s]));
    return o;
  }
  if (f == "sideTo") {
    const Side s = layout::sideTo(l, id, q["dev"].s());
    return s == NoSide ? Json() : Json(kSides[s]);
  }
  if (f == "joined") return layout::joined(l);
  if (f == "targets") {
    Json o{Json::List{}};
    for (const auto &c : layout::targets(l, id)) o.push({{"x", c.x}, {"y", c.y}});
    return o;
  }
  if (f == "view") return layout::json(layout::view(l, m.ids));
  if (f == "place") return edit(layout::place(l, id, x, y, by));
  if (f == "arrange") return edit(layout::arrange(l, w, by));
  if (f == "remove") return layout::json(layout::remove(l, id, by));
  if (f == "grid") {
    const auto g = layout::grid(l);
    return {{"minX", g.minX}, {"maxX", g.maxX}, {"minY", g.minY}, {"maxY", g.maxY}};
  }
  if (f == "keepUnknown") return layout::json(layout::keepUnknown(l, layout::normalize(q["other"]), m.ids));
  if (f == "reach") {
    Json o = kNone;
    for (const auto &[k, v] : layout::reach(l, id, m.present, m.phone)) o.set(k, v);
    return o;
  }
  if (f == "setSkip") return edit(layout::setSkip(l, q["on"].yes(), by));
  if (f == "setWhole") return edit(layout::setWhole(l, id, q["on"].yes(), by));
  if (f == "setCells") return edit(layout::setCells(l, q["cells"], by));
  return "?";
}

int main() {
  std::string line;
  while (std::getline(std::cin, line)) {
    Json q;
    if (!Json::parse(line, q)) return 2;
    std::cout << answer(q).text() << '\n';
  }
}
