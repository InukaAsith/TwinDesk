// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "maclink.h"
#include "crypto.h"
#include "js.h"
#include "routes.h"

namespace td {
namespace {

constexpr int kHello = 4000, kPing = 1000, kTimeout = 8000, kPort = 47800;
constexpr size_t kMax = 16 * 1024 * 1024;

std::string at(const std::string &address, int port) { return address + ":" + std::to_string(port); }

} // namespace

using js::cut, js::str, js::truthy;

MacLink::MacLink(Loop &loop, Quiet &quiet, Options o, Events on) : loop_(loop), quiet_(quiet), o_(std::move(o)), on_(std::move(on)) {
  const Json l = o_.load();
  for (const Json &h : l.list()) hosts_.push_back(std::make_shared<Json>(h));
}
MacLink::~MacLink() {
  *alive_ = false;
  if (unquiet_) quiet_.offChange(unquiet_);
  for (const int t : {reconnect_, helloTimer_, ping_, limit_}) loop_.cancel(t);
  for (const auto &s : socks_) s->ws->terminate();
}
int MacLink::after(int ms, std::function<void()> fn) {
  return loop_.after(ms, [alive = std::weak_ptr<bool>(alive_), fn = std::move(fn)] { if (const auto a = alive.lock(); a && *a) fn(); });
}

void MacLink::stop() { cancel(reconnect_), closeSocket(); }

Json MacLink::view() const {
  Json hosts = Json::List{}, pair;
  for (const Host &h : hosts_) {
    Json x{std::initializer_list<std::pair<std::string, Json>>{}};
    for (const char *k : {"id", "name", "os", "address", "lastSeen"}) if (h->has(k)) x.set(k, (*h)[k]);
    hosts.push(x);
  }
  if (pair_) pair = Json{{"phase", pair_->phase}, {"address", pair_->address}, {"port", pair_->port}, {"name", pair_->macName}, {"code", pair_->code}, {"error", pair_->error}};
  return Json{{"status", Json{{"state", state_}, {"message", message_}, {"busy", authed_ ? "" : busyBy_}}}, {"pairing", pair}, {"hosts", hosts}};
}

void MacLink::send(const Json &m) {
  if (!authed_ || !ws_ || !ws_->open()) return;
  quiet_.sent(ws_->quiet, m);
  ws_->ws->send(m.text());
}

void MacLink::startPairing(const std::string &address, int port, const std::string &name) {
  cancel(reconnect_);
  pair_ = std::make_shared<PairState>();
  pair_->phase = "connecting", pair_->address = address, pair_->port = port ? port : kPort, pair_->macName = name.empty() ? address : name;
  host_ = nullptr;
  dial(PairMode, address, pair_->port, false);
  changed();
}
void MacLink::confirmCode() {
  if (!pair_ || pair_->phase != "code" || mode_ != PairMode) return;
  raw(Json{{"t", "pair.confirm"}});
  pair_->phase = "waiting";
  changed();
}
void MacLink::cancelPair() {
  if (!pair_) return;
  if (mode_ == PairMode && pair_->phase != "failed") raw(Json{{"t", "pair.cancel"}});
  pair_ = nullptr;
  if (mode_ == PairMode) closeSocket();
  changed();
  reconnectLater();
}
void MacLink::forget(std::string id) {
  if (host_ && (*host_)["id"].is(id)) closeSocket();
  hosts_.erase(std::remove_if(hosts_.begin(), hosts_.end(), [&](const Host &h) { return (*h)["id"].is(id); }), hosts_.end());
  save();
  changed();
}
void MacLink::poke() {
  if (!ws_ && !pair_ && !stopped_) reconnectLater(300);
}
void MacLink::disconnect() {
  stopped_ = std::make_shared<Link::Stopped>(Link::Stopped{"local", ""});
  cancel(reconnect_);
  if (authed_) raw(Json{{"t", "bye"}}); // on purpose: the host doesn't wait for us
  closeSocket();
  setStatus("stopped", "");
}
void MacLink::connect(bool takeover, const std::string &prefer, const std::string &address, int port) {
  if (hosts_.empty() || pair_) return;
  if (const Host h = address.empty() ? nullptr : find(prefer); h && (!(*h)["address"].is(address) || (port && !(*h)["port"].is(port)))) {
    h->set("address", address);
    if (port) h->set("port", port);
    save();
  }
  stopped_ = nullptr;
  takeover_ = takeover, prefer_ = prefer, attempt_ = 0;
  reconnectLater(0);
}

// ---- the connection ----

MacLink::Host MacLink::find(const std::string &id) const {
  const auto x = std::find_if(hosts_.begin(), hosts_.end(), [&](const Host &h) { return (*h)["id"].is(id); });
  return id.empty() || x == hosts_.end() ? nullptr : *x;
}
void MacLink::save() {
  Json l = Json::List{};
  for (const Host &h : hosts_) l.push(*h);
  o_.save(l);
}

void MacLink::dial(Mode mode, const std::string &address, int port, bool seen) {
  closeSocket();
  cancel(reconnect_);
  mode_ = mode;
  nw_.clear(), nm_.clear();
  const auto s = ws_ = std::make_shared<LinkSock>();
  s->address = address, s->port = port, s->fromSeen = seen, s->lastRx = loop_.now();
  s->ws = WebSocket::dial(loop_, address, port, kMax, 5000);
  socks_.insert(s);
  const std::weak_ptr<LinkSock> me = s;
  s->ws->onOpen = [this, me] {
    const auto s = me.lock();
    if (!s) return;
    s->fp = s->ws->fingerprint();
    if (s == ws_) onOpen();
  };
  s->ws->onMessage = [this, me](std::string &&text, bool binary) {
    if (const auto s = me.lock(); s && s == ws_ && !binary) onMessage(text);
  };
  s->ws->onClose = [this, me](int, const std::string &) {
    const auto s = me.lock();
    if (!s) return;
    if (s == ws_ && !s->ws->error.empty()) lastError_ = s->ws->error;
    socks_.erase(s);
    if (s == ws_) onClose();
  };
}

void MacLink::onOpen() {
  const auto s = ws_;
  s->lastRx = loop_.now();
  lastError_.clear();
  if (mode_ == PairMode) {
    nw_ = randomHex(16);
    raw(Json{{"t", "pair.start"}, {"v", 1}, {"id", o_.id}, {"name", o_.name}, {"os", "mac"}, {"commit", commitOf(nw_)}});
    if (pair_) pair_->phase = "starting";
    return changed();
  }
  if (s->fp.empty() || s->fp != (*host_)["fp"].s()) {
    closeSocket();
    if (s->fromSeen || !(*host_)["address"].is(s->address)) {
      // Not where the host was: whatever told us it was there (a beacon) was wrong. Not that one again.
      if (s->fromSeen) badAt_.insert(at(s->address, s->port));
      lastError_ = "Another device answered at " + s->address;
      return reconnectLater();
    }
    return setStatus("identity_changed", (*host_)["name"].s() + " looks different now. Forget it and pair again.");
  }
  sayHello();
}

void MacLink::sayHello() {
  Json m{{"t", "hello"}, {"v", 1}, {"id", o_.id}, {"name", o_.name}, {"os", "mac"}, {"token", (*host_)["token"]}, {"fx", 1}};
  if (o_.hello) o_.hello(m);
  if (takeover_) m.set("takeover", true);
  raw(m);
  cancel(helloTimer_);
  helloTimer_ = after(kHello, [this] {
    helloTimer_ = 0;
    lastError_ = "No answer";
    if (ws_) ws_->ws->terminate();
  });
}

void MacLink::onMessage(const std::string &text) {
  Json m;
  if (!Json::parse(text, m) || m["t"].kind() != Json::String) return;
  ws_->lastRx = loop_.now();
  if (authed_ && Quiet::seen(ws_->quiet, m)) return;
  const std::string t = m["t"].s();
  if (t == "pair.nonce") return onNonce(m);
  if (t == "pair.ok") return onPairOk(m);
  if (t == "pair.cancel") return pairFailed("Pairing was cancelled on the other computer.");
  if (t == "welcome") return onWelcome(m);
  if (t == "error") return onError(m);
  if (t == "ping") {
    Json o{{"t", "pong"}};
    if (m.has("ts")) o.set("ts", m["ts"]);
    return authed_ ? raw(o) : void();
  }
  if (t == "pong") {
    if (!authed_ || m["ts"].kind() != Json::Number) return;
    rtt_ = int(std::clamp(double(loop_.now()) - m["ts"].num(), 0.0, 1e9));
    return on_.rtt ? on_.rtt() : void();
  }
  if (!authed_) return;
  for (const char *x : {"rtc.offer", "rtc2.offer", "audio.offer", "mic.offer", "cam.offer"}) if (t == x) if (const Json ice = oneIce()) m.set("ice", ice);
  if (on_.message) on_.message(m);
}
Json MacLink::oneIce() const { return authed_ && ws_ ? oneIceOf(one_, *ws_) : Json(); }

void MacLink::onNonce(const Json &m) {
  if (mode_ != PairMode || !pair_ || nw_.empty() || !nm_.empty()) return;
  const std::string &n = m["nonce"].s();
  if (n.size() < 32 || n.size() > 128 || n.size() % 2 || !isHex(n, n.size())) return pairFailed("The other computer sent a bad pairing message.");
  if (truthy(m["os"]) && !m["os"].is("mac")) return pairFailed("That computer isn’t a Mac. Pair from TwinDesk on it instead.");
  nm_ = n;
  raw(Json{{"t", "pair.reveal"}, {"nonce", nw_}});
  pair_->code = sasCode(ws_->fp, nw_, nm_);
  pair_->phase = "code";
  changed();
}

void MacLink::onPairOk(const Json &m) {
  if (mode_ != PairMode || !pair_ || pair_->phase != "waiting") return;
  if (m["token"].s().empty() || m["macId"].kind() != Json::String) return pairFailed("The other computer sent a bad pairing message.");
  const std::string id = m["macId"].s();
  host_ = std::make_shared<Json>(Json{{"id", id}, {"name", m["macName"].s().empty() ? pair_->macName : cut(m["macName"].s(), 64)}, {"os", truthy(m["os"]) ? m["os"] : Json("mac")}, {"address", pair_->address}, {"port", pair_->port}, {"fp", ws_->fp}, {"token", m["token"]}, {"lastSeen", loop_.now()}});
  hosts_.erase(std::remove_if(hosts_.begin(), hosts_.end(), [&](const Host &h) { return (*h)["id"].is(id); }), hosts_.end());
  hosts_.insert(hosts_.begin(), host_);
  save();
  pair_ = nullptr;
  mode_ = SessionMode;
  setStatus("connecting", "");
  sayHello();
}

void MacLink::onWelcome(const Json &m) {
  if (mode_ != SessionMode || authed_) return;
  cancel(helloTimer_);
  authed_ = true;
  attempt_ = 0, rtt_ = -1;
  one_ = m["one"].kind() == Json::Object ? m["one"] : Json();
  const Host h = host_;
  if (!m["macName"].s().empty()) h->set("name", cut(m["macName"].s(), 64));
  const auto tail = tailnet::clean(m["tail"]); // its Tailscale addresses, for away from its network
  if (!tail.empty() || truthy(m["tail"])) h->set("tail", tail);
  h->set("lastSeen", loop_.now());
  save();
  if (!unquiet_) unquiet_ = quiet_.onChange([this] { if (authed_) beat(); }); // a hold reaches the other end at once
  const auto every = std::make_shared<std::function<void()>>();
  *every = [this, next = std::weak_ptr<std::function<void()>>(every)] {
    const auto me = next.lock();
    ping_ = after(kPing, [me] { (*me)(); });
    beat();
  };
  cancel(ping_);
  ping_ = after(kPing, [every] { (*every)(); });
  takeover_ = false;
  busyBy_.clear();
  badAt_.clear();
  if (ws_->fromSeen && (!(*h)["address"].is(ws_->address) || !(*h)["port"].is(ws_->port))) h->set("address", ws_->address), h->set("port", ws_->port), save(); // the host is here now: proven
  setStatus("connected", "");
  if (on_.welcome) on_.welcome(m);
}

void MacLink::beat() {
  const auto s = ws_;
  if (!s || !s->open()) return;
  const int64_t now = loop_.now();
  const auto gone = [&] { lastError_ = "Stopped answering", s->ws->terminate(); };
  const auto q = quiet_.tick(s->quiet, now, s->lastRx, [&](const Json &m) { raw(m); });
  if (q.quiet ? q.dead : now - q.rx > kTimeout) return gone();
  if (!q.quiet || q.ping) raw(Json{{"t", "ping"}, {"ts", now}});
}

void MacLink::onError(const Json &m) {
  const std::string code = m["code"].kind() == Json::String ? m["code"].s() : m.has("code") ? str(m["code"]) : "undefined";
  if (mode_ == PairMode) {
    const std::string name = pair_ && !pair_->macName.empty() ? pair_->macName : "The other computer";
    std::string why = code == "version_mismatch" ? pairwords::versionMessage(m, name) : "";
    if (why.empty()) why = pairwords::macError(code);
    return pairFailed(why.empty() ? "Pairing failed (" + code + ")." : why);
  }
  if (code == "bad_token" && host_) {
    const std::string name = (*host_)["name"].s();
    forget((*host_)["id"].s());
    return setStatus("idle", name + " forgot this Mac. Pair again.");
  }
  const auto said = [&](const char *other) { return cut(truthy(m["message"]) ? str(m["message"]) : other, 120); };
  if (code == "replaced" || code == "released") stopped_ = std::make_shared<Link::Stopped>(Link::Stopped{code, said(code == "released" ? "Disconnected" : "Another device took over")});
  else if (code == "busy") lastError_ = busyBy_ = said("In use by another device");
  else lastError_ = "Closed (" + code + ")";
}

void MacLink::pairFailed(const std::string &error) {
  if (!pair_) return;
  pair_->phase = "failed", pair_->error = error, pair_->code.clear();
  closeSocket();
  changed();
  reconnectLater();
}

void MacLink::onClose() {
  cancel(ping_), cancel(helloTimer_);
  ws_ = nullptr;
  dropSession();
  if (mode_ == PairMode) {
    if (pair_ && pair_->phase != "failed") pairFailed(pair_->phase != "connecting" ? "The connection closed." : "Couldn’t connect to " + pair_->address + (lastError_.empty() ? "" : " (" + lastError_ + ")") + ".");
    return;
  }
  if (stopped_) return setStatus("stopped", std::string(stopped_->message));
  if (state_ != "identity_changed") reconnectLater();
}
void MacLink::dropSession() {
  if (!authed_) return;
  authed_ = false;
  if (on_.closed) on_.closed();
}

// Where discovery sees a host, unless something else answered there since the last session.
Json MacLink::seen(const Host &h) const {
  const Json s = o_.resolve ? o_.resolve((*h)["id"].s()) : Json();
  return s && !badAt_.count(at(s["address"].s(), s["port"].i())) ? s : Json();
}

// To the one asked for, else the latest one that discovery sees, else where the latest one was.
void MacLink::reconnectLater(int delay) {
  cancel(reconnect_);
  if (stopped_) return setStatus("stopped", std::string(stopped_->message));
  if (hosts_.empty() || pair_) {
    if (hosts_.empty() && state_ != "idle") setStatus("idle", std::string(message_));
    return;
  }
  if (delay < 0) delay = !busyBy_.empty() ? 10000 : std::min(attempt_, 2) * 1000 + 1000;
  attempt_++;
  if (state_ == "connected") setStatus("reconnecting", std::string(lastError_));
  cancel(reconnect_);
  reconnect_ = after(delay, [this] {
    reconnect_ = 0;
    Host h = find(prefer_);
    prefer_.clear();
    if (pair_ || ws_) return;
    if (o_.canConnect && !o_.canConnect()) return setStatus("standby", "");
    if (!h) for (const Host &x : hosts_) if (seen(x)) { h = x; break; }
    if (!h && !hosts_.empty()) h = hosts_[0];
    if (!h) return;
    const Json s = seen(h);
    const std::string here = (*h)["address"].s();
    const bool moved = s && (!s["address"].is(here) || !s["port"].is((*h)["port"].i()));
    setStatus("connecting", std::string(lastError_));
    host_ = h;
    if (moved) return dial(SessionMode, s["address"].s(), s["port"].i(), true);
    dial(SessionMode, tailnet::pick(here, bool(s), (*h)["tail"], attempt_, o_.tailnet), (*h)["port"].i(), false); // not seen here: every other time through Tailscale
  });
}

void MacLink::closeSocket() {
  const auto s = std::move(ws_);
  ws_ = nullptr;
  cancel(ping_), cancel(helloTimer_);
  dropSession();
  if (!s) return;
  if (s->open()) s->ws->close();
  else s->ws->terminate();
}
void MacLink::raw(const Json &m) {
  if (ws_ && ws_->open()) ws_->ws->send(m.text());
}
void MacLink::setStatus(const std::string &state, const std::string &message) {
  state_ = state, message_ = message;
  changed();
}

void MacLink::changed() { // each phase of a pairing that waits on the other computer has a time limit
  const std::string phase = pair_ && pairwords::limitOf(pair_->phase) ? pair_->phase : "";
  if (pair_ != limitFor_ || phase != limitPhase_) {
    cancel(limit_);
    limitFor_ = pair_, limitPhase_ = phase;
    if (!phase.empty()) limit_ = after(pairwords::limitOf(phase), [this, ps = pair_, phase] {
      if (limitFor_ == ps && ps->phase == phase) pairFailed(pairwords::limitMessage(phase, std::string(ps->macName), std::string(ps->address)));
    });
  }
  if (on_.change) on_.change();
}

} // namespace td
