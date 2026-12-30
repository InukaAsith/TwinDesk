// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// layoutsync.cpp a line at a time for layoutsync.js: { op, … } in; [the answer, what was sent, stored and told, the map] out.
#include "../layoutsync.h"
#include <iostream>
using namespace td;

static Json env; // known, drive, phones, online, mine, phoneDisplays, peers
static Json heard = Json::List{};

static Ids ids(const Json &v) {
  Ids o;
  for (const Json &x : v.list()) o.push_back(x.s());
  return o;
}
static IdIs among(const char *what) {
  return [what](const std::string &id) {
    const auto &l = env[what].list();
    return std::any_of(l.begin(), l.end(), [&](const Json &x) { return x.is(id); });
  };
}
static Json text(const std::string &s) { return s.empty() ? Json() : Json(s); }
static Json place(const world::Place &p) { return Json{{"x", p.x}, {"y", p.y}}; }

static Json answer(LayoutSync &l, const Json &q) {
  const std::string op = q["op"].s(), id = q["id"].s(), from = q["from"].s();
  const Side side = sideOf(q["side"]);
  if (op == "layout") return l.onLayout(q["m"], from), Json();
  if (op == "displays") return l.onDisplays(q["m"], from), Json();
  if (op == "welcome") return l.onWelcome(id), Json();
  if (op == "displaysChanged") return l.displaysChanged(), Json();
  if (op == "phonesChanged") return l.phonesChanged(), Json();
  if (op == "edges") {
    const auto e = l.edgeConfig(among("drive"), id);
    Json s = Json::List{};
    for (const Side x : e.sides) s.push(kSides[x]);
    return Json{{"sides", std::move(s)}, {"zones", e.zones}};
  }
  if (op == "cross") {
    const auto c = l.cross(side, q["offset"].num(), id);
    return c ? Json{{"to", c->to}, {"offset", c->offset}} : Json();
  }
  if (op == "land") return l.land(side, q["offset"].num(), id);
  if (op == "neighbors") {
    const auto n = l.neighbors(id);
    return Json{{"left", text(n.side[0])}, {"right", text(n.side[1])}, {"top", text(n.side[2])}, {"bottom", text(n.side[3])}};
  }
  if (op == "across") return text(l.across(side, id));
  if (op == "sideTo") {
    const Side s = l.sideTo(id, from);
    return s == NoSide ? Json() : Json(kSides[s]);
  }
  if (op == "get") return l.get();
  if (op == "move") {
    const auto at = l.move(id, q["x"].num(), q["y"].num(), q["snap"].num(60));
    return at ? place(*at) : Json();
  }
  if (op == "setWhole") return l.setWhole(id, q["on"].yes());
  if (op == "setSkip") return l.setSkip(q["on"].yes());
  if (op == "resetWorld") return l.resetWorld();
  if (op == "place") return l.place(id, q["x"].num(), q["y"].num());
  if (op == "remove") return l.remove(id);
  if (op == "setCells") return text(l.setCells(q["cells"]));
  if (op == "import") return l.importIfNewer(q["layout"]);
  return Json();
}

int main() {
  std::string line;
  std::unique_ptr<LayoutSync> l;
  while (std::getline(std::cin, line)) {
    Json q;
    if (!Json::parse(line, q)) return 2;
    if (q.has("env")) env = q["env"];
    if (q["op"].is("new")) {
      LayoutSync::Options o;
      o.self = q["self"].s(), o.start = int64_t(q["start"].num());
      o.peers = [] {
        std::vector<clip::PoolPeer> p;
        for (const std::string &id : ids(env["peers"])) p.push_back({id, true, [id](const Json &m) { return heard.push(Json::List{"send", id, m}), true; }});
        return p;
      };
      o.stored = q["stored"], o.keptDisplays = q["kept"], o.legacyEdges = q["edges"];
      o.store = [](const Json &m) { heard.push(Json::List{"store", m}); };
      o.keepDisplays = [](const Json &m) { heard.push(Json::List{"keep", m}); };
      o.knownIds = [] { return ids(env["known"]); };
      o.canDrive = among("drive"), o.endsChain = among("phones"), o.online = among("online");
      o.myDisplays = [] { return env["mine"]; };
      o.phoneDisplays = [] { return env["phoneDisplays"]; };
      o.onChange = [] { heard.push(Json::List{"change"}); };
      l = std::make_unique<LayoutSync>(std::move(o));
    }
    const Json r = answer(*l, q);
    std::cout << Json(Json::List{r, std::exchange(heard, Json::List{}), l->state()}).text() << '\n';
  }
}
