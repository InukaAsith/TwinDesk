// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "unlockhost.h"
#include "crypto.h"
#include "js.h"
#include <algorithm>

namespace td {
namespace {

constexpr int kPollMs = 2000, kEnrollMs = 60 * 1000;
const char *const kOffNet = "Only on the same network or the USB cable", *const kNoService = "Full KVM isn’t running on this computer", *const kNotAllowed = "Not allowed to unlock this computer";
std::string str(const Json &v, size_t n) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }

} // namespace

UnlockHost::~UnlockHost() {
  *alive_ = false;
  clock_.cancel(timer_);
  for (const int t : later_) clock_.cancel(t);
  if (adding_) clock_.cancel(adding_->timer);
}

// With several devices a computer comes in by being accepted as a mesh manager for unlocking; Allow computers is one-to-one's switch.
bool UnlockHost::lets(const Peer &p) const {
  if (!p.phone && h_.several && h_.may) return h_.may(p.id, "computer");
  return allows(p) && (!h_.may || h_.may(p.id, p.phone ? "phone" : "computer"));
}
bool UnlockHost::isNear(const std::string &id) const {
  for (const Peer &p : h_.peers()) if (p.id == id) return p.ble || unlock::local(p.address, h_.relay);
  return false;
}
bool UnlockHost::allowed(const std::string &id) const {
  for (const Peer &p : h_.peers()) if (p.id == id) return lets(p);
  return false;
}
// One of the keys kept here, and of its class: a phone's from a phone, a computer's from a computer.
bool UnlockHost::fits(const std::string &id, const std::string &key) const {
  for (const Json &k : keys_.list()) if (k["id"].is(key)) for (const Peer &p : h_.peers()) if (p.id == id) return p.phone == (std::string(unlock::classOf(k["kind"])) == "phone");
  return false;
}
const std::string *UnlockHost::held(const std::string &id) const {
  for (const auto &x : held_) if (x.first == id) return &x.second;
  return nullptr;
}
void UnlockHost::hold(const std::string &id, const std::string &key) {
  for (auto &x : held_) if (x.first == id) return void(x.second = key);
  held_.emplace_back(id, key);
}
const Json *UnlockHost::keyOf(const std::string &id) const {
  const std::string *h = held(id);
  if (h) for (const Json &k : keys_.list()) if (k["id"].is(*h)) return &k;
  return nullptr;
}

// What each device sees, sent when it changes.
void UnlockHost::tell(const std::string &id) {
  const Json *k = keyOf(id);
  const auto off = [&](bool set, const char *why) { h_.send(id, Json{{"t", "unlock.state"}, {"on", false}, {"set", set}, {"locked", false}, {"name", h_.name()}, {"off", why}}); };
  if (!h_.on()) return off(false, "Turned off on this computer");
  for (const Peer &p : h_.peers()) if (p.id == id) {
    if (!p.phone && h_.several && h_.may) {
      if (!h_.may(id, "computer")) return off(k, "Not accepted here as a mesh manager for Biometric unlock");
    } else if (!allows(p)) return off(k, p.phone ? "This computer doesn’t allow phones to unlock it" : "This computer doesn’t allow computers to unlock it");
    if (h_.may && !h_.may(id, p.phone ? "phone" : "computer")) return off(k, "Not a mesh manager allowed to unlock");
    break;
  }
  const bool s = svc(), close = isNear(id);
  Json m{{"t", "unlock.state"}, {"on", s && close}, {"set", bool(k)}, {"locked", locked_}, {"name", h_.name()}};
  if (k) m.set("key", (*k)["id"]);
  if (s && !close) m.set("off", kOffNet);
  h_.send(id, m);
}

