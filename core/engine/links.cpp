// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "links.h"
#include "js.h"
#include "routes.h"

namespace td {
namespace {

constexpr size_t kMost = 10;

Json object(std::initializer_list<std::pair<std::string, Json>> m) { return Json(m); }
bool whole(const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()) && v.num() == std::floor(v.num()); }
bool valid(const Json &p) {
  return p["macId"].kind() == Json::String && p["macId"] && p["token"].kind() == Json::String && p["fp"].kind() == Json::String && p["fp"] && p["address"].kind() == Json::String && p["address"] && whole(p["port"]);
}
bool known(const Json &os) {
  for (const char *x : {"mac", "win", "linux", "android", "ios"}) if (os.is(x)) return true;
  return false;
}

// Mac: an entry as stored; the first versions wrote `id` and `name`.
Json fromStored(const Json &e, const Json &fp, int64_t seen) {
  Json o{std::initializer_list<std::pair<std::string, Json>>{}};
  const auto put = [&](const char *k, const Json &v) { if (v.kind() != Json::Null) o.set(k, v); };
  put("macId", js::truthy(e["macId"]) ? e["macId"] : e["id"]);
  o.set("macName", js::truthy(e["macName"]) ? e["macName"] : js::truthy(e["name"]) ? e["name"] : Json(""));
  put("os", e["os"]), put("address", e["address"]), put("port", e["port"]), put("fp", fp), put("token", e["token"]);
  o.set("lastSeen", seen ? Json(seen) : js::truthy(e["lastSeen"]) ? e["lastSeen"] : Json(0));
  return o;
}

} // namespace

// ---- the links

Links::Links(Loop &loop, Quiet &quiet, MeshStore store, Options o, Events on) : loop_(loop), quiet_(quiet), store_(std::move(store)), o_(std::move(o)), on_(std::move(on)) {
  Json l = store_.read(file());
  if (o_.mac) {
    Json::List whole;
    for (const Json &x : l.list()) {
      const Json e = fromStored(x, x["fp"], 0);
      if (valid(e) && std::none_of(whole.begin(), whole.end(), [&](const Json &y) { return y["macId"].is(e["macId"].s()); })) whole.push_back(e);
    }
    l = whole;
  } else if (l.kind() != Json::Array) { // one host: how earlier versions kept it
    const Json old = store_.read("pairing.json");
    l = Json::List{};
    if (valid(old)) l.push(old), store_.write(file(), l);
  }
  for (const Json &e : l.list()) if (valid(e) && entries_.size() < kMost) entries_.push_back(e);
  for (const Json &e : entries_) put(e);
}
Links::~Links() {
  *alive_ = false;
  close();
}

std::vector<LinkPtr> Links::list() const {
  std::vector<LinkPtr> o;
  for (const auto &x : links_) o.push_back(x.second);
  return o;
}
LinkPtr Links::get(const std::string &id) const {
  for (const auto &x : links_) if (x.first == id) return x.second;
  return nullptr;
}
void Links::put(const Json &entry) { // a stored one twice: the later one, where the first was
  const std::string &id = entry["macId"].s();
  for (auto &x : links_) if (x.first == id) return void(x.second = make(entry));
  links_.emplace_back(id, make(entry));
}
void Links::erase(const std::string &id) {
  links_.erase(std::remove_if(links_.begin(), links_.end(), [&](const auto &x) { return x.first == id; }), links_.end());
}
void Links::bury(LinkPtr l) { loop_.post([l = std::move(l)] {}); }

