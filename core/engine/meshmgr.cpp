// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A grant lives on the computer that gave it. What the others publish is for the page.
#include "meshmgr.h"
#include "jstext.h"
#include <charconv>

namespace td {
namespace {
using S = std::string;
constexpr size_t limit = 10;
constexpr int republish = 60000, replyMs = 8000, afterMs = 1500, askMs = 90000;
constexpr const char *perms[] = {"power", "unlock"};
constexpr const char *actions[] = {"lock", "sleep", "restart", "shutdown"};

bool valid(const S &id) {
  return !id.empty() && id.size() <= 64 && id.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-") == S::npos;
}
S str(const Json &v, size_t n = 64) { return js::cut(v.s(), n); }
S label(const Json &d) {
  auto s = str(d["name"]);
  return s.empty() ? str(d["id"], 8) : s;
}
Json cleanCan(const Json &c) {
  Json out({});
  for (auto k : actions)
    if (c[k].yes()) out.set(k, true);
  return out;
}
Json clean(const Json &g, bool named = false, bool picked = false) {
  Json out({});
  auto add = [&](const S &id, const Json &p) {
    if (!valid(id)) return;
    if (picked) {
      out.set(id, Json{{"unlock", bool(p["unlock"])}});
      return;
    }
    if (!p["power"].yes() && !p["unlock"].yes()) return;
    Json v({});
    if (named) v.set("name", str(p["name"]));
    for (auto k : perms)
      if (p[k].yes()) v.set(k, true);
    if (named) v.set("at", js::number(p["at"]));
    out.set(id, v);
  };
  for (const auto &x : g.map()) {
    add(x.first, x.second);
    if (out.map().size() == limit) break;
  }
  for (size_t i = 0; i < g.list().size() && out.map().size() < limit; i++) add(std::to_string(i), g.at(i));
  return out;
}
Json wakes(const Json &ids) {
  Json out = Json::List{};
  for (auto &x : ids.list())
    if (valid(x.s())) {
      out.push(x);
      if (out.list().size() == limit) break;
    }
  return out;
}
Json batt(const Json &b) {
  auto integer = [](const Json &v) { return v.kind() == Json::Number && std::floor(v.num()) == v.num(); };
  const auto &v = integer(b["level"]) ? b["level"] : b["battery"];
  if (!integer(v) || v.num() < 0 || v.num() > 100) return {};
  return Json{{"level", v}, {"charging", b["charging"].yes()}};
}
S base36(int64_t n) {
  char b[32];
  return S(b, std::to_chars(b, b + sizeof b, n, 36).ptr);
}
}

Json MeshMgr::normalize(const Json &m) {
  return Json{{"on", m["on"].yes()},
              {"picked", clean(m["picked"], false, true)},
              {"grants", clean(m["grants"], true)},
              {"asks", clean(m["asks"], true)}};
}
MeshMgr::MeshMgr(Clock &c, Hooks h, const Json &settings)
    : clock_(c), h_(std::move(h)), mgr_(h_.self, c.now(), [this] { return peers(); }), manage_(h_.self, c.now(), [this] { return peers(); }) {
  apply(settings);
}
MeshMgr::~MeshMgr() {
  alive_.reset();
  for (int t : timers_) clock_.cancel(t);
}
void MeshMgr::apply(const Json &m) {
  cfg_ = normalize(m);
  if (!h_.canManage && cfg_["on"]) {
    cfg_.set("on", false);
    h_.save(cfg_);
  }
}
void MeshMgr::save() {
  h_.save(cfg_);
  sent_.clear();
  publish();
  h_.change();
}
std::vector<clip::PoolPeer> MeshMgr::peers() const {
  std::vector<clip::PoolPeer> out;
  for (auto &id : h_.mesh())
    if (!h_.phone(id)) out.push_back({id, true, [this, id](const Json &m) { return h_.send(id, m); }});
  return out;
}
bool MeshMgr::direct(const S &id) const { return h_.connected(id) && !h_.phone(id); }
S MeshMgr::name(const S &id) const {
  if (id == h_.self) return js::cut(h_.name(), 64);
  auto all = h_.devices();
  for (auto &d : all.list())
    if (d["id"].is(id)) return label(d);
  return js::cut(id, 8);
}
bool MeshMgr::setOn(bool on) {
  if (on && !h_.canManage) return false;
  if (!on)
    for (auto &p : cfg_["picked"].map()) offer(p.first, "power", false);
  cfg_.set("on", on);
  if (!on) cfg_.set("picked", Json({}));
  h_.log(S("[mgr] mesh manager mode ") + (on ? "on" : "off") + " here");
  save();
  return true;
}
bool MeshMgr::pick(const S &id, bool on) {
  if (!cfg_["on"] || !valid(id) || id == h_.self || h_.phone(id)) return false;
  auto &p = cfg_.ref("picked");
  if (on) {
    if (!p[id] && p.map().size() >= limit) return false;
    p.set(id, Json{{"unlock", bool(p[id]["unlock"])}});
  } else
    p.erase(id);
  offer(id, "power", on);
  save();
  return true;
}
bool MeshMgr::setUnlock(const S &id, bool on) {
  if (!cfg_["on"] || !cfg_["picked"][id]) return false;
  if (on && (!device(id)["pro"] || !granted(id, "power"))) return false;
  cfg_.ref("picked").ref(id).set("unlock", on);
  offer(id, "unlock", on);
  save();
  return true;
}
void MeshMgr::offer(const S &id, const S &perm, bool on) {
  if (direct(id)) h_.send(id, Json{{"t", "mgr.offer"}, {"perm", perm}, {"on", on}});
}
void MeshMgr::welcome(const S &id) {
  batterySent_.clear();
  sent_.clear();
  tick();
  const auto &p = cfg_["picked"][id];
  if (!cfg_["on"] || !p) return;
  if (!granted(id, "power")) offer(id, "power", true);
  if (p["unlock"] && !granted(id, "unlock")) offer(id, "unlock", true);
}
const Json &MeshMgr::device(const S &id) const {
  static const Json none;
  auto it = by_.find(id);
  return it == by_.end() ? none : it->second;
}
bool MeshMgr::granted(const S &id, const S &perm) const { return device(id)["grants"][h_.self][perm].yes(); }
void MeshMgr::act(const S &to, const S &action, Done cb) {
  auto done = [this, cb = std::move(cb)](Json r) {
    last_ = r["ok"] ? "" : r["why"].s();
    h_.change();
    cb(std::move(r));
  };
  auto no = [&](const char *why) { done(Json{{"ok", false}, {"why", why}}); };
  if (!cfg_["on"]) return no("notmgr");
  if (action != "wake" && std::find(std::begin(actions), std::end(actions), action) == std::end(actions)) return no("unknown");
  if (!granted(to, "power")) return no("revoked");
  if (action == "wake") {
    if (direct(to) || !h_.wake(to)) return no("nothing");
    return done(Json{{"ok", true}});
  }
  if (!direct(to)) return no("offline");
  const auto rid = "m" + base36(clock_.now()) + h_.suffix();
  h_.log("[mgr] asking " + name(to) + " to " + action);
  // Each request keeps its own timeout even if two random request IDs coincide.
  auto timer = std::make_shared<int>();
  *timer = clock_.after(replyMs, [this, rid, timer, done, life = std::weak_ptr<bool>(alive_)] {
    if (life.expired()) return;
    timers_.erase(*timer);
    waiting_.erase(rid);
    done(Json{{"ok", false}, {"why", "timeout"}});
  });
  timers_.insert(*timer);
  waiting_[rid] = {to, *timer, std::move(done)};
  h_.send(to, Json{{"t", "mgr.cmd"}, {"rid", rid}, {"do", action}});
}
bool MeshMgr::answer(const S &id, const S &perm, bool yes) {
  auto &asks = cfg_.ref("asks");
  if ((perm != "power" && perm != "unlock") || !asks[id][perm]) return false;
  asks.ref(id).erase(perm);
  if (!asks[id]["power"] && !asks[id]["unlock"]) asks.erase(id);
  if (yes) {
    auto &g = cfg_.ref("grants");
    if (perm == "unlock" && !g[id]["power"]) {
      save();
      return false;
    }
    auto &p = g.ref(id);
    p.set("name", name(id));
    p.set(perm, true);
    p.set("at", clock_.now());
    h_.log("[mgr] " + name(id) + " accepted here as a mesh manager: " + perm);
  }
  save();
  return true;
}
bool MeshMgr::revoke(const S &id) {
  if (!cfg_["grants"][id] && !cfg_["asks"][id]) return false;
  cfg_.ref("grants").erase(id);
  cfg_.ref("asks").erase(id);
  h_.log("[mgr] " + name(id) + " revoked here");
  save();
  return true;
}
bool MeshMgr::may(const S &id, const S &perm) const { return cfg_["grants"][id][perm].yes() && device(id)["mgr"].yes(); }
bool MeshMgr::mayUnlock(const S &id) const { return h_.pro && may(id, "unlock") && direct(id); }

void MeshMgr::publish() {
  Json m{{"mgr", cfg_["on"]},           {"pro", h_.pro},        {"can", cleanCan(h_.can())}, {"grants", clean(cfg_["grants"])},
         {"asks", clean(cfg_["asks"])}, {"locked", h_.locked()}};
  if (cfg_["on"]) m.set("wakes", wakes(h_.wakes()));
  const auto key = m.text();
  bool changed = sent_ != key;
  if (changed || clock_.now() - sentAt_ >= republish) {
    sent_ = key;
    sentAt_ = clock_.now();
    m.set("t", "mgr.dev");
    mgr_.publish(m);
    if (changed) h_.change();
  }
}
void MeshMgr::tick() {
  Json m{{"t", "mesh.dev"}};
  if (auto b = batt(h_.battery())) m.set("batt", b);
  const auto key = m.text();
  bool changed = batterySent_ != key;
  if (changed || clock_.now() - batteryAt_ >= republish) {
    batterySent_ = key;
    batteryAt_ = clock_.now();
    manage_.publish(m);
    if (changed) push();
  }
  publish();
}

bool MeshMgr::message(const Json &m, const S &from) {
  const auto &t = m["t"];
  if (t.is("mgr.dev") || t.is("mesh.dev")) {
    if (h_.phone(from)) return true;
    auto r = (t.is("mgr.dev") ? mgr_ : manage_).receive(from, m);
    if (!r) return true;
    const S &o = (*r)["o"].s();
    if (t.is("mesh.dev")) {
      batteries_[o] = batt(m["batt"]);
      push();
      return true;
    }
    Json d{{"mgr", m["mgr"].yes()},    {"pro", m["pro"].yes()},       {"can", cleanCan(m["can"])},  {"grants", clean(m["grants"])},
           {"asks", clean(m["asks"])}, {"locked", m["locked"].yes()}, {"wakes", wakes(m["wakes"])}, {"at", clock_.now()}};
    bool changed = device(o).text() != d.text();
    by_[o] = std::move(d);
    if (!m["mgr"].yes() && (cfg_["grants"][o] || cfg_["asks"][o])) {
      cfg_.ref("grants").erase(o);
      cfg_.ref("asks").erase(o);
      h_.log("[mgr] " + name(o) + " is no longer a mesh manager");
      save();
    } else if (changed)
      h_.change();
  } else if (t.is("mgr.offer"))
    heardOffer(m, from);
  else if (t.is("mgr.cmd"))
    command(m, from);
  else if (t.is("mgr.res")) {
    auto rid = str(m["rid"], 40);
    auto w = waiting_.find(rid);
    if (w != waiting_.end() && w->second.to == from) finish(rid, Json{{"ok", m["ok"].yes()}, {"why", str(m["why"], 20)}});
  } else if (t.is("mesh.ask")) {
    if (h_.phone(from)) {
      auto it = std::find_if(watchers_.begin(), watchers_.end(), [&](auto &x) { return x.first == from; });
      auto v = phoneView();
      Watch w{clock_.now(), v.text()};
      if (it == watchers_.end())
        watchers_.emplace_back(from, w);
      else
        it->second = w;
      v.set("t", "mesh.view");
      h_.send(from, v);
    }
  } else if (t.is("mesh.do")) {
    if (h_.phone(from)) h_.send(from, Json{{"t", "mesh.done"}, {"rid", str(m["rid"], 40)}, {"ok", false}, {"why", "off"}});
  } else
    return false;
  return true;
}
void MeshMgr::heardOffer(const Json &m, const S &from) {
  if (h_.phone(from) || !valid(from)) return;
  const S &perm = m["perm"].s();
  if (perm != "power" && perm != "unlock") return;
  if (!m["on"].yes()) {
    bool changed = false;
    for (auto k : {"asks", "grants"}) {
      auto &g = cfg_.ref(k);
      if (!g[from]) continue;
      for (auto p : perms)
        if ((perm == "power" || perm == p) && g[from][p]) {
          g.ref(from).erase(p);
          changed = true;
        }
      if (!g[from]["power"] && !g[from]["unlock"]) g.erase(from);
    }
    if (changed) save();
    return;
  }
  const auto &g = cfg_["grants"][from];
  if (perm == "unlock" && (!h_.pro || !g["power"])) return;
  if (g[perm]) return;
  auto &asks = cfg_.ref("asks");
  if (!asks[from] && asks.map().size() >= limit) return;
  auto &a = asks.ref(from);
  a.set("name", name(from));
  a.set(perm, true);
  a.set("at", clock_.now());
  h_.log("[mgr] " + name(from) + " asks to " + (perm == "power" ? "manage" : "unlock") + " this computer: waiting for an answer here");
  save();
}
void MeshMgr::command(const Json &m, const S &from) {
  auto reply = [&](const char *why) {
    Json r{{"t", "mgr.res"}, {"rid", str(m["rid"], 40)}, {"ok", !why}};
    if (why) r.set("why", why);
    h_.send(from, r);
  };
  const S &a = m["do"].s();
  if (h_.phone(from)) return reply("revoked");
  if (std::find(std::begin(actions), std::end(actions), a) == std::end(actions)) return reply("unknown");
  if (!may(from, "power")) return reply("revoked");
  if (!cleanCan(h_.can())[a]) return reply("cant");
  h_.log("[mgr] " + a + " from " + name(from) + " (mesh manager)");
  reply(nullptr);
  if (a == "lock") return h_.power(a);
  auto id = std::make_shared<int>();
  *id = clock_.after(afterMs, [this, id, a, life = std::weak_ptr<bool>(alive_)] {
    if (life.expired()) return;
    timers_.erase(*id);
    h_.power(a);
  });
  timers_.insert(*id);
}
void MeshMgr::finish(const S &rid, Json r) {
  auto it = waiting_.find(rid);
  if (it == waiting_.end()) return;
  auto w = std::move(it->second);
  waiting_.erase(it);
  timers_.erase(w.timer);
  clock_.cancel(w.timer);
  w.done(std::move(r));
}
Json MeshMgr::view() const {
  auto entries = [&](const Json &group) {
    Json list = Json::List{};
    for (auto &x : group.map()) {
      Json ps = Json::List{};
      for (auto p : perms)
        if (x.second[p]) ps.push(p);
      list.push(Json{{"id", x.first}, {"name", name(x.first)}, {"perms", ps}});
    }
    return list;
  };
  Json computers = Json::List{};
  auto all = h_.devices(), w = h_.wakes();
  if (cfg_["on"])
    for (auto &d : all.list()) {
      const auto &id = d["id"].s();
      if (id.empty() || id == h_.self || h_.phone(id)) continue;
      const auto &s = device(id), &p = cfg_["picked"][id];
      auto state = [&](const S &perm) { return granted(id, perm) ? "accepted" : s["asks"][h_.self][perm] ? "offered" : ""; };
      bool online = direct(id), power = granted(id, "power");
      bool wake = !online && power && std::any_of(w.list().begin(), w.list().end(), [&](const Json &v) { return v.is(id); });
      computers.push(Json{{"id", id},
                          {"name", label(d)},
                          {"online", bool(d["online"])},
                          {"direct", online},
                          {"said", by_.count(id) != 0},
                          {"pro", bool(s["pro"])},
                          {"picked", bool(p)},
                          {"wantUnlock", bool(p["unlock"])},
                          {"power", state("power")},
                          {"unlock", state("unlock")},
                          {"locked", bool(s["locked"])},
                          {"can", online && power ? s["can"] : Json({})},
                          {"wake", wake}});
      if (computers.list().size() == limit) break;
    }
  return Json{{"canManage", h_.canManage},         {"pro", h_.pro},          {"on", cfg_["on"]}, {"asks", entries(cfg_["asks"])},
              {"grants", entries(cfg_["grants"])}, {"computers", computers}, {"result", last_}};
}
void MeshMgr::closed(const S &id) {
  watchers_.erase(std::remove_if(watchers_.begin(), watchers_.end(), [&](auto &x) { return x.first == id; }), watchers_.end());
  push();
  h_.change();
}
void MeshMgr::push() {
  for (auto i = watchers_.begin(); i != watchers_.end();) {
    if (clock_.now() - i->second.at > askMs) {
      i = watchers_.erase(i);
      continue;
    }
    auto v = phoneView();
    auto k = v.text();
    if (i->second.key != k) {
      i->second.key = k;
      v.set("t", "mesh.view");
      h_.send(i->first, v);
    }
    ++i;
  }
}
Json MeshMgr::phoneView() const {
  Json devices = Json::List{};
  auto add = [&](Json d, const Json &b) {
    if (b) {
      d.set("battery", b["level"]);
      d.set("charging", b["charging"]);
    }
    devices.push(std::move(d));
  };
  add(Json{{"id", h_.self}, {"name", js::cut(h_.name(), 64)}, {"os", h_.os}, {"self", true}, {"online", true}}, batt(h_.battery()));
  auto all = h_.devices();
  for (auto &d : all.list()) {
    const auto &id = d["id"].s();
    if (id.empty() || id == h_.self || h_.phone(id)) continue;
    auto it = batteries_.find(id);
    add(Json{{"id", id}, {"name", label(d)}, {"os", str(d["os"], 10)}, {"self", false}, {"online", bool(d["online"])}},
        d["online"] && it != batteries_.end() ? it->second : Json());
    if (devices.list().size() == 33) break;
  }
  return Json{{"me", h_.self}, {"devices", devices}};
}
} // namespace td