void UnlockHost::refresh(std::function<void()> then) {
  if (!svc()) return keys_ = Json::List{}, locked_ = false, seat_ = "none", settle(false, std::move(then));
  h_.ask("unlockInfo", Json{std::initializer_list<std::pair<std::string, Json>>{}}, 3000, [this, then = std::move(then), alive = alive_](const std::string &why, const Json &r) {
    if (!*alive) return;
    if (why.empty() && r.kind() == Json::Object) {
      keys_ = r["keys"].kind() == Json::Array ? r["keys"] : Json(Json::List{});
      locked_ = js::truthy(r["locked"]), seat_ = r["seat"] ? r["seat"].s() : "none";
    }
    Json reach = Json::List{};
    for (const auto &[id, k] : held_) if (!k.empty() && allowed(id) && isNear(id) && fits(id, k)) reach.push(k);
    h_.tell("unlockReach", Json{{"keys", reach}, {"ask", h_.asks()}}); // ask off: the lock screen waits for the phone's own Unlock
    settle(true, then);
  });
}
void UnlockHost::settle(bool on, std::function<void()> then) {
  Json all = Json::List{};
  for (const auto &[id, k] : held_) all.push(Json::List{id, k, isNear(id), allowed(id)});
  const std::string now = Json(Json::List{on, keys_, locked_, seat_, all}).text();
  if (now != last_) {
    last_ = now;
    for (const Peer &p : h_.peers()) if (held(p.id)) tell(p.id);
    push();
  }
  clock_.cancel(timer_), timer_ = 0; // asked again while someone who may unlock is here: the lock isn't told by itself
  if (svc() && std::any_of(held_.begin(), held_.end(), [](const auto &x) { return !x.second.empty(); })) timer_ = clock_.after(kPollMs, [this] { timer_ = 0, refresh(); });
  if (then) then();
}
void UnlockHost::changed(std::function<void()> then) {
  last_.clear();
  for (const Peer &p : h_.peers()) tell(p.id);
  refresh(std::move(then));
}

void UnlockHost::welcome(const std::string &id) { if (!held(id)) held_.emplace_back(id, ""); }
void UnlockHost::closed(const std::string &id) {
  held_.erase(std::remove_if(held_.begin(), held_.end(), [&](const auto &x) { return x.first == id; }), held_.end());
  refresh();
}

void UnlockHost::refused(const std::string &id, const Json &nonce, const std::string &why) {
  Json m{{"t", "unlock.done"}, {"ok", false}, {"why", why}};
  if (nonce.kind() == Json::String) m.set("nonce", nonce);
  h_.send(id, m);
}