LinkPtr Links::make(Json entry) {
  const auto self = std::make_shared<std::weak_ptr<Link>>();
  const std::weak_ptr<bool> alive = alive_;
  const auto with = [self, alive](const auto &fn) { // the link, while both it and we are there
    const auto a = alive.lock();
    const LinkPtr l = self->lock();
    if (a && *a && l) fn(l);
  };
  Link::Options o;
  o.id = o_.id, o.name = o_.name, o.win = o_.win, o.mac = o_.mac, o.mesh = true, o.rank = o_.rank, o.tailnet = o_.tailnet;
  if (o_.hello) o.hello = [this, with](Json &m, bool ble) { with([&](const LinkPtr &l) { o_.hello(idOf(l), m, ble); }); };
  o.load = [entry] { return entry; };
  o.save = [this, with](const Json &p) { with([&](const LinkPtr &l) { save(l, p); }); };
  o.clear = [this, with] { with([&](const LinkPtr &l) { drop(l); }); };
  o.resolve = [this](const std::string &id) { return resolve(id); };
  o.blocked = [this, with] { bool b = true; with([&](const LinkPtr &l) { b = blocked(l); }); return b; };
  o.busy = [this, with] { bool b = false; with([&](const LinkPtr &l) { b = busy(l); }); return b; };
  o.partner = [this, with] { // mouse and keyboard shared over it: never quiet (#143)
    bool b = false;
    with([&](const LinkPtr &l) { const auto x = busy_.find(idOf(l)); b = x != busy_.end() && x->second; });
    return b;
  };
  const LinkPtr l = std::make_shared<Link>(loop_, quiet_, std::move(o));
  *self = l;
  if (ble_) l->useBle(ble_);
  if (bleInput_) l->useRoute(bleInput_);
  l->on("welcome", [this, with](const Json &m) { with([&](const LinkPtr &x) { if (on_.welcome) on_.welcome(x, m); }); });
  l->on("closed", [this, with](const Json &) { with([&](const LinkPtr &x) { if (on_.closed) on_.closed(x); }); });
  l->onState([this, with] { with([&](const LinkPtr &x) { if (on_.change) on_.change(x); }); });
  return l;
}

void Links::start() {
  started_ = true;
  for (const LinkPtr &l : list()) l->start();
}
void Links::close() {
  closed_ = true;
  for (const LinkPtr &l : list()) l->destroy();
  if (pairing_) pairing_->destroy();
}

bool Links::startPairing(const Link::Target &t) {
  if (closed_) return false;
  if (pairing_) {
    if (pairing_->pairState() && pairing_->pairState()->phase != "failed") return false;
    cancelPair();
  }
  if (links_.size() >= kMost) return false;
  const LinkPtr l = pairing_ = make(Json());
  Link::Target to = t;
  if (!o_.win) to.id.clear(), to.route.clear();
  l->startPairing(to);
  return true;
}
void Links::confirmCode() {
  if (const LinkPtr l = pairing_) l->confirmCode();
}
void Links::cancelPair() {
  const LinkPtr l = std::move(pairing_);
  pairing_ = nullptr;
  if (!l) return;
  l->cancelPair();
  l->destroy();
  bury(l);
}
void Links::forget(const std::string &id) {
  const LinkPtr l = get(id);
  if (!l) return;
  l->forget(); // comes back to drop()
  l->destroy();
}

