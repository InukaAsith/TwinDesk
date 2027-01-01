// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "meshpairing.h"
#include "crypto.h"
#include "js.h"

namespace td {
namespace {

constexpr int kPairTimeout = 60000;
constexpr size_t kMaxDevices = 10;

std::string os(const Json &v) { return v.is("mac") || v.is("win") || v.is("linux") || v.is("android") || v.is("ios") ? v.s() : "win"; }
std::string name(const Json &v, const char *other) { return js::cut(js::truthy(v) ? js::str(v) : other, 64); }
bool matches(const Json &token, const Json &hash) { return token.kind() == Json::String && hash.kind() == Json::String && tokenMatches(token.s(), hash.s()); }

} // namespace

MeshPairing::MeshPairing(MeshPairServer &s, Clock &c, MeshStore st, Host h, Hooks hooks) : server_(s), clock_(c), store_(std::move(st)), host_(std::move(h)), on_(std::move(hooks)), fails_(c) {
  paired_ = store_.read("paired.json", Json::List{});
  if (paired_.kind() != Json::Array) paired_ = Json::List{};
}
MeshPairing::~MeshPairing() {
  if (pending_) clock_.cancel(pending_->timer);
}

std::string MeshPairing::version() const { return (mac() ? "Mac" : host_.os == "win" ? "This PC" : "This computer") + std::string(" speaks protocol v1"); }

Json *MeshPairing::find(const Json &id) {
  if (id.kind() == Json::String) for (Json &x : paired_.items()) if (x["id"].is(id.s())) return &x;
  return nullptr;
}
void MeshPairing::drop(const std::string &id) {
  auto &l = paired_.items();
  l.erase(std::remove_if(l.begin(), l.end(), [&](const Json &x) { return x["id"].is(id); }), l.end());
}

Json MeshPairing::list() const {
  Json l = Json::List{};
  for (const Json &x : paired_.list()) {
    Json o{{"id", x["id"]}, {"name", x["name"]}, {"os", js::truthy(x["os"]) ? x["os"] : Json("win")}};
    for (const char *k : {"pairedAt", "lastSeen"}) if (x.has(k)) o.set(k, x[k]);
    l.push(o);
  }
  return l;
}

// What the window shows about an in-progress request.
Json MeshPairing::pendingView() const {
  if (!pending_) return {};
  const Pending &p = *pending_;
  return Json{{"name", p.name}, {"os", p.os}, {"code", p.code.empty() ? Json() : Json(p.code)}, {"confirmed", p.confirmed}, {"allowed", p.allowed}, {"wired", p.wired}, {"qr", p.qr}};
}

void MeshPairing::touch(const std::string &id) {
  Json *e = find(id);
  if (!e) return;
  e->set("lastSeen", clock_.now());
  save();
}

void MeshPairing::forget(const std::string &id) {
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
void MeshPairing::respond(bool allow) {
  if (!pending_) return;
  if (!allow) return abort("pair_refused", mac() ? "The Mac user denied pairing" : host_.os == "win" ? "Pairing was denied on the other PC" : "Pairing was denied on the other computer");
  if (pending_->code.empty()) return; // nothing to compare yet
  pending_->allowed = true;
  on_.change();
  maybeFinish();
}

void MeshPairing::message(const Ctx &c, const Json &m) {
  const Json &t = m["t"];
  if (t.is("hello")) return hello(c, m);

  if (t.is("pair.start")) {
    if (fails_.locked(c->address)) return server_.fail(c, "pair_refused", "Too many failed pairing attempts from this address; wait a few minutes and try again");
    if (pending_ && pending_->ctx != c) return server_.fail(c, "busy", "Another pairing is in progress");
    if (pending_) return server_.fail(c, "bad_message", "Pairing already started");
    if (!m["v"].is(1)) return server_.fail(c, "version_mismatch", version());
    if (m["id"].kind() != Json::String || m["id"].s().empty() || m["commit"].kind() != Json::String || !isHex(m["commit"].s(), 64)) {
      fails_.fail(c->address);
      return server_.fail(c, "bad_message", "pair.start needs id and commit");
    }
    auto p = std::make_unique<Pending>();
    p->ctx = c, p->id = m["id"].s(), p->commit = m["commit"].s();
    p->name = name(m["name"], "PC"), p->os = os(m["os"]);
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
    return server_.fail(c, "bad_message", "\"" + js::str(t) + "\" without pair.start");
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
  abort("bad_message", "Unexpected \"" + js::str(t) + "\" during pairing");
}

void MeshPairing::maybeFinish() {
  if (!pending_ || !pending_->confirmed || !pending_->allowed) return;
  const Pending p = *pending_; // the events below may end it
  const std::string token = on_.randomHex(32);
  const int64_t now = clock_.now();
  drop(p.id);
  paired_.push(Json{{"id", p.id}, {"name", p.name}, {"os", p.os}, {"tokenHash", sha256Hex(token)}, {"pairedAt", now}, {"lastSeen", now}});
  save();
  fails_.clear(p.ctx->address);
  Json ok{{"t", "pair.ok"}, {"token", token}, {"macId", host_.id}, {"macName", host_.name}, {"os", host_.os}};
  if (mac()) ok.set("mesh", 1);
  server_.send(p.ctx, ok);
  if (p.qr && on_.consumeQr) on_.consumeQr(); // a QR pairing that went through: the link is single-use
  clear();
}

Json MeshPairing::grantFor(const Json &who) {
  const Json &id = who["id"];
  if (id.kind() != Json::String || id.s().empty() || id.is(host_.id)) return {};
  const Json *prev = find(id);
  if (js::length(id.s()) > 128 || (mac() && !prev && paired_.list().size() >= kMaxDevices)) return {};
  const std::string token = on_.randomHex(32);
  const int64_t now = clock_.now();
  Json e{{"id", id}, {"name", name(who["name"], "Device")}, {"os", os(who["os"])}, {"tokenHash", sha256Hex(token)}, {"pairedAt", now}, {"lastSeen", now}};
  // The token it has may still be one of the last ones: a grant can be lost on its way (the introducer gone, or the
  // device already linked), and with only the new one valid it was 'not paired' at its next connect and forgot this
  // computer for good. The last two stay valid with the new one.
  if (prev) {
    Json old = Json::List{};
    const auto keep = [&](const Json &h) { if (h.kind() == Json::String && old.list().size() < 2) old.push(h); };
    keep((*prev)["tokenHash"]);
    for (const Json &h : (*prev)["oldHashes"].list()) keep(h);
    if (!old.list().empty()) e.set("oldHashes", old);
  }
  drop(id.s());
  paired_.push(e);
  save();
  on_.change();
  if (mac()) return Json{{"token", token}, {"macId", host_.id}, {"macName", host_.name}, {"os", "mac"}, {"fp", host_.fp}};
  return Json{{"id", id}, {"name", e["name"]}, {"os", e["os"]}, {"token", token}};
}

void MeshPairing::hello(const Ctx &c, const Json &m) {
  if (!m["v"].is(1)) return server_.fail(c, "version_mismatch", version());
  Json *e = find(m["id"]);
  bool known = e && matches(m["token"], (*e)["tokenHash"]);
  if (e) for (const Json &h : (*e)["oldHashes"].list()) known = known || matches(m["token"], h);
  if (!known) return server_.fail(c, "bad_token", mac() ? "Not paired with this Mac" : "Not paired with this computer");
  if (m["name"].kind() == Json::String && !m["name"].s().empty()) e->set("name", js::cut(m["name"].s(), 64));
  if (os(m["os"]) != "win" || m["os"].is("win")) e->set("os", m["os"]);
  e->set("lastSeen", clock_.now());
  save();
  c->ilWanted = js::truthy(m["il"]) && (m["il"].kind() == Json::Object || m["il"].kind() == Json::Array) ? m["il"] : Json(); // the input lane
  c->fx2Wanted = m["fx2"].is(1) && !(on_.onePort && on_.onePort()); // … and the files engine
  c->tds = m["tds"].is(1); // it has TdStream (screens.h)
  c->fxWanted = m["fx"].is(1); // fast files: the bytes over HTTPS, a token of this session
  c->mesh = js::truthy(m["mesh"]);
  const Who who{(*e)["id"].s(), js::str((*e)["name"]), js::truthy((*e)["os"]) ? js::str((*e)["os"]) : "win"};
  Json w{{"t", "welcome"}, {"v", 1}, {"macId", host_.id}, {"macName", host_.name}, {"os", host_.os}, {"mesh", 1}};
  if (on_.welcome) on_.welcome(w, who.os);
  server_.authenticate(c, who, w);
  on_.change();
}

void MeshPairing::abort(const std::string &code, const std::string &message) {
  if (!pending_) return;
  const Ctx c = pending_->ctx;
  fails_.fail(c->address); // a denial, a wrong code, a timeout: all count toward the lockout
  clear();
  server_.fail(c, code, message);
}

void MeshPairing::clear() {
  if (!pending_) return;
  clock_.cancel(pending_->timer);
  pending_.reset();
  on_.change();
}

void MeshPairing::closed(const Ctx &c) {
  if (pending_ && pending_->ctx == c) {
    fails_.fail(c->address); // a socket dropped mid-pairing counts like a cancel
    clear();
  }
  if (c->authed && !c->deviceId.empty()) touch(c->deviceId);
  on_.change();
}

} // namespace td
