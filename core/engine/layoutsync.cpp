// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "layoutsync.h"

namespace td {
namespace {

constexpr Side kEach[] = {Left, Right, Top, Bottom};

bool whole(const Json &v, double low, double high) { return v.kind() == Json::Number && v.num() == std::floor(v.num()) && v.num() >= low && v.num() <= high; }
bool among(const Ids &l, const std::string &id) { return std::find(l.begin(), l.end(), id) != l.end(); }
bool filled(const Json &l) { return !l.list().empty(); }

// A layout from a device, when all of it is well formed.
std::optional<layout::Layout> accept(const Json &raw) {
  if (raw.kind() != Json::Object) return {};
  layout::Layout l = layout::normalize(raw);
  if (l.rev < 1 || l.cells.empty() || l.cells.size() != raw["cells"].map().size()) return {};
  return l;
}

// How much of a side leads to each device, and to which the most.
std::string longest(const std::vector<world::Stretch> &side) {
  ById<double> len;
  for (const auto &x : side) len[x.dev] += x.to - x.from;
  std::string best;
  double most = 0;
  for (const auto &[id, n] : len) if (best.empty() || n > most || (n == most && js::before(id, best))) best = id, most = n;
  return best;
}

} // namespace

Json normalizeDisplays(const Json &list) {
  constexpr double kPos = 32768, kMin = 16, kMax = 16384;
  Json out = Json::List{};
  Ids seen;
  bool primary = false;
  for (const Json &d : list.list()) {
    if (out.list().size() >= 8) break;
    const Json &n = d["id"], &scale = d["scale"], &name = d["name"];
    const std::string id = n.kind() == Json::String ? js::cut(n.s(), 64) : n.kind() == Json::Number ? Json::number(n.num()) : "";
    if (id.empty() || among(seen, id)) continue;
    if (!whole(d["x"], -kPos, kPos) || !whole(d["y"], -kPos, kPos) || !whole(d["w"], kMin, kMax) || !whole(d["h"], kMin, kMax)) continue;
    seen.push_back(id);
    primary = primary || d["primary"].yes();
    out.push(Json{{"id", id}, {"name", name.kind() == Json::String ? js::cut(name.s(), 80) : id}, {"x", d["x"]}, {"y", d["y"]}, {"w", d["w"]}, {"h", d["h"]},
      {"scale", scale.kind() == Json::Number && scale.num() > 0 && scale.num() <= 4 ? scale : Json(1)}, {"primary", d["primary"].yes()}});
  }
  if (!primary && filled(out)) {
    auto &l = out.items();
    const auto origin = std::find_if(l.begin(), l.end(), [](const Json &d) { return d["x"].num() == 0 && d["y"].num() == 0; });
    (origin == l.end() ? l.front() : *origin).set("primary", true);
  }
  return out;
}

struct LayoutSync::Now {
  explicit Now(const LayoutSync &s) : view(s.view()), displays(displaysOf(s.allDisplays())), world(s.world()),
    map{displays, view.cells.keys(), [&s](const std::string &id) { return s.isPhone(id); }, [&s](const std::string &id) { return s.present(id); }, {s.layout_.skip, s.layout_.whole}} {}
  Now(const Now &) = delete; // map looks at displays
  bool has(const std::string &id) const { return view.cells.has(id); }
  world::Stretches stretches(const std::string &id) const { return has(id) ? world::stretches(world, map, id) : world::Stretches(); }

