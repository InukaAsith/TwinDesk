// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "meshedges.h"
#include "js.h"

namespace td {

namespace {
const char *const kRemote[] = {"notifs"}; // whose cells any device may change (Notifications › Across devices)
constexpr int64_t kAgain = 60000;
constexpr size_t kMost = 32;
const Json kObject{std::initializer_list<std::pair<std::string, Json>>{}};
bool has(const std::vector<std::string> &l, const std::string &x) { return std::find(l.begin(), l.end(), x) != l.end(); }
void add(std::vector<std::string> &l, const std::string &x) { if (!x.empty() && !has(l, x)) l.push_back(x); }
bool remote(const std::string &key) { return std::any_of(std::begin(kRemote), std::end(kRemote), [&](const char *k) { return key == k; }); }
const char *way(bool out) { return out ? "out" : "in"; }
} // namespace

const MeshEdges::Feature *MeshEdges::feature(const std::string &key) const {
  for (const Feature &f : o_.features) if (f.key == key) return &f;
  return nullptr;
}
const MeshEdges::Said *MeshEdges::said(const std::string &id) const {
  for (const auto &x : by_) if (x.first == id) return &x.second;
  return nullptr;
}
bool MeshEdges::up(const std::string &id) const { return has(o_.connected(), id); }

// Our side of a pair: a way without a switch is on.
MeshEdges::Side MeshEdges::mine(const std::string &id, const std::string &key, bool out) const {
  const Feature *f = feature(key);
  return !f ? Unknown : !(out ? f->out : f->in) || o_.consent(id, key, way(out)) ? On : Off;
}
bool MeshEdges::open(const std::string &key, bool out) const { return remote(key) && feature(key) && o_.consent("", key, way(out)); }

Json MeshEdges::whole() const {
  std::vector<std::string> ids;
  for (const auto &id : o_.known()) add(ids, id);
  const auto connected = o_.connected();
  for (const auto &id : connected) add(ids, id);
  ids.erase(std::remove(ids.begin(), ids.end(), o_.self), ids.end());
  if (ids.size() > kMost) ids.resize(kMost);
  Json pairs = kObject, l = Json::List{}, opens = kObject;
  for (const auto &id : ids) {
    Json p = kObject;
    for (const Feature &f : o_.features) p.set(f.key, Json{{"out", mine(id, f.key, true) == On}, {"in", mine(id, f.key, false) == On}});
    pairs.set(id, std::move(p));
  }
  for (size_t k = 0; k < std::min(kMost, connected.size()); k++) l.push(connected[k]);
  for (const char *k : kRemote) if (feature(k)) opens.set(k, Json{{"out", open(k, true)}, {"in", open(k, false)}});
  return Json{{"t", "mesh.edges"}, {"pairs", std::move(pairs)}, {"up", std::move(l)}, {"open", std::move(opens)}, {"selected", o_.selected()}};
}

void MeshEdges::tick() {
  const Json m = whole();
  std::string key = m.text();
  if (key == key_ && clock_.now() - at_ < kAgain) return;
  key_ = std::move(key), at_ = clock_.now();
  pool_.publish(m);
}

void MeshEdges::message(const Json &m, const std::string &from) { m["t"].is("mesh.cell") ? cell(m, from) : heard(m, from); }

// Another device changes our side of our pair with `peer`, from its own matrix.
void MeshEdges::cell(const Json &m, const std::string &from) {
  const std::string &key = m["key"].s(), &peer = m["peer"].s();
  const bool out = m["dir"].is("out");
  if (!remote(key) || !(out || m["dir"].is("in")) || m["on"].kind() != Json::Bool || peer.empty() || js::length(peer) > 64 || peer == o_.self) return;
  if (!up(from) || peer == o_.selected() || !open(key, out)) return; // the selected one's pair is the switches of the page itself
  o_.set(peer, key, way(out), m["on"].yes());
  again();
}

void MeshEdges::heard(const Json &raw, const std::string &from) {
  const auto got = pool_.receive(from, raw);
  if (!got || (*got)["o"].kind() != Json::String || (*got)["o"].is(o_.self)) return;
  Said s;
  const auto side = [](const Json &v) { return v.kind() != Json::Bool ? Unknown : v.yes() ? On : Off; };
  size_t n = 0;
  for (const auto &[id, p] : raw["pairs"].map()) {
    if (++n > kMost) break;
    if (p.kind() != Json::Object && p.kind() != Json::Array) continue;
    auto &mine = s.pairs[id];
    for (const Feature &f : o_.features) if (const Json &v = p[f.key]; v.kind() == Json::Object || v.kind() == Json::Array) mine[f.key] = {side(v["out"]), side(v["in"])};
  }
  for (const Json &x : raw["up"].list()) if (x.kind() == Json::String && s.up.size() < kMost) s.up.push_back(x.s());
  for (const char *k : kRemote) if (const Json &o = raw["open"][k]; o.kind() == Json::Object || o.kind() == Json::Array) s.open[k] = {o["out"].yes(), o["in"].yes()};
  s.selected = js::cut(raw["selected"].s(), 64);
  const std::string &who = (*got)["o"].s();
  for (auto &x : by_) if (x.first == who) return void(x.second = std::move(s));
  by_.emplace_back(who, std::move(s));
}

// u's side of its pair with v: ours, else what u said, else what v said of the other way (both ends agree), else unknown.
MeshEdges::Side MeshEdges::side(const std::string &u, const std::string &v, const std::string &key, bool out) const {
  if (u == o_.self) return mine(v, key, out);
  const auto told = [&](const std::string &a, const std::string &b, bool way) {
    const Said *s = said(a);
    if (!s) return Unknown;
    const auto p = s->pairs.find(b);
    if (p == s->pairs.end()) return Unknown;
    const auto f = p->second.find(key);
    return f == p->second.end() ? Unknown : way ? f->second.first : f->second.second;
  };
  if (const Side own = told(u, v, out); own != Unknown) return own;
  return v == o_.self ? mine(u, key, !out) : told(v, u, !out);
}
bool MeshEdges::linked(const std::string &u, const std::string &v) const {
  if (u == o_.self || v == o_.self) return up(u == o_.self ? v : u);
  const Said *a = said(u), *b = said(v);
  return (a && has(a->up, v)) || (b && has(b->up, u));
}
bool MeshEdges::canSet(const std::string &u, const std::string &v, const std::string &key, bool out) const {
  if (u == o_.self) return v != o_.selected() && feature(key);
  const Said *s = said(u);
  if (!s || !up(u) || (!s->selected.empty() && s->selected == v)) return false;
  const auto o = s->open.find(key);
  return o != s->open.end() && (out ? o->second.first : o->second.second);
}

bool MeshEdges::setCell(const std::string &from, const std::string &to, const std::string &key, bool on) {
  if (!remote(key) || from == to) return false;
  struct One { const std::string &u, &v; bool out, can; };
  One l[] = {{from, to, true, false}, {to, from, false, false}};
  for (One &x : l) x.can = canSet(x.u, x.v, key, x.out);
  // On needs both sides on; off needs one of them off: each that can be is.
  if (on ? !std::all_of(std::begin(l), std::end(l), [&](const One &x) { return x.can || side(x.u, x.v, key, x.out) == On; }) : !l[0].can && !l[1].can) return false;
  for (const One &x : l) {
    if (!x.can || side(x.u, x.v, key, x.out) == (on ? On : Off)) continue;
    if (x.u == o_.self) o_.set(x.v, key, way(x.out), on);
    else o_.send(x.u, Json{{"t", "mesh.cell"}, {"peer", x.v}, {"key", key}, {"dir", way(x.out)}, {"on", on}});
  }
  return again(), true;
}

Json MeshEdges::view() const {
  std::vector<std::string> ids{o_.self};
  for (const auto &id : o_.known()) add(ids, id);
  for (const auto &x : by_) add(ids, x.first);
  if (ids.size() > kMost) ids.resize(kMost);
  Json features = Json::List{}, devices = Json::List{}, cells = kObject;
  for (const std::string &id : ids) {
    const std::string name = o_.name(id);
    devices.push(Json{{"id", id}, {"name", id != o_.self && name.empty() ? js::cut(id, 8) : name}, {"os", o_.os(id)}, {"self", id == o_.self}, {"said", id == o_.self || said(id)}});
  }
  for (const Feature &f : o_.features) {
    features.push(f.key);
    Json l = Json::List{};
    for (const std::string &u : ids) for (const std::string &v : ids) {
      if (u == v) continue;
      const Side out = side(u, v, f.key, true), in = side(v, u, f.key, false);
      const bool on = out == On && in == On, live = on && linked(u, v);
      Json why;
      if (out == Off) why = Json{{"key", "{from} doesn’t send it to {to}"}};
      else if (in == Off) why = Json{{"key", "{to} doesn’t take it from {from}"}};
      else if (!on) why = Json{{"key", "Not known: {who} runs an older TwinDesk"}, {"who", out == Unknown ? u : v}};
      else if (!live) why = Json{{"key", "On, not connected now"}};
      const std::string mine = u == o_.self ? "out" : v == o_.self ? "in" : "";
      Json c{{"from", u}, {"to", v}, {"on", on}, {"live", live}, {"why", why}, {"mine", mine}};
      if (!mine.empty()) c.set("ours", (mine == "out" ? out : in) == On);
      if (remote(f.key)) {
        const bool a = canSet(u, v, f.key, true), b = canSet(v, u, f.key, false);
        c.set("edit", mine.empty() && (on ? a || b : (a || out == On) && (b || in == On)));
      }
      l.push(std::move(c));
    }
    cells.set(f.key, std::move(l));
  }
  return Json{{"features", features}, {"devices", devices}, {"cells", cells}};
}

} // namespace td