std::string Links::addGrant(const Json &g) {
  const Json &id = g["macId"];
  if (closed_ || id.kind() != Json::String || id.is(o_.id)) return "";
  const auto fpOf = [&] {
    std::string fp;
    if (js::truthy(g["fp"])) for (const char c : js::str(g["fp"])) if (c != ':') fp += c >= 'A' && c <= 'Z' ? char(c + 32) : c;
    return fp;
  };
  const auto keep = [&](const Json &p) {
    entries_.erase(std::remove_if(entries_.begin(), entries_.end(), [&](const Json &e) { return e["macId"].is(id.s()); }), entries_.end());
    entries_.push_back(p);
    store_.write(file(), entries_);
    put(p);
    return get(id.s());
  };
  if (o_.mac) {
    const Json p = fromStored(g, fpOf(), loop_.now());
    if (!valid(p)) return "";
    if (const LinkPtr old = get(id.s())) { // it made this token for us and may no longer take the one we have
      if (!old->pairing() || old->pairing()["token"].is(p["token"].s())) return "";
      old->changePairing([&](Json &x) { x.set("token", p["token"]); });
      return "kept the new token of";
    }
    if (links_.size() >= kMost) return "";
    const LinkPtr l = keep(p);
    if (on_.add) on_.add(l);
    if (started_) l->start();
    return "added";
  }
  Others a;
  for (const Json &x : g["addrs"].list()) if (x.kind() == Json::String && x) a.addresses.push_back(x.s());
  if (a.addresses.empty()) return "";
  const Json p = object({{"macId", id}, {"macName", js::cut(js::truthy(g["macName"]) ? js::str(g["macName"]) : "Device", 64)}, {"address", a.addresses[0]}, {"port", g["port"]}, {"fp", fpOf()}, {"token", g["token"]}, {"os", known(g["os"]) ? g["os"] : Json("win")}});
  if (!valid(p)) return "";
  a.port = p["port"].i();
  if (const LinkPtr old = get(id.s())) {
    if (old->authed() || isInbound(id.s())) {
      // Linked already, but it made this token for us and may no longer take the one we have: kept for the next time.
      if (old->pairing()["token"].is(p["token"].s())) return "";
      old->changePairing([&](Json &x) { x.set("token", p["token"]); });
      return "kept the new token of";
    }
    old->changePairing([&](Json &x) { for (const auto &[k, v] : p.map()) x.set(k, v); });
    others_[id.s()] = a;
    if (started_) old->poke();
    return "updated";
  }
  if (links_.size() >= kMost) return "";
  const LinkPtr l = keep(p);
  if (a.addresses.size() > 1) others_[id.s()] = a;
  l->on("welcome", [this, id = id.s(), alive = std::weak_ptr<bool>(alive_)](const Json &) { if (const auto x = alive.lock(); x && *x) others_.erase(id); });
  if (on_.add) on_.add(l);
  if (started_) l->start();
  return "added";
}

Json Links::resolve(const std::string &id) { // discovery first; else the next of an introduced one's addresses
  const Json seen = o_.resolve ? o_.resolve(id) : Json();
  if (seen) return seen;
  const auto x = others_.find(id);
  if (x == others_.end()) return Json();
  Others &a = x->second;
  a.at = (a.at + 1) % a.addresses.size();
  return object({{"address", a.addresses[a.at]}, {"port", a.port}});
}

void Links::setBusy(const std::string &id, std::optional<bool> on) {
  if (on) busy_[id] = *on;
  else busy_.erase(id);
}
bool Links::busy(const LinkPtr &l) const {
  const std::string id = idOf(l);
  if (id.empty()) return true;
  const auto x = busy_.find(id);
  return x != busy_.end() ? x->second : links_.size() <= 1;
}
bool Links::blocked(const LinkPtr &l) {
  if (closed_) return true;
  const std::string id = idOf(l);
  if (id.empty()) return false; // being paired: at once
  if (isInbound(id) || (o_.here && o_.here(id))) return true;
  if (!get(id) || !o_.guest || !o_.guest(id)) return false; // it doesn't dial us
  if (js::before(o_.id, id)) return false;
  return loop_.now() - waitSince_.emplace(id, loop_.now()).first->second < o_.inboundWait;
}

void Links::inboundConnected(const std::string &id) {
  if (id.empty()) return;
  inbound_.insert(id), waitSince_.erase(id);
  const LinkPtr l = get(id);
  if (!l) return;
  l->unstop();
  l->yieldSession();
}
void Links::parted(const std::string &id) { // Disconnect on either side: ours stays away until Connect too
  const LinkPtr l = get(id);
  if (l && !l->authed()) l->disconnect();
}
void Links::inboundDisconnected(const std::string &id) {
  if (id.empty()) return;
  inbound_.erase(id), waitSince_.erase(id);
  const LinkPtr l = get(id);
  if (l && !l->authed() && !closed_) l->poke();
}