  const layout::Layout view;
  const Displays displays;
  world::World world;
  const world::Map map;
};

LayoutSync::LayoutSync(Options o) : o_(std::move(o)), pool_(o_.self, o_.start, o_.peers), dpool_(o_.self, o_.start, o_.peers) {
  size_t n = 0;
  for (const auto &[id, l] : o_.keptDisplays.map()) {
    if (n++ >= 64) break;
    Json list = normalizeDisplays(l);
    if (!id.empty() && id != o_.self && filled(list)) displays_.set(id, std::move(list));
  }
  layout_ = layout::normalize(o_.stored);
  const auto &edges = o_.legacyEdges.map();
  if (layout_.rev == 0 && std::any_of(edges.begin(), edges.end(), [](const auto &e) { return js::truthy(e.second); })) {
    layout_ = layout::fromEdges(o_.self, o_.legacyEdges);
    o_.store(layout::json(layout_));
  }
}

// ---- the monitor map ----

Json LayoutSync::allDisplays() const {
  Json o = displays_;
  const Json phones = phonesNow();
  for (const auto &[id, l] : phones.map()) o.set(id, l);
  o.set(o_.self, normalizeDisplays(o_.myDisplays()));
  return o;
}

void LayoutSync::displaysChanged() {
  publishDisplays();
  o_.onChange();
}

void LayoutSync::publishDisplays() {
  Json m{{"t", "layout.displays"}, {"displays", normalizeDisplays(o_.myDisplays())}}, phones = phonesNow();
  if (!phones.map().empty()) m.set("phones", std::move(phones));
  dpool_.publish(m);
}

Json LayoutSync::phonesNow() const { // with a screen they reported, at most 8
  Json o = kNone;
  const Json all = o_.phoneDisplays();
  size_t n = 0;
  for (const auto &[id, l] : all.map()) {
    if (n++ >= 8) break;
    Json list = normalizeDisplays(l);
    if (!id.empty() && id != o_.self && filled(list)) o.set(id, std::move(list));
  }
  return o;
}

void LayoutSync::phonesChanged() {
  std::string key = phonesNow().text();
  if (key == phonesKey_) return;
  phonesKey_ = std::move(key);
  publishDisplays();
  o_.onChange();
}

void LayoutSync::onDisplays(const Json &m, const std::string &from) {
  const auto r = dpool_.receive(from, m);
  if (!r) return;
  const std::string id = (*r)["o"].s();
  Json list = normalizeDisplays(m["displays"]);
  const auto differs = [this](const std::string &k, const Json &l) { return (displays_.has(k) ? displays_[k].text() : "[]") != l.text(); };
  // The phones on that device: only phones, as a computer describes its own screens.
  bool phones = false;
  size_t n = 0;
  for (const auto &[pid, given] : m["phones"].map()) {
    if (n++ >= 8) break;
    if (pid.empty() || pid == o_.self || pid == id || !isPhone(pid)) continue;
    Json l = normalizeDisplays(given);
    if (!filled(l) || !differs(pid, l)) continue;
    displays_.set(pid, std::move(l));
    phones = true;
  }
  // An empty list (screen off, not there yet) keeps the last known one: a usual size moved the device on the map (#472).
  if (!phones && (!filled(list) || !differs(id, list))) return;
  if (filled(list)) displays_.set(id, std::move(list));
  if (o_.keepDisplays) o_.keepDisplays(displays_);
  o_.onChange();
}

world::World LayoutSync::world() const {
  const layout::Layout v = view();
  const Json all = allDisplays();
  const Ids ids = v.cells.keys();
  const IdIs phone = [this](const std::string &id) { return isPhone(id); };
  Json phones = Json::List{};
  for (const std::string &id : ids) if (isPhone(id)) phones.push(id);
  std::string key = layout::json(v).text() + all.text() + phones.text();
  if (memoKey_ != key) {
    const Displays d = displaysOf(all);
    memo_ = world::settle(world::complete(world::anchor(v.world, d), v.cells, d, ids, phone), d, ids, phone);
    memoKey_ = std::move(key);
  }
  return memo_;
}

world::Stretches LayoutSync::stretches(const std::string &id) const { return Now(*this).stretches(orSelf(id)); }

LayoutSync::EdgeConfig LayoutSync::edgeConfig(const IdIs &only, const std::string &of) const {
  const Now now(*this);
  const std::string &id = orSelf(of);
  world::Stretches st = now.stretches(id);
  EdgeConfig o;
  for (const Side s : kEach) {
    auto &l = st.side[s];
    l.erase(std::remove_if(l.begin(), l.end(), [&](const auto &x) { return !only(x.dev); }), l.end());
    if (!l.empty()) o.sides.push_back(s);
  }
  o.zones = world::zonesText(now.world, now.map, id, st);
  return o;
}

std::optional<world::Crossed> LayoutSync::cross(Side side, double offset, const std::string &from) const {
  const Now now(*this);
  if (!now.has(orSelf(from))) return {};
  return world::cross(now.world, now.map, orSelf(from), side, offset);
}

double LayoutSync::land(Side side, double offset, const std::string &dev) const {
  const Now now(*this);
  if (!now.has(o_.self) || !now.has(dev)) return offset;
  return world::land(now.world, now.map, o_.self, side, offset, dev);
}

layout::Edges LayoutSync::neighbors(const std::string &id) const {
  const auto st = stretches(id);
  layout::Edges o;
  for (const Side s : kEach) o.side[s] = longest(st.side[s]);
  return o;
}

std::string LayoutSync::across(Side side, const std::string &id) const { return side == NoSide ? "" : neighbors(id).side[side]; }

Side LayoutSync::sideTo(const std::string &to, const std::string &from) const {
  const auto st = stretches(from);
  Side best = NoSide;
  double most = 0;
  for (const Side s : kEach) {
    double len = 0;
    for (const auto &x : st.side[s]) if (x.dev == to) len += x.to - x.from;
    if (len > most) most = len, best = s;
  }
  return best;
}

// ---- edits ----

std::optional<world::Place> LayoutSync::move(const std::string &id, double x, double y, double snap) {
  if (id.empty() || !among(known(), id) || !std::isfinite(x) || !std::isfinite(y)) return {};
  Now now(*this);
  const world::Map m{now.displays, now.world.keys(), now.map.phone, now.map.present, now.map.rules};
  const world::Place at = world::drop(now.world, m, id, x, y, std::isfinite(snap) ? snap : 60);
  world::World dropped = now.world;
  dropped[id] = at;
  for (const auto &[k, p] : world::settle(dropped, now.displays, m.ids, m.phone, id)) now.world[k] = p; // the rest close up around it
  const auto r = layout::arrange(now.view, world::keep(now.view.world, now.world, id, now.displays, m.ids, m.phone), o_.self);
  if (!r.ok) return {};
  commit(layout::keepUnknown(r.layout, layout_, known()));
  return at;
}

bool LayoutSync::setWhole(const std::string &id, bool on) {
  const auto r = layout::setWhole(layout_, id, on, o_.self);
  if (r.ok) commit(r.layout);
  return r.ok;
}

bool LayoutSync::setSkip(bool on) {
  const auto r = layout::setSkip(layout_, on, o_.self);
  if (r.ok) commit(r.layout);
  return r.ok;
}

bool LayoutSync::resetWorld() {
  if (layout_.world.empty()) return false;
  layout::Layout l = layout_;
  l.world = {}, l.rev++, l.by = o_.self;
  commit(l);
  return true;
}

bool LayoutSync::place(const std::string &id, double x, double y) {
  if (id.empty() || !among(known(), id)) return false;
  const auto r = layout::place(view(), id, x, y, o_.self);
  if (r.ok) commit(layout::keepUnknown(r.layout, layout_, known())); // devices only others know stay on it
  return r.ok;
}

bool LayoutSync::remove(const std::string &id) {
  if (id.empty() || !layout_.cells.has(id)) return false;
  Ids ids = known();
  if (!among(ids, id)) ids.push_back(id); // a forgotten one still has its cell
  commit(layout::keepUnknown(layout::remove(layout::view(layout_, ids), id, o_.self), layout_, ids));
  return true;
}

std::string LayoutSync::setCells(const Json &cells) {
  const auto r = layout::setCells(view(), cells, o_.self);
  if (r.ok) commit(layout::keepUnknown(r.layout, layout_, known()));
  return r.error;
}

bool LayoutSync::importIfNewer(const Json &layout) {
  auto next = accept(layout);
  if (!next || !layout::newer(*next, layout_)) return false;
  adopt(std::move(*next));
  publish();
  return true;
}

// ---- what's stored and sent ----

Json LayoutSync::get() const { return layout_.rev > 0 ? layout::json(layout::normalize(layout_)) : Json(); }
layout::Layout LayoutSync::view() const { return layout::view(layout_, known()); }

Json LayoutSync::state() const {
  const Now now(*this);
  const auto ids = now.world.keys();
  const auto texts = [](const Ids &l) {
    Json o = Json::List{};
    for (const std::string &x : l) o.push(x);
    return o;
  };
  Json cells = kNone, targets = kNone, reach = kNone, drawn = Json::List{};
  for (const auto &[id, c] : now.view.cells) {
    cells.set(id, Json{{"x", c.x}, {"y", c.y}});
    Json l = Json::List{};
    for (const auto &t : layout::targets(now.view, id)) l.push(Json::number(t.x) + "," + Json::number(t.y));
    targets.set(id, std::move(l));
  }
  for (const auto &[id, r] : layout::reach(now.view, o_.self, o_.canDrive, o_.endsChain)) reach.set(id, r);
  for (const std::string &id : sorted(now.view.cells.keys())) drawn.push(Json{{"id", id}, {"x", now.view.cells.at(id).x}, {"y", now.view.cells.at(id).y}});
  const auto g = layout::grid(now.view);

  Json monitors = Json::List{}, online = kNone, edges = Json::List{}, blocked = Json::List{}, phones = Json::List{};
  for (const auto &m : world::placed(now.world, now.displays, ids, now.map.phone))
    monitors.push(Json{{"dev", m.dev}, {"id", m.id}, {"x", m.x}, {"y", m.y}, {"w", m.w}, {"h", m.h}});
  for (const std::string &id : ids) {
    online.set(id, present(id));
    if (isPhone(id)) phones.push(id);
  }
  const auto st = now.stretches(o_.self);
  for (const Side s : kEach)
    for (const auto &x : st.side[s]) edges.push(Json{{"side", kSides[s]}, {"from", x.from}, {"to", x.to}, {"at", x.at}, {"dev", x.dev}, {"gap", x.gap}});
  // Red on the map: wherever a computer that isn't connected stops the pointer of one that is, each piece once.
  Ids seen;
  for (const std::string &id : ids) {
    if (!present(id) || isPhone(id)) continue;
    for (const auto &b : (id == o_.self ? st : now.stretches(id)).blocked) {
      std::string k = std::string(kSides[b.side]) + "," + Json::number(b.at) + "," + Json::number(b.from) + "," + Json::number(b.to);
      if (among(seen, k)) continue;
      seen.push_back(std::move(k));
      blocked.push(Json{{"side", kSides[b.side]}, {"from", b.from}, {"to", b.to}, {"at", b.at}, {"dev", b.dev}, {"by", id}});
    }
  }
  return Json{{"rev", layout_.rev}, {"by", layout_.by}, {"cells", std::move(cells)},
    {"grid", Json{{"minX", g.minX}, {"maxX", g.maxX}, {"minY", g.minY}, {"maxY", g.maxY}, {"cells", std::move(drawn)}}},
    {"targets", std::move(targets)}, {"reach", std::move(reach)},
    {"map", Json{{"arranged", !layout_.world.empty()}, {"skip", skips()}, {"whole", texts(layout_.whole)}, {"world", world::json(now.world)}, {"monitors", std::move(monitors)},
      {"online", std::move(online)}, {"edges", std::move(edges)}, {"blocked", std::move(blocked)}, {"phones", std::move(phones)}}}};
}

void LayoutSync::commit(const layout::Layout &l) {
  layout_ = layout::normalize(l);
  o_.store(get());
  publish();
  o_.onChange();
}

void LayoutSync::adopt(layout::Layout l) {
  layout_ = std::move(l);
  o_.store(get());
  o_.onChange();
}

Ids LayoutSync::known() const { // each once
  Ids o{o_.self};
  for (const std::string &id : o_.knownIds()) if (!id.empty() && !among(o, id)) o.push_back(id);
  return o;
}

void LayoutSync::publish() {
  Json l = get();
  pool_.publish(Json{{"t", "layout"}, {"layout", l.kind() == Json::Null ? layout::json({}) : std::move(l)}});
}

void LayoutSync::onLayout(const Json &m, const std::string &from) {
  if (!pool_.receive(from, m)) return;
  auto in = accept(m["layout"]);
  if (in && layout::newer(*in, layout_)) adopt(std::move(*in));
}

void LayoutSync::onWelcome(const std::string &id) { // it gets our monitors, and our map once there is one
  const auto peers = o_.peers();
  if (std::none_of(peers.begin(), peers.end(), [&](const auto &p) { return p.id == id; })) return;
  publishDisplays();
  if (layout_.rev >= 1) publish();
}

} // namespace td