void UnlockHost::took(const std::string &t, const Json &m, const std::string &from) {
  if (m.kind() != Json::Object) return;
  if (t == "unlock.hi") {
    hold(from, unlock::keyId(m["key"].s()) ? m["key"].s() : "");
    return refresh([this, from] { tell(from); });
  }
  const std::string key = str(m["key"], 64), nonce = str(m["nonce"], 80);
  if (t == "unlock.want") {
    if (!allowed(from)) return refused(from, Json(), kNotAllowed);
    if (!fits(from, key)) return refused(from, Json(), "Add it again on this computer");
    if (!svc()) return refused(from, Json(), kNoService);
    if (!isNear(from)) return refused(from, Json(), kOffNet);
    return h_.ask("unlockChallenge", Json{{"key", key}}, 5000, [this, from, alive = alive_](const std::string &why, const Json &r) {
      if (!*alive) return;
      if (!why.empty()) return refused(from, Json(), why);
      Json ask{{"t", "unlock.ask"}, {"nonce", r["nonce"]}, {"user", r["user"]}, {"name", h_.name()}, {"why", seat_ == "greeter" ? "login" : "lock"}};
      if (js::truthy(r["wrapped"])) ask.set("wrapped", r["wrapped"]);
      h_.send(from, ask);
    });
  }
  if (t == "unlock.sign") {
    if (!svc()) return refused(from, nonce, kNoService);
    if (!allowed(from) || !fits(from, key)) return h_.tell("unlockNo", Json{{"nonce", nonce}}), refused(from, nonce, kNotAllowed);
    if (!isNear(from)) return refused(from, nonce, kOffNet);
    Json sign{{"nonce", nonce}, {"key", key}, {"sig", str(m["sig"], 800)}};
    if (m["k"].kind() == Json::String) sign.set("k", str(m["k"], 64));
    return h_.ask("unlockSign", sign, 8000, [this, from, nonce, alive = alive_](const std::string &why, const Json &r) {
      if (!*alive) return;
      if (why.empty()) {
        std::string name;
        for (const Peer &p : h_.peers()) if (p.id == from) name = p.name;
        h_.log("[unlock] unlocked from " + name + " (" + r["how"].s() + ")");
        h_.send(from, Json{{"t", "unlock.done"}, {"nonce", nonce}, {"ok", true}, {"how", r["how"].s()}});
      } else refused(from, nonce, why);
      later_.push_back(clock_.after(800, [this] { later_.erase(later_.begin()), refresh(); }));
    });
  }
  if (t == "unlock.no") {
    if (adding_ && m["rid"].is(adding_->rid)) return adding_->phone == from ? made(m["why"].s().empty() ? "Not confirmed on the phone" : str(m["why"], 200), Json()) : void();
    if (svc() && js::truthy(m["nonce"])) h_.tell("unlockNo", Json{{"nonce", nonce}});
    return;
  }
  if (t != "unlock.key" || !adding_ || !m["rid"].is(adding_->rid) || adding_->phone != from) return;
  const bool id = unlock::keyId(m["key"].s());
  if (id) adding_->made = m["key"].s(); // thrown away again if it isn't saved
  const std::string pub = unlock::normalKey(m["pub"].s());
  if (!id || pub.empty()) return made("The phone’s key isn’t one TwinDesk can use", Json());
  if (!unlock::verify(pub, adding_->user, adding_->nonce, str(m["sig"], 800))) return made("The phone’s signature didn’t check out", Json());
  const size_t wrapped = js::length(m["wrapped"].s());
  if (h_.wrap && !(wrapped >= 40 && wrapped <= 1000)) return made("The phone couldn’t keep the key for Windows", Json());
  const Json kind = unlock::known(m["kind"]) ? m["kind"] : Json("fingerprint");
  const auto peers = h_.peers();
  const auto p = std::find_if(peers.begin(), peers.end(), [&](const Peer &x) { return x.id == from; });
  if (p == peers.end() || p->phone != (std::string(unlock::classOf(kind)) == "phone")) return made(std::string("That key isn’t one of a ") + (p == peers.end() || p->phone ? "phone" : "computer"), Json());
  const std::string name = str(m["name"], 64);
  made("", Json{{"key", m["key"]}, {"pub", pub}, {"kind", kind}, {"name", name.empty() ? p->name : name}, {"wrapped", h_.wrap ? m["wrapped"] : Json("")}});
}

// The service asks (the lock screen or the login screen waits): every device with one of its keys.
void UnlockHost::service(const std::string &event, const Json &m) {
  if (event == "unlockAsk") {
    int asked = 0;
    if (h_.on()) for (const Peer &p : h_.peers()) if (lets(p)) {
      const std::string *k = held(p.id);
      const auto &keys = m["keys"].list();
      if (!k || std::none_of(keys.begin(), keys.end(), [&](const Json &x) { return x.is(*k); }) || !isNear(p.id) || !fits(p.id, *k)) continue;
      Json ask{{"t", "unlock.ask"}, {"nonce", m["nonce"]}, {"user", m["user"]}, {"name", h_.name()}, {"why", m["why"] ? m["why"] : Json("lock")}};
      if (js::truthy(m["wrapped"][*k])) ask.set("wrapped", m["wrapped"][*k]); // Windows
      h_.send(p.id, ask), asked++;
    }
    if (!asked) h_.tell("unlockNo", Json{{"nonce", m["nonce"]}});
  } else if (event == "unlockEnd") {
    for (const Peer &p : h_.peers()) if (const std::string *k = held(p.id); k && !k->empty()) h_.send(p.id, Json{{"t", "unlock.end"}, {"nonce", m["nonce"]}});
  }
}

