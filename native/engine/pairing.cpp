// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "pairing.h"
#include "crypto.h"

namespace td {
namespace {

constexpr int kProtocol = 1, kPairTimeout = 60000, kExpect = 60000;
constexpr size_t kFails = 5;
constexpr int64_t kFailWindow = 10 * 60 * 1000;

bool knownOs(const Json &v) { return v.is("mac") || v.is("win") || v.is("linux") || v.is("android") || v.is("ios"); }
bool phoneOs(const std::string &os) { return os == "android" || os == "ios"; }

// String(v)
std::string string(const Json &v) {
  switch (v.kind()) {
  case Json::Null: return "null";
  case Json::Bool: return v.yes() ? "true" : "false";
  case Json::Number: return Json::number(v.num());
  case Json::String: return v.s();
  case Json::Object: return "[object Object]";
  case Json::Array: break;
  }
  std::string o;
  for (size_t k = 0; k < v.list().size(); k++) o += k ? "," : "", o += v.at(k).kind() == Json::Null ? "" : string(v.at(k));
  return o;
}
bool truthy(const Json &v) { return v.kind() == Json::Array || v.kind() == Json::Object || (bool(v) && !(v.kind() == Json::Number && std::isnan(v.num()))); }

// s.slice(0, n), counted as JavaScript does; never half a character.
std::string first(const std::string &s, size_t n) {
  size_t at = 0;
  while (at < s.size()) {
    const uint8_t c = uint8_t(s[at]);
    const size_t len = c < 0x80 ? 1 : c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4, units = len == 4 ? 2 : 1;
    if (units > n) break;
    n -= units, at += len;
  }
  return s.substr(0, at);
}

} // namespace

// ---- shared/pairfail.js ----

std::vector<int64_t> PairFails::live(const std::string &address) const {
  std::vector<int64_t> l;
  const auto x = map_.find(address);
  if (x != map_.end()) for (const int64_t t : x->second) if (clock_.now() - t < kFailWindow) l.push_back(t);
  return l;
}
// Our own Bluetooth or wired pipe, not an attacker on the network: 127.x, ::1, and 127.x seen by an IPv6 socket (PR 997).
static bool loopback(const std::string &a) {
  return a.rfind("127.", 0) == 0 || a == "::1" || a.rfind("::ffff:127.", 0) == 0 || a.rfind("::FFFF:127.", 0) == 0;
}
void PairFails::fail(const std::string &address) {
  if (address.empty() || loopback(address)) return;
  auto l = live(address);
  l.push_back(clock_.now());
  map_[address] = std::move(l);
}
bool PairFails::locked(const std::string &address) {
  const auto l = live(address);
  if (l.empty()) map_.erase(address);
  return l.size() >= kFails;
}

// ---- hostpair.js ----

Pairing::Pairing(PairServer &s, Clock &c, Store st, Host h, Hooks hooks) : server_(s), clock_(c), store_(std::move(st)), host_(std::move(h)), on_(std::move(hooks)), fails_(c) {
  const Json paired = store_.read("paired.json", Json::List{});
  for (const Json &x : paired.list()) paired_.push_back(std::make_shared<Json>(x));
  // The paired Android that may come back by itself after a long drop (shared/reclaim.js, #266).
  // Positive consent only: missing/unreadable/corrupt state cannot enable an automatic return.
  if (!store_.plain("phone-return.json")) return;
  const Json saved = store_.read("phone-return.json", {});
  if (const Entry e = saved["id"].kind() == Json::String ? find(saved["id"].s()) : nullptr) if ((*e)["os"].is("android")) returnPhone_ = saved["id"].s();
}

Pairing::~Pairing() {
  *alive_ = false;
  if (pending_) clock_.cancel(pending_->timer);
}

Pairing::Entry Pairing::find(const std::string &id) const {
  for (const Entry &x : paired_) if ((*x)["id"].is(id)) return x;
  return nullptr;
}
void Pairing::drop(const std::string &id) {
  paired_.erase(std::remove_if(paired_.begin(), paired_.end(), [&](const Entry &x) { return (*x)["id"].is(id); }), paired_.end());
}
bool Pairing::save() const {
  Json l = Json::List{};
  for (const Entry &x : paired_) l.push(*x);
  return store_.write("paired.json", l);
}

bool Pairing::saveReturn(const std::string &id) {
  returnGeneration_++;
  returnPhone_.clear(); // persistence must succeed before automatic return is authorized
  if (store_.write("phone-return.json", id.empty() ? Json() : Json{{"id", id}})) return returnPhone_ = id, returnStorageFailed_ = false, true;
  returnStorageFailed_ = true;
  if (!store_.remove("phone-return.json")) fprintf(stderr, "[pairing] automatic return could not be revoked on disk\n");
  fprintf(stderr, "[pairing] automatic return disabled: profile storage failed\n");
  return false;
}
bool Pairing::rememberReturn(const Ctx &c) { return saveReturn(c->os == "android" ? c->deviceId : ""); }
bool Pairing::clearReturn(const std::string &id) {
  if (!id.empty() && returnPhone_ != id && !returnStorageFailed_) return true;
  return saveReturn("");
}

Json Pairing::list() const {
  Json l = Json::List{};
  for (const Entry &e : paired_) {
    const Json &x = *e;
    Json o{{"id", x["id"]}, {"name", x["name"]}, {"os", truthy(x["os"]) ? x["os"] : Json("win")}};
    for (const char *k : {"pairedAt", "lastSeen"}) if (x.has(k)) o.set(k, x[k]);
    l.push(o);
  }
  return l;
}

// What the window shows about an in-progress request.
Json Pairing::pendingView() const {
  if (!pending_) return {};
  const Pending &p = *pending_;
  Json v = Json{std::initializer_list<std::pair<std::string, Json>>{}};
  if (mac()) v.set("id", p.id);
  v.set("name", p.name), v.set("os", p.os), v.set("code", p.code.empty() ? Json() : Json(p.code)), v.set("confirmed", p.confirmed);
  v.set("allowed", p.allowed), v.set("wired", p.wired), v.set("qr", p.qr);
  return v;
}

void Pairing::touch(const std::string &id) {
  const Entry e = find(id);
  if (!e) return;
  e->set("lastSeen", clock_.now());
  save();
}

void Pairing::forget(const std::string &id) {
  clearReturn(id);
  // A pairing from it still going would add it straight back when it finishes: it ends here.
  if (pending_ && pending_->id == id) {
    const Ctx c = pending_->ctx;
    clear();
    server_.fail(c, "pair_refused", "The pairing was forgotten");
  }
  drop(id);
  save();
  server_.closeDevice(id, "bad_token", mac() ? "This Mac forgot the pairing" : "This computer forgot the pairing");
  on_.change();
}

// Local Allow / Deny.
void Pairing::respond(bool allow) {
  if (!pending_) return;
  if (!allow) return abort("pair_refused", mac() ? "The Mac user denied pairing" : "Pairing was denied on the other " + host_.word);
  if (pending_->code.empty()) return; // nothing to compare yet
  pending_->allowed = true;
  on_.change();
  maybeFinish();
}

void Pairing::message(const Ctx &c, const Json &m) {
  const Json &t = m["t"];
  if (t.is("hello")) return hello(c, m);

  if (t.is("pair.start")) {
    if (fails_.locked(c->address)) return server_.fail(c, "pair_refused", "Too many failed pairing attempts from this address; wait a few minutes and try again");
    if (on_.busy()) return server_.fail(c, "busy", "Connected to another device");
    if (pending_ && pending_->ctx != c) return server_.fail(c, "busy", "Another pairing is in progress");
    if (pending_) return server_.fail(c, "bad_message", "Pairing already started");
    if (!m["v"].is(kProtocol)) return server_.fail(c, "version_mismatch", itself() + " speaks protocol v1");
    if (m["id"].kind() != Json::String || m["id"].s().empty() || m["commit"].kind() != Json::String || !isHex(m["commit"].s(), 64)) {
      fails_.fail(c->address);
      return server_.fail(c, "bad_message", "pair.start needs id and commit");
    }
    auto p = std::make_unique<Pending>();
    p->ctx = c, p->id = m["id"].s(), p->commit = m["commit"].s();
    p->name = first(truthy(m["name"]) ? string(m["name"]) : "PC", 64);
    p->os = knownOs(m["os"]) ? m["os"].s() : "win";
    p->nm = on_.randomHex(16);
    // A phone on the USB cable, with the nonce sent it through adb: no code to compare, only Allow here.
    p->wired = on_.isWired && on_.isWired(m["wired"]);
    p->qr = on_.isQr && on_.isQr(m["wired"]); // the same, by Connection's QR code: on the network
    p->timer = clock_.after(kPairTimeout, [this] { abort("pair_timeout", "Pairing timed out"); });
    const std::string nm = p->nm;
    pending_ = std::move(p);
    server_.send(c, Json{{"t", "pair.nonce"}, {"nonce", nm}, {"os", host_.os}});
    return on_.change();
  }

  if (!pending_ || pending_->ctx != c) {
    if (t.is("pair.cancel")) return server_.close(c);
    return server_.fail(c, "bad_message", "\"" + string(t) + "\" without pair.start");
  }

  Pending &p = *pending_;
  if (t.is("pair.reveal")) {
    if (!p.nw.empty() || m["nonce"].kind() != Json::String || !isHex(m["nonce"].s(), 32) || commitOf(m["nonce"].s()) != p.commit) return abort("pair_refused", "Nonce does not match the commitment");
    p.nw = m["nonce"].s();
    p.code = sasCode(host_.fp, p.nw, p.nm);
    on_.change();
    return on_.request();
  }
  if (t.is("pair.confirm")) {
    if (p.code.empty()) return abort("bad_message", "pair.confirm before pair.reveal");
    p.confirmed = true;
    on_.change();
    return maybeFinish();
  }
  if (t.is("pair.cancel")) {
    fails_.fail(c->address); // a cancel after an accepted start counts toward the lockout
    clear();
    return server_.close(c);
  }
  abort("bad_message", "Unexpected \"" + string(t) + "\" during pairing");
}

void Pairing::maybeFinish() {
  if (!pending_ || !pending_->confirmed || !pending_->allowed) return;
  const Pending p = *pending_; // the events below may end it
  const std::string token = on_.randomHex(32);
  const int64_t now = clock_.now();
  drop(p.id);
  paired_.push_back(std::make_shared<Json>(Json{{"id", p.id}, {"name", p.name}, {"os", p.os}, {"tokenHash", sha256Hex(token)}, {"pairedAt", now}, {"lastSeen", now}}));
  save();
  fails_.clear(p.ctx->address);
  server_.send(p.ctx, Json{{"t", "pair.ok"}, {"token", token}, {"macId", host_.id}, {"macName", host_.name}, {"os", host_.os}});
  if (phoneOs(p.os)) expect(p.id); // allowed here just now: its first hello may take the session
  if (p.qr && on_.consumeQr) on_.consumeQr();
  clear();
}

void Pairing::hello(const Ctx &c, const Json &m) {
  if (!m["v"].is(kProtocol)) return server_.fail(c, "version_mismatch", itself() + " speaks protocol v1");
  const Entry e = m["id"].kind() == Json::String ? find(m["id"].s()) : nullptr;
  if (!e || m["token"].kind() != Json::String || (*e)["tokenHash"].kind() != Json::String || !tokenMatches(m["token"].s(), (*e)["tokenHash"].s())) return server_.fail(c, "bad_token", mac() ? "Not paired with this Mac" : "Not paired with this computer");
  const std::string id = m["id"].s();
  // A phone only says hello when someone asked for it (or to resume): it takes the session.
  // A computer waits while a phone holds it.
  const bool phone = phoneOs(knownOs(m["os"]) ? m["os"].s() : (*e)["os"].s());
  // Reclaim: the phone's grace window already ended. Authenticate this paired phone only when the
  // session is free. Never yield another session and never end another phone's grace.
  if (m["rc"].is(1)) return reclaim(c, m, e, phone);
  // Take over (the person asked for it there, or here: Connect on it in this computer's list):
  // whoever holds the session is let go. Else a computer waits while another device holds it.
  const bool takeover = m["takeover"].yes() || (!expected_.empty() && expected_ == id && clock_.now() < expectedUntil_);
  const Ctx held = server_.current && server_.current->authed && server_.current->deviceId != id ? server_.current : nullptr;
  if (phone && !takeover && on_.keep()) {
    if (held || (!server_.graceId.empty() && server_.graceId != id && clock_.now() < server_.graceUntil)) return server_.fail(c, "busy", "In use by " + (held && !held->name.empty() ? held->name : phoneName()));
    if (on_.busy()) return server_.fail(c, "busy", "Connected to another device");
  }
  if (phone || takeover) {
    expected_.clear();
    if (on_.busy()) on_.yieldTo();
    if (!server_.graceId.empty() && server_.graceId != id) server_.endPhoneGrace();
  } else if (server_.phoneHolds()) return server_.fail(c, "busy", "In use by " + phoneName());
  else if (on_.busy()) return server_.fail(c, "busy", "Connected to another device");
  else if (held) return server_.fail(c, "busy", "In use by " + (held->name.empty() ? "another device" : held->name));
  accept(c, m, e, nullptr);
}

// What is true right now. Called before the fast-files wait and again at the commit.
Refusal Pairing::reclaimNow(const std::string &id, bool phone) {
  const Ctx &cur = server_.current;
  const std::string grace = !server_.graceId.empty() && clock_.now() < server_.graceUntil ? server_.graceId : "";
  if (!phone) return {false, "bad_message", "Reclaim is only for a paired phone"};
  if (returnStorageFailed_ || returnPhone_ != id) return {false, "released", "The " + host_.word + " disconnected"};
  if (on_.busy()) return {false, "busy", "Connected to another device"};
  if (cur && cur->authed && !cur->deviceId.empty() && cur->deviceId != id) return {false, "busy", "In use by another device"};
  if (!grace.empty() && grace != id) return {false, "busy", "In use by another phone"};
  return {};
}

void Pairing::reclaim(const Ctx &c, const Json &m, const Entry &e, bool phone) {
  const Refusal d = reclaimNow((*e)["id"].s(), phone && (*e)["os"].is("android"));
  if (!d.ok) return server_.fail(c, d.code, d.message);
  c->automaticReturn = true;
  c->returnBase = server_.current, c->hasReturnBase = true;
  accept(c, m, e, [this, e, phone, alive = alive_]() -> Refusal {
    if (!*alive) return {false, "released", ""};
    return reclaimNow((*e)["id"].s(), phone && (*e)["os"].is("android"));
  });
}

void Pairing::accept(const Ctx &c, const Json &m, const Entry &entry, std::function<Refusal()> gate) {
  Json &e = *entry;
  c->canRevokeReturn = [this, alive = alive_, was = returnGeneration_] { return *alive && was == returnGeneration_; };
  if (!c->hasReturnBase) c->returnBase = server_.current, c->hasReturnBase = true;
  if (m["name"].kind() == Json::String && !m["name"].s().empty() && m["name"].s() != e["name"].s()) e.set("name", first(m["name"].s(), 64));
  if (knownOs(m["os"])) e.set("os", m["os"]);
  e.set("lastSeen", clock_.now());
  save();
  const bool one = on_.onePort && on_.onePort();
  c->fxWanted = m["fx"].is(1);
  c->fx2Wanted = m["fx2"].is(1) && !one; // fast files v2 (shared/fx2.js)
  c->fxPlainWanted = m["fxPlain"].is(1) && !one; // unencrypted file transfers allowed (shared/fastfile.js plainOffer)
  c->ilWanted = m["il"].kind() == Json::Object || m["il"].kind() == Json::Array ? m["il"] : Json(); // the input lane (shared/inputlane.js)
  c->tds = m["tds"].is(1);
  Json w{{"t", "welcome"}, {"v", kProtocol}, {"macId", host_.id}, {"macName", host_.name}, {"os", host_.os}};
  if (on_.welcome) on_.welcome(w);
  w.set("rc", 1); // a paired Android may come back by itself (shared/reclaim.js)
  server_.authenticate(c, {e["id"].s(), string(e["name"]), truthy(e["os"]) ? e["os"].s() : "win"}, w, std::move(gate));
  on_.change();
}

// Connect on a paired computer in this one's list: its next hello (it was invited) takes over.
void Pairing::expect(const std::string &id) { expected_ = id, expectedUntil_ = clock_.now() + kExpect; }

std::string Pairing::phoneName() const {
  const Ctx &c = server_.current;
  if (c && !c->name.empty()) return c->name;
  const Entry e = find(c ? c->deviceId : server_.graceId);
  return e && truthy((*e)["name"]) ? string((*e)["name"]) : "phone";
}

void Pairing::abort(const std::string &code, const std::string &message) {
  if (!pending_) return;
  const Ctx c = pending_->ctx;
  fails_.fail(c->address); // a denial, a wrong code, a timeout: all count toward the lockout
  clear();
  server_.fail(c, code, message);
}

void Pairing::clear() {
  if (!pending_) return;
  clock_.cancel(pending_->timer);
  pending_.reset();
  on_.change();
}

void Pairing::closed(const Ctx &c) {
  if (pending_ && pending_->ctx == c) {
    fails_.fail(c->address); // a socket dropped mid-pairing counts like a cancel
    clear();
  }
  if (c->authed && !c->deviceId.empty()) touch(c->deviceId);
  on_.change();
}

} // namespace td
