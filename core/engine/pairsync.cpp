// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "pairsync.h"
#include "js.h"

namespace td {

namespace {

const std::string kDirs[] = {"out", "in"};
constexpr size_t kAsks = 10;

const Json kEmpty{std::initializer_list<std::pair<std::string, Json>>{}}; // {}, where Json{} is null

struct Off {
  const char *feature, *dir;
};
const Off kGuard = {"terminal", "out"};
// A device met for the first time starts without these, whatever the one shown has.
const Off kFresh[] = {{"terminal", "out"}, {"terminal", "in"}, {"audio", "out"}, {"audio", "in"}};

bool object(const Json &v) { return v.kind() == Json::Object || v.kind() == Json::Array; }
bool boolean(const Json &v) { return v.kind() == Json::Bool; }
bool same(const Json &a, const Json &b) { return a.kind() == b.kind() && a.text() == b.text(); }
bool phoneOs(const std::string &os) { return os == "android" || os == "ios"; }
const std::string &other(const std::string &dir) { return kDirs[dir == "out"]; }

const PairFeature *find(const PairFeatures &l, const std::string &f) {
  for (const auto &x : l) if (x.name == f) return &x;
  return nullptr;
}
const PairValue *find(const PairValues &l, const std::string &k) {
  for (const auto &x : l) if (x.name == k) return &x;
  return nullptr;
}
Json at(const Json &settings, const PairPath &p) {
  const Json *v = &settings;
  for (const auto &k : p) v = &(*v)[k];
  return p.empty() ? Json() : *v;
}
// A switch as it is in the settings; null: there's none here.
Json switchAt(const Json &settings, const PairPath &p) { return p.empty() || !object(settings[p[0]]) ? Json() : Json(js::truthy(settings[p[0]][p[1]])); }
PairValues valuesWith(const PairValues &l, const PairFeatures &f, bool phone) {
  PairValues o;
  for (const auto &x : l) if ((phone || !x.phone) && (x.feature.empty() || find(f, x.feature))) o.push_back(x);
  return o;
}
Json current(const Json &settings, const PairFeatures &features, const PairValues &values) {
  Json o = kEmpty;
  o.set("values", kEmpty);
  for (const auto &f : features) {
    Json d = kEmpty;
    for (const auto &dir : kDirs) if (const Json v = switchAt(settings, f.dir(dir)); boolean(v)) d.set(dir, v);
    o.set(f.name, d);
  }
  for (const auto &x : values) if (const Json v = at(settings, x.path); v.kind() != Json::Null) o.ref("values").set(x.name, v);
  return o;
}
void sections(Json &s, const char *name) {
  if (!object(s[name])) s.set(name, kEmpty);
}

// A message as a pair, turned round to our side. `any`: the Mac's app with one device takes any `on` for a yes or no.
Json fromWire(const Json &m, const PairFeatures &features, const PairValues &values, bool any) {
  const PairValue *v = m["key"].kind() == Json::String ? find(values, m["key"].s()) : nullptr;
  if (v && v->allows(m["value"])) {
    Json one{};
    one.set(v->name, m["value"]);
    return Json{{"values", one}};
  }
  const Json &all = m["all"];
  if (object(all)) {
    Json o = kEmpty, vals = kEmpty;
    for (const auto &x : values) if (x.allows(all["values"][x.name])) vals.set(x.name, all["values"][x.name]);
    o.set("values", vals);
    for (const auto &f : features) {
      const Json &d = all[f.name];
      if (!object(d)) continue;
      Json mine = kEmpty;
      for (const auto &dir : kDirs) if (boolean(d[other(dir)])) mine.set(dir, d[other(dir)]);
      o.set(f.name, mine);
    }
    return o;
  }
  const PairFeature *f = m["feature"].kind() == Json::String ? find(features, m["feature"].s()) : nullptr;
  if (!f || !(m["dir"].is("out") || m["dir"].is("in")) || !(any || boolean(m["on"]))) return Json();
  Json o{}, d{};
  d.set(other(m["dir"].s()), js::truthy(m["on"]));
  o.set(f->name, d);
  return o;
}

Json tell(const std::string &f, const std::string &dir, const Json &on) { return Json{{"t", "pair.sync"}, {"feature", f}, {"dir", dir}, {"on", on}}; }
Json tell(const std::string &k, const Json &v) { return Json{{"t", "pair.sync"}, {"key", k}, {"value", v}}; }
Json tell(const Json &all) { return Json{{"t", "pair.sync"}, {"all", all}}; }

} // namespace

bool PairValue::allows(const Json &v) const {
  return std::any_of(allowed.begin(), allowed.end(), [&](const Json &x) { return same(x, v); });
}

PairFeatures pairFeatures(bool mac, const std::vector<std::string> &only) {
  PairFeatures o;
  for (const PairFeature &f : PairFeatures{
    {"clipboard", {"clipboard", "send"}, {"clipboard", "receive"}},
    {"notifs", {"notifs", "send"}, {"notifs", "receive"}},
    {"apps", mac ? PairPath{"apps", "offer"} : PairPath{"pcApps", "allow"}, mac ? PairPath{"papps", "on"} : PairPath{"macApps", "on"}},
    {"audio", {"audio", "send"}, {"audio", "receive"}},
    {"cursor", {"kvm", "driveOther"}, {"kvm", "beDriven"}},
    {"rezume", {"rezume", "send"}, {"rezume", "receive"}},
    {"remote", {}, {"remote", "allow"}},
    {"mic", {}, {"audio", "micReceive"}},
    {"terminal", {"terminal", mac ? "allowPc" : "allowMac"}, {"terminal", mac ? "connectPc" : "enabled"}},
    {"files", mac ? PairPath{} : PairPath{"files", "dropToMac"}, {"files", mac ? "acceptDrops" : "acceptFromMac"}},
  }) if (only.empty() || std::find(only.begin(), only.end(), f.name) != only.end()) o.push_back(f);
  return o;
}

PairValues pairValues(bool mac) {
  const Json::List both = {true, false};
  Json::List speeds = {0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3};
  if (mac) speeds.push_back(3.5), speeds.push_back(4);
  return {
    {"rezume", {"rezume", "on"}, both, false, "rezume"},
    {"pace", mac ? PairPath{"sharing", "pace"} : PairPath{"monitor", "pacing"}, {"fast", "smooth", "steady"}},
    {"res", mac ? PairPath{"streamMaxHeight"} : PairPath{"pcScreen", "maxHeight"}, {0, 720, 1080, 1440, 2160}, true},
    {"gestures", {"kvm", "gestures"}, both},
    {"syncPads", {"kvm", "syncPads"}, both},
    {"ble", {"kvm", "ble"}, both},
    {"keyboard", {"kvm", "keyboard"}, both},
    {"speed", {"kvm", "speed"}, speeds, true},
    {"reverseScroll", {"kvm", "reverseScroll"}, both, true},
  };
}

// ---- one device ----

PairSync::PairSync(Options o) : o_(std::move(o)), values_(pairValues(o_.mac)) { sections(o_.settings(), "pairSync"); }

PairValues PairSync::known() const { return valuesWith(values_, o_.features, (!o_.mac || o_.connected()) && phoneOs(o_.os())); } // Mac: gone, it isn't known any more what it was
Json PairSync::values() const { return current(o_.settings(), o_.features, known()); }

void PairSync::remember(const Json &vals) {
  if (peer_.empty()) return;
  o_.settings().ref("pairSync").set(peer_, vals);
  o_.save();
}

void PairSync::welcome(const std::string &id, bool host) {
  peer_ = id;
  const Json saved = o_.settings()["pairSync"][id];
  if (!o_.mac) last_ = values();
  if (object(saved)) adopt(restorable(saved));
  if (o_.mac) last_ = values();
  if (host) o_.send(tell(last_));
}

// ReZume isn't kept per pair: the host's wins. A pair from before its switch was shared may have both ways stuck off:
// they come back on, once.
Json PairSync::restorable(Json saved) {
  saved.erase("rezume");
  if (object(saved["values"]) && saved["values"].has("rezume")) return saved.ref("values").erase("rezume"), saved;
  const Json r = o_.settings()["rezume"];
  if (!find(o_.features, "rezume") || !js::truthy(r) || js::truthy(r["send"]) || js::truthy(r["receive"])) return saved;
  if (o_.mac) o_.apply("rezume", "out", true), o_.apply("rezume", "in", true);
  else o_.set("rezume", Json{{"send", true}, {"receive", true}}), last_ = values();
  return saved;
}

void PairSync::closed() {
  if (o_.mac) {
    if (object(last_) && !peer_.empty()) { // what only the pair had (a phone's) stays
      Json all = o_.settings()["pairSync"][peer_], vals = all["values"];
      const Json now = values();
      for (const auto &[k, v] : now["values"].map()) vals.set(k, v);
      for (const auto &[f, v] : now.map()) all.set(f, v);
      all.set("values", vals.kind() == Json::Object ? vals : kEmpty);
      remember(all);
    }
    if (!o_.connected()) peer_.clear();
    return;
  }
  if (object(last_)) check(), remember(values());
  last_ = Json(), peer_.clear();
}

void PairSync::message(const Json &m) {
  if (!o_.mac && !object(last_)) return;
  const Json mine = fromWire(m, o_.features, known(), o_.mac);
  if (object(mine)) adopt(mine);
}

// From the other one, or as we kept it: not told back.
void PairSync::adopt(const Json &vals) {
  Json now = values();
  const PairValues all = known();
  for (const auto &[k, v] : vals["values"].map()) {
    const PairValue *d = find(all, k);
    if (!d || (!o_.mac && !d->allows(v)) || same(now["values"][k], v)) continue;
    Json next = kEmpty; // in the switches' order, also one that had no value until now
    for (const auto &x : all) if (const Json &t = x.name == k ? v : now["values"][x.name]; t.kind() != Json::Null) next.set(x.name, t);
    now.set("values", next);
    if (o_.mac) {
      Json *to = &o_.settings();
      for (const auto &p : d->path) to = &to->ref(p);
      *to = v;
      o_.apply("value", k, v);
    } else {
      last_ = now;
      Json one{};
      one.set(d->path[1], v);
      o_.set(d->path[0], one);
    }
  }
  for (const auto &[f, v] : vals.map()) {
    const PairFeature *d = find(o_.features, f);
    if (!d) continue;
    for (const auto &dir : kDirs) {
      if (!boolean(v[dir]) || !boolean(now[f][dir]) || same(now[f][dir], v[dir])) continue;
      const PairPath &p = d->dir(dir);
      now.ref(f).set(dir, v[dir]);
      if (o_.mac) {
        o_.settings().ref(p[0]).set(p[1], v[dir]);
        o_.apply(f, dir, v[dir]);
      } else {
        last_ = now; // before it's set: the state push that brings must find nothing new
        Json one{};
        one.set(p[1], v[dir]);
        o_.set(p[0], one);
      }
    }
  }
  last_ = now;
  remember(now);
}

void PairSync::check() {
  if (!object(last_) || !o_.connected()) return;
  const Json now = values();
  bool changed = false;
  for (const auto &f : o_.features) for (const auto &dir : kDirs) {
    const Json &v = now[f.name][dir];
    if (!boolean(v) || same(v, last_[f.name][dir])) continue;
    changed = true;
    o_.send(tell(f.name, dir, v));
  }
  for (const auto &[k, v] : now["values"].map()) {
    if (same(v, last_["values"][k])) continue;
    changed = true;
    o_.send(tell(k, v));
  }
  last_ = now;
  if (changed) remember(now);
}

// ---- several ----

PairSyncMesh::PairSyncMesh(Options o, const std::string &shown) : o_(std::move(o)), shown_(shown) {
  sections(o_.settings(), "pairSync"), sections(o_.settings(), "pairAsk");
}

const PairFeature *PairSyncMesh::feature(const std::string &f) const { return find(o_.features, f); }
Json PairSyncMesh::flat(const std::string &f, const std::string &dir) const {
  const PairFeature *d = feature(f);
  return d ? switchAt(o_.settings(), d->dir(dir)) : Json();
}
PairValues PairSyncMesh::valuesFor(const std::string &id) const { return valuesWith(o_.values, o_.features, phoneOs(o_.os(id))); }
Json PairSyncMesh::snapshot(const std::string &id) const { return current(o_.settings(), o_.features, valuesFor(id)); }

Json PairSyncMesh::closed(Json pair) const {
  for (const Off &x : kFresh) if (const PairFeature *f = feature(x.feature); f && !f->dir(x.dir).empty()) pair.ref(x.feature).set(x.dir, false);
  return pair;
}
// A device met for the first time takes the settings, but nothing that lets it in.
Json PairSyncMesh::pairOf(const std::string &id) { return id == shown_ ? snapshot(id) : object(all()[id]) ? all()[id] : closed(snapshot(id)); }

bool PairSyncMesh::has(const std::string &id, const std::string &f, const std::string &dir) {
  return id == shown_ ? flat(f, dir).yes() : all()[id][f][dir].yes();
}

void PairSyncMesh::ask(const std::string &id, const std::string &f) {
  Json &a = o_.settings().ref("pairAsk");
  if (!object(a[id]) && a.map().size() >= kAsks) return;
  a.ref(id).set(f, o_.now());
  o_.save();
  if (o_.onAsk) o_.onAsk(id, f);
}
bool PairSyncMesh::unask(const std::string &id, const std::string &f) {
  Json &a = o_.settings().ref("pairAsk");
  if (!js::truthy(a[id][f])) return false;
  a.ref(id).erase(f);
  if (a[id].map().empty()) a.erase(id);
  o_.save();
  return true;
}
Json PairSyncMesh::asks() {
  Json::List o;
  for (const auto &[id, l] : o_.settings()["pairAsk"].map()) for (const auto &[f, when] : l.map())
    if (f == kGuard.feature && !has(id, f, kGuard.dir)) o.push_back(Json{{"id", id}, {"feature", f}, {"at", when.num()}});
  return o;
}

bool PairSyncMesh::answer(const std::string &id, const std::string &f, bool yes) {
  const std::string dir = kGuard.dir;
  const PairFeature *d = feature(f);
  if (f != kGuard.feature || !d || d->dir(dir).empty()) return false;
  unask(id, f);
  if (id == shown_) {
    if (yes && !flat(f, dir).yes()) o_.setFeature(f, dir, true), check();
    else if (!yes) o_.send(id, tell(f, dir, false));
  } else {
    Json add{}, v{};
    v.set(dir, yes), add.set(f, v);
    keep(id, add);
    o_.send(id, tell(f, dir, yes));
  }
  if (o_.onAsk) o_.onAsk(id, f);
  return true;
}

// What would let that device in here is taken out and kept as a request. `whole`: it told its whole pair.
void PairSyncMesh::screen(Json &add, const std::string &id, bool whole) {
  const std::string f = kGuard.feature, dir = kGuard.dir;
  if (!boolean(add[f][dir])) return;
  if (!add[f][dir].yes()) return void(unask(id, f));
  if (has(id, f, dir)) return;
  add.ref(f).erase(dir);
  if (!whole) add.erase(f);
  ask(id, f);
}

void PairSyncMesh::keep(const std::string &id, const Json &add) {
  Json cur = all()[id];
  if (!object(cur["values"])) cur.set("values", kEmpty);
  for (const auto &[k, v] : add["values"].map()) cur.ref("values").set(k, v);
  for (const auto &f : o_.features) {
    if (!object(add[f.name])) continue;
    Json d = cur[f.name].kind() == Json::Object ? cur[f.name] : kEmpty;
    for (const auto &dir : kDirs) if (boolean(add[f.name][dir])) d.set(dir, add[f.name][dir]);
    cur.set(f.name, d);
  }
  all().set(id, cur);
  o_.save();
  if (o_.onPair) o_.onPair(id);
}

// Into the settings, each with what comes of it; check() has nothing to tell of that.
void PairSyncMesh::mirror(const Json &pair, const std::string &id) {
  mirroring_ = true;
  for (const auto &f : o_.features) for (const auto &dir : kDirs) {
    const Json &v = pair[f.name][dir];
    if (boolean(v) && !f.dir(dir).empty() && !same(flat(f.name, dir), v)) o_.setFeature(f.name, dir, v.yes());
  }
  const Json now = snapshot(id)["values"];
  for (const auto &x : valuesFor(id)) {
    const Json &v = pair["values"][x.name];
    if (x.allows(v) && !same(now[x.name], v)) o_.setValue(x.name, v);
  }
  mirroring_ = false;
}

void PairSyncMesh::heard(const Json &m, const std::string &id) {
  const PairValues values = valuesFor(id);
  Json add = fromWire(m, o_.features, values, false);
  if (!object(add)) return;
  screen(add, id, add.has("values"));
  keep(id, add);
  if (id == shown_) mirror(add, id);
}

void PairSyncMesh::welcome(const std::string &id) {
  if (id == shown_) check();
  if (o_.role(id) == "guest") o_.send(id, tell(pairOf(id)));
}

void PairSyncMesh::show(const std::string &id) {
  if (id == shown_) return;
  check();
  shown_ = id;
  if (id.empty()) return;
  Json p = all()[id];
  if (object(p)) { // one its pair never had: off, not as the device shown before has it
    for (const Off &x : kFresh) if (const PairFeature *f = feature(x.feature); f && !f->dir(x.dir).empty() && !boolean(p[x.feature][x.dir])) p.ref(x.feature).set(x.dir, false);
  } else {
    p = closed(snapshot(id));
    keep(id, p);
  }
  mirror(p, id);
}

void PairSyncMesh::check() {
  const std::string id = shown_;
  if (id.empty() || mirroring_) return;
  const Json now = snapshot(id), was = all()[id];
  if (!object(was)) return keep(id, now);
  bool changed = false; // or new in a pair from before there was such a switch: kept, not told
  for (const auto &f : o_.features) for (const auto &dir : kDirs) {
    const Json &v = now[f.name][dir], &old = was[f.name][dir];
    if (!boolean(v) || same(v, old)) continue;
    changed = true;
    if (!boolean(old)) continue;
    if (f.name == kGuard.feature && dir == kGuard.dir) unask(id, f.name);
    o_.send(id, tell(f.name, dir, v));
  }
  for (const auto &[k, v] : now["values"].map()) {
    const Json &old = was["values"][k];
    if (same(v, old)) continue;
    changed = true;
    if (old.kind() != Json::Null) o_.send(id, tell(k, v));
  }
  if (changed) keep(id, now);
}

// ---- a device's switch ----

bool Consent::get(const std::string &id, const std::string &feature, const std::string &dir) const {
  const PairFeature *d = find(o_.features, feature);
  const bool flat = d && switchAt(o_.settings(), d->dir(dir)).yes();
  if (id.empty() || id == o_.selected()) return flat;
  const Json &v = o_.settings()["pairSync"][id][feature][dir];
  if (boolean(v)) return v.yes();
  for (const Off &x : kFresh) if (feature == x.feature && dir == x.dir) return false;
  return flat;
}
bool Consent::any(const std::vector<std::string> &ids, const std::string &feature, const std::string &dir) const {
  return std::any_of(ids.begin(), ids.end(), [&](const std::string &id) { return get(id, feature, dir); });
}
bool Consent::set(const std::string &id, const std::string &feature, const std::string &dir, bool on) {
  const PairFeature *d = find(o_.features, feature);
  if (id.empty() || id == o_.selected() || !d || d->dir(dir).empty()) return false;
  sections(o_.settings(), "pairSync");
  Json &all = o_.settings().ref("pairSync");
  if (!object(all[id])) all.set(id, Json{{"values", kEmpty}});
  Json &pair = all.ref(id);
  if (!object(pair[feature])) pair.set(feature, kEmpty);
  pair.ref(feature).set(dir, on);
  o_.save();
  o_.send(id, tell(feature, dir, on));
  changed(id);
  return true;
}
void Consent::changed(const std::string &id) {
  const auto l = onChange;
  for (const auto &fn : l) fn(id);
}

} // namespace td