Json UnlockHost::state() const {
  Json keys = Json::List{}, phones = Json::List{};
  for (Json k : keys_.list()) k.set("here", std::any_of(held_.begin(), held_.end(), [&](const auto &x) { return k["id"].is(x.second); })), keys.push(k);
  for (const Peer &p : h_.peers()) if (lets(p)) phones.push(Json{{"id", p.id}, {"name", p.name}, {"os", p.os}, {"cls", p.phone ? "phone" : "computer"}, {"set", bool(keyOf(p.id))}, {"local", isNear(p.id)}});
  return Json{{"enabled", h_.on()}, {"asks", h_.asks()}, {"allowPhones", h_.phones()}, {"allowComputers", h_.computers()}, {"mesh", h_.several && h_.may}, {"on", svc()}, {"enroll", bool(h_.enroll)}, {"keys", keys},
              {"phones", phones}, {"computers", bool(h_.may) || h_.computers()}, {"locked", locked_}, {"busy", busy_}, {"error", error_}};
}

// Add phone: it makes a key, confirms and signs our nonce with it; then the service gets it, as an administrator.
void UnlockHost::add(const std::string &phone, const std::string &secret, std::function<void(const std::string &, const Json &)> done) {
  const char *why = !h_.enroll ? "Not here" : !busy_.empty() ? "Busy" : !h_.on() ? "Turn on Biometric unlock first" : !svc() ? "Turn on Full KVM first" : !allowed(phone) ? "That device isn’t connected, or isn’t allowed to unlock this computer" : !isNear(phone) ? kOffNet : nullptr;
  if (why) return done(why, Json());
  auto a = std::make_unique<Adding>();
  a->rid = toHex(h_.random(8)), a->nonce = unlock::base64url(h_.random(32)), a->phone = phone, a->user = h_.user(), a->secret = secret, a->done = std::move(done);
  if (h_.wrap) a->k = js::base64(h_.random(32));
  busy_ = "phone", error_.clear();
  push();
  a->timer = clock_.after(kEnrollMs, [this] { made("The phone didn’t answer in time", Json()); });
  Json m{{"t", "unlock.enroll"}, {"rid", a->rid}, {"nonce", a->nonce}, {"user", a->user}, {"name", h_.name()}};
  if (h_.wrap) m.set("wrap", a->k);
  adding_ = std::move(a);
  if (!h_.send(phone, m)) made("That phone isn’t connected", Json());
}
void UnlockHost::made(const std::string &why, const Json &got) {
  const std::shared_ptr<Adding> a = std::move(adding_);
  clock_.cancel(a->timer);
  const auto end = [this, a](const std::string &error, bool ok, const std::string &pub) {
    if (ok) h_.send(a->phone, Json{{"t", "unlock.saved"}, {"rid", a->rid}, {"key", a->made}, {"ok", true}, {"fp", unlock::fingerprint(pub)}}), hold(a->phone, a->made);
    else {
      error_ = error;
      if (!a->made.empty()) h_.send(a->phone, Json{{"t", "unlock.saved"}, {"rid", a->rid}, {"key", a->made}, {"ok", false}});
    }
    OPENSSL_cleanse(a->k.data(), a->k.size()), OPENSSL_cleanse(a->secret.data(), a->secret.size());
    busy_.clear(), last_.clear();
    refresh([this, a] { a->done("", state()); });
  };
  if (!why.empty()) return end(why, false, "");
  busy_ = "admin";
  push();
  Json k{{"user", a->user}, {"key", got["key"]}, {"pub", got["pub"]}, {"kind", got["kind"]}, {"name", got["name"]}, {"secret", a->secret}};
  if (h_.wrap) k.set("k", a->k), k.set("wrapped", got["wrapped"]);
  h_.enroll(k, [end, pub = got["pub"].s(), alive = alive_](const std::string &error) { if (*alive) end(error, error.empty(), pub); });
}

void UnlockHost::drop(const std::string &key, std::function<void(const Json &)> done) {
  if (!h_.remove || !busy_.empty() || !unlock::keyId(key)) return done(state());
  busy_ = "admin", error_.clear();
  push();
  h_.remove(key, [this, key, done = std::move(done), alive = alive_](const std::string &why) {
    if (!*alive) return;
    error_ = why;
    if (why.empty()) for (auto &x : held_) if (x.second == key) h_.send(x.first, Json{{"t", "unlock.forget"}, {"key", key}}), x.second.clear();
    busy_.clear(), last_.clear();
    refresh([this, done] { done(state()); });
  });
}

} // namespace td