void Links::useBle(std::shared_ptr<Link::Ble> ble) {
  ble_ = std::move(ble);
  for (const LinkPtr &l : list()) l->useBle(ble_);
}
std::vector<LinkPtr> Links::bleMissing() const {
  std::vector<LinkPtr> o;
  for (const LinkPtr &l : list()) {
    const Json &p = l->pairing();
    if (p && !l->authed() && !l->stopped() && !isInbound(p["macId"].s()) && (p["ble"].yes() || p["address"].s().rfind("ble:", 0) == 0)) o.push_back(l);
  }
  return o;
}
bool Links::bleLive() const {
  for (const auto &x : links_) if (x.second->ble() && x.second->hasSocket()) return true;
  return false;
}
void Links::setBleInput(decltype(Link::Options::route) fn) {
  bleInput_ = std::move(fn);
  for (const LinkPtr &l : list()) l->useRoute(bleInput_);
  bleAgain();
}
void Links::bleAgain() {
  if (bleInput_) for (const LinkPtr &l : list()) l->bleAgain();
}

void Links::poke() {
  for (const LinkPtr &l : list()) if (!l->authed()) l->poke();
}
void Links::checkBetterAddresses() {
  for (const LinkPtr &l : list()) if (l->authed()) l->upgradeIfBetter();
}
Json Links::view() const {
  Json hosts = Json::List{}, states = Json::List{}, pairing;
  for (const Json &e : entries_) hosts.push(object({{"id", e["macId"]}, {"name", e["macName"]}, {"os", js::truthy(e["os"]) ? e["os"] : Json("mac")}, {"address", e["address"]}, {"lastSeen", js::truthy(e["lastSeen"]) ? e["lastSeen"] : Json(0)}}));
  for (const auto &x : links_) states.push(x.second->status().state);
  if (const auto *p = pairState()) pairing = object({{"phase", p->phase}, {"address", p->address}, {"port", p->port}, {"macName", p->macName}, {"code", p->code}, {"error", p->error}});
  Json status = object({{"state", "idle"}, {"message", ""}});
  if (!links_.empty()) {
    const auto &s = links_[0].second->status();
    status = object({{"state", s.state}, {"message", s.message}, {"rtt", s.rtt < 0 ? Json() : Json(s.rtt)}});
  }
  return object({{"status", status}, {"states", states}, {"pairing", pairing}, {"hosts", hosts}});
}

void Links::save(const LinkPtr &l, const Json &p) { // paired, or something in it changed
  Json e = object({});
  for (const char *k : {"macId", "macName", "address", "port", "fp", "token", "os"}) if (p.has(k)) e.set(k, p[k]);
  if (o_.mac) e.set("lastSeen", loop_.now());
  const std::string id = p["macId"].s();
  entries_.erase(std::remove_if(entries_.begin(), entries_.end(), [&](const Json &x) { return x["macId"].is(id); }), entries_.end());
  entries_.push_back(e);
  store_.write(file(), entries_);
  if (pairing_ != l) return;
  pairing_ = nullptr;
  const LinkPtr old = get(id);
  if (old && old != l) {
    erase(id);
    old->destroy();
    bury(old);
    if (on_.remove) on_.remove(id);
  }
  links_.emplace_back(id, l);
  if (on_.add) on_.add(l);
}
void Links::drop(const LinkPtr &l) { // forgotten, here or there
  const auto x = std::find_if(links_.begin(), links_.end(), [&](const auto &y) { return y.second == l; });
  if (x == links_.end()) return;
  const std::string id = x->first;
  links_.erase(x);
  entries_.erase(std::remove_if(entries_.begin(), entries_.end(), [&](const Json &e) { return e["macId"].is(id); }), entries_.end());
  store_.write(file(), entries_);
  l->destroy();
  bury(l);
  if (on_.remove) on_.remove(id);
}

} // namespace td
