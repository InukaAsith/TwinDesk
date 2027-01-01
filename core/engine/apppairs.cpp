// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "apppairs.h"

namespace td {

namespace { const std::vector<std::string> kSeveral = {"clipboard", "notifs", "apps", "audio", "cursor", "terminal", "files"}; } // no ReZume or Remote there

namespace {
// Today's Mac has no switch for sending files: saying Linux's, which is off there, would turn off taking them on the other side.
PairFeatures ours(PairFeatures l) {
#ifdef __APPLE__
  for (PairFeature &f : l) if (f.name == "files") f.out = {};
#endif
  return l;
}
} // namespace

AppPairs::AppPairs(Clock &clock, bool several, Hooks h) : h_(std::move(h)), features_(ours(pairFeatures(false))) {
  if (!several) {
    PairSync::Options o;
    o.features = features_, o.settings = h_.settings, o.save = h_.save, o.set = h_.set;
    o.send = [this](const Json &m) { h_.send("", m); };
    o.connected = [this] { return h_.there(""); };
    o.os = [this] { return h_.os(""); };
    one_ = std::make_unique<PairSync>(std::move(o));
    return;
  }
  Consent::Options c;
  c.features = features_, c.settings = h_.settings, c.selected = h_.selected, c.save = h_.save;
  c.send = [this](const std::string &id, const Json &m) { h_.send(id, m); };
  consent_ = std::make_unique<Consent>(std::move(c));
  consent_->onChange.push_back(h_.changed);

  PairSyncMesh::Options o;
  o.features = ours(pairFeatures(false, kSeveral)), o.values = pairValues(false), o.settings = h_.settings, o.save = h_.save;
  o.send = [this](const std::string &id, const Json &m) { h_.send(id, m); };
  o.setFeature = [this](const std::string &f, const std::string &dir, bool on) {
    for (const PairFeature &x : features_) if (x.name == f) put(x.dir(dir), on);
  };
  o.setValue = [this](const std::string &k, const Json &v) {
    for (const PairValue &x : pairValues(false)) if (x.name == k) put(x.path, v);
  };
  o.role = [this](const std::string &id) { return !h_.there(id) ? "" : h_.host(id) ? "guest" : "host"; };
  o.os = h_.os, o.now = [&clock] { return clock.now(); };
  o.onPair = [this](const std::string &id) { consent_->changed(id); };
  o.onAsk = [this](const std::string &, const std::string &) { h_.push(); };
  many_ = std::make_unique<PairSyncMesh>(std::move(o), h_.selected());

  MeshEdges::Options e;
  e.self = h_.id, e.peers = h_.pool, e.connected = h_.connected, e.selected = h_.selected;
  for (const char *k : {"clipboard", "notifs", "audio", "files", "cursor", "terminal", "apps"})
    for (const PairFeature &x : features_) if (x.name == k) e.features.push_back({k, !x.out.empty(), !x.in.empty()});
  e.known = [this] {
    std::vector<std::string> l;
    const Json all = h_.peers();
    for (const char *way : {"y", ""}) for (const Json &p : all.list()) if (p["connected"].yes() ? *way : !*way && p["state"].is("via")) l.push_back(p["id"].s()); // ours first
    return l;
  };
  e.consent = [this](const std::string &id, const std::string &f, const std::string &dir) { return consent_->get(id, f, dir); };
  e.set = [this](const std::string &id, const std::string &f, const std::string &dir, bool on) { consent_->set(id, f, dir, on); };
  e.name = [this](const std::string &id) { return id == h_.id ? h_.name : peer(id)["name"].s(); };
  e.os = [this](const std::string &id) { return id == h_.id ? h_.system : peer(id)["os"].s(); };
  e.send = [this](const std::string &id, const Json &m) { h_.send(id, m); };
  edges_ = std::make_unique<MeshEdges>(clock, std::move(e));
}

void AppPairs::put(const PairPath &p, const Json &v) {
  if (p.empty()) return;
  Json one{std::initializer_list<std::pair<std::string, Json>>{}};
  one.set(p[1], v);
  h_.set(p[0], one);
}
Json AppPairs::peer(const std::string &id) const {
  const Json l = h_.peers();
  for (const Json &p : l.list()) if (p["id"].is(id)) return p;
  return {};
}

void AppPairs::welcome(const std::string &id) {
  if (one_) return one_->welcome(id, h_.host(id));
  many_->welcome(id), edges_->welcome();
}
void AppPairs::closed() { if (one_) one_->closed(); }
void AppPairs::show(const std::string &id) { if (many_) many_->show(id); }
void AppPairs::check() {
  if (one_) return one_->check();
  many_->check(), edges_->tick();
}
bool AppPairs::message(const Json &m, const std::string &from) {
  const std::string &t = m["t"].s();
  // What was switched here a moment ago goes first: taken in with theirs, it'd pass for told (today's loses it).
  if (t == "pair.sync") return one_ ? (one_->check(), one_->message(m)) : (many_->check(), many_->heard(m, from)), true;
  return edges_ && MeshEdges::ours(t) && (edges_->message(m, from), h_.push(), true);
}

bool AppPairs::may(const std::string &id, const char *feature, bool out) const { return consent_ && consent_->get(id, feature, out ? "out" : "in"); }
// The selected one's pair is the settings; another's is kept, and it's told.
bool AppPairs::set(const std::string &id, const std::string &feature, const std::string &dir, bool on) {
  if (dir != "out" && dir != "in") return false;
  for (const PairFeature &x : features_) {
    if (x.name != feature || x.dir(dir).empty()) continue;
    if (one_ || id == h_.selected()) put(x.dir(dir), on);
    else if (!id.empty()) consent_->set(id, feature, dir, on);
    return h_.push(), true;
  }
  return false;
}
void AppPairs::setCell(const Json &from, const Json &to, const Json &feature, const Json &on) {
  if (!edges_ || from.kind() != Json::String || to.kind() != Json::String || feature.kind() != Json::String || on.kind() != Json::Bool) return;
  edges_->setCell(from.s(), to.s(), feature.s(), on.yes());
  h_.push();
}

} // namespace td
