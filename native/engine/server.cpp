// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "server.h"
#include "crypto.h"

namespace td {
namespace {

// shared/protocol.js
constexpr int kPing = 1000, kTimeout = 8000, kBleTimeout = 20000, kUnauth = 70000, kGrace = 30000, kMax = 16 * 1024 * 1024;
constexpr size_t kStranger = 256 * 1024;

bool phone(const std::string &os) { return os == "android" || os == "ios"; }
bool loopback(const std::string &a) { return a == "127.0.0.1" || a == "::1"; }

} // namespace

Server::Server(Loop &loop, Quiet &quiet, const std::string &key, const std::string &cert, int port, std::string word, Hooks hooks)
    : loop_(loop), quiet_(quiet), word_(std::move(word)), on_(std::move(hooks)), wanted_(port), web_(loop, key, cert, size_t(kMax)) {
  web_.onSocket = [this](std::shared_ptr<WebSocket> ws) { connection(std::move(ws)); };
  if (on_.request) {
    http_ = std::make_unique<HttpServer>(loop, 5000, on_.request, on_.net); // Node's time for the next request
    web_.onHttp = [this](Handed &&h) { http_->adopt(std::move(h)); };
  }
  unquiet_ = quiet_.onChange([this] { if (tick_) liveness(); }); // a hold reaches the other end at once
}

Server::~Server() {
  *alive_ = false;
  closed_ = true;
  quiet_.offChange(unquiet_);
  for (const int t : {tick_, graceTimer_, retry_}) loop_.cancel(t);
  for (const auto &s : socks_) s->ws->onMessage = nullptr, s->ws->onData = nullptr, s->ws->onClose = nullptr, s->ws->terminate();
}

void Server::listen() {
  if (web_.listen(wanted_)) return on_.listening ? on_.listening() : void();
  if (on_.listenError) on_.listenError(web_.error());
  // The port taken (another copy, or a program in WSL with mirrored networking, #124): tried again every 10 s.
  if (web_.error() == "EADDRINUSE" || web_.error() == "EACCES") loop_.cancel(retry_), retry_ = loop_.after(10000, [this] { retry_ = 0, listen(); });
}

void Server::connection(std::shared_ptr<WebSocket> ws) {
  const auto c = std::make_shared<Session>();
  const auto s = std::make_shared<Sock>();
  const int64_t now = loop_.now();
  s->ws = std::move(ws), s->ctx = c, s->lastRx = now, s->address = s->ws->address;
  s->ble = loopback(s->address) && blePorts.count(s->ws->remotePort);
  s->blePort = s->ble ? s->ws->remotePort : 0;
  c->ws = s, c->connectedAt = c->lastRx = now, c->address = s->address, c->ble = s->ble;
  // At most 16 sockets from one address that haven't authenticated: past that the oldest goes, never the new one,
  // so a phone retrying on flaky Wi-Fi always gets in. Our own Bluetooth/wired pipes are loopback.
  if (!loopback(c->address)) {
    SessionPtr oldest;
    int waiting = 0;
    for (const auto &x : sessions_) if (!x->authed && x->address == c->address && !waiting++) oldest = x;
    if (waiting >= 16) oldest->ws->ws->terminate();
  }
  sessions_.push_back(c);
  arm();
  socks_.insert(s);
  const std::weak_ptr<Sock> me = s;
  s->ws->onMessage = [this, me](std::string &&m, bool binary) { if (const auto s = me.lock()) message(s, std::move(m), binary); };
  s->ws->onData = [this, me] { 
    if (const auto s = me.lock()) s->lastBytes = loop_.now(), s->ctx.lock() == current && on_.heard ? on_.heard() : void();
  }; // pieces of a big message: heard (#904)
  s->ws->onClose = [this, me](int code, const std::string &) {
    const auto s = me.lock();
    if (s) socks_.erase(s), socketClosed(s, code);
  };
}

void Server::socketClosed(const SockPtr &s, int code) {
  const SessionPtr c = s->ctx.lock();
  if (s->detached || !c) return;
  if (c->alt == s) {
    c->alt = nullptr;
    return on_.transport ? on_.transport(c) : void();
  }
  if (c->ws != s) return;
  // The session's socket went, its other one is still there: carry on through that one.
  if (c->alt && c->alt->ws->open()) {
    c->ws = std::move(c->alt), c->alt = nullptr;
    c->ble = c->ws->ble, c->address = c->ws->address;
    return on_.transport ? on_.transport(c) : void();
  }
  sessions_.erase(std::remove(sessions_.begin(), sessions_.end(), c), sessions_.end());
  const bool was = current == c;
  if (was) {
    current = nullptr;
    if (phone(c->os) && !c->released) startGrace(c->deviceId);
  }
  if (on_.closed) on_.closed(c, was && code == 1006 && !c->expectedClose && !c->released && !closed_);
}

// hello {resume}: the session's guest reached us another way (the network, once both are on one).
// The new socket becomes the session's, the old one stays as the fallback.
void Server::resume(const SessionPtr &tmp, const Json &m) {
  const SessionPtr c = of(current);
  if (!c || c->resumeKey.empty() || !m["resume"].is(c->resumeKey) || !m["id"].is(c->deviceId)) return fail(tmp, "bad_message", "Nothing to resume");
  sessions_.erase(std::remove(sessions_.begin(), sessions_.end(), tmp), sessions_.end());
  const SockPtr s = tmp->ws;
  if (c->alt) c->ws->detached = true, c->ws->ws->terminate(); // already moved once: the newest path replaces the current one
  else c->alt = c->ws;
  s->ctx = c;
  c->ws = s, c->ble = s->ble, c->address = s->address;
  raw(s, Json{{"t", "welcome"}, {"v", 1}, {"resumed", true}});
  if (on_.transport) on_.transport(c);
}

void Server::message(const SockPtr &s, std::string &&data, bool binary) {
  const SessionPtr c = s->ctx.lock();
  if (!c || (mac() && s->detached)) return;
  c->lastRx = s->lastRx = loop_.now();
  if (c == current && on_.heard) on_.heard();
  Json m;
  // Nobody we don't know yet has much to say: a hello is a few hundred bytes.
  if (binary || (!c->authed && data.size() > kStranger) || !Json::parse(data, m) || m["t"].kind() != Json::String) return fail(c, "bad_message", "Expected a JSON object with a \"t\" field");
  std::string().swap(data);
  const Json &t = m["t"];

  if (!c->authed) {
    if (asleep_ && t.is("hello")) return fail(c, "asleep", "Asleep"); // a dark wake: not for a session
    // Disconnect while hello is in flight (the phone is still "connecting"). Bye is allowed
    // here so a deferred welcome cannot commit afterwards. Only a phone is remembered.
    if (t.is("bye")) {
      c->released = true;
      if (phone(c->pendingOs) && (!c->canRevokeReturn || c->canRevokeReturn()) && (!current || current == c->returnBase.lock()) && !(c->automaticReturn && m["retry"].yes())) noteReleased(c->pendingId);
      return c->ws->ws->close();
    }
    // rc:1 is a reclaim (shared/reclaim.js, #192/#266): before resume.
    if (t.is("hello") && !m["rc"].is(1) && m["resume"].kind() == Json::String) return resume(c, m);
    if (t.is("hello") || t.s().compare(0, 5, "pair.") == 0) return on_.preauth(c, m);
    return fail(c, "bad_message", "\"" + t.s() + "\" is not allowed before welcome");
  }
  if (Quiet::seen(s->quiet, m)) return; // `idle {on}`: the other end's side of a quiet link

  if (t.is("ping")) {
    Json pong{{"t", "pong"}};
    if (m.has("ts")) pong.set("ts", m["ts"]);
    return send(c, pong);
  }
  if (t.is("bye")) { // Disconnect there: nothing to wait for
    c->released = true;
    // A phone's own Disconnect. A computer guest must not be written into the return consent.
    if (current == c && phone(c->os) && !(c->automaticReturn && m["retry"].yes())) noteReleased(c->deviceId);
    dropAlt(c); // the whole session goes, its fallback path too
    return c->ws->ws->close();
  }
  if (t.is("pong")) {
    if (m["ts"].kind() == Json::Number && (mac() || s == c->ws)) { // the session's socket only, not the fallback's
      c->rtt = int(std::clamp(double(loop_.now()) - m["ts"].num(), 0.0, 1e9));
      if (on_.rtt) on_.rtt(c);
    }
    return;
  }
  if (on_.message) on_.message(m, c, s);
}

// Pings and silence checks every PING_MS while any socket is open; with none, nothing wakes the app.
void Server::arm() {
  if (tick_ || closed_) return;
  tick_ = loop_.after(kPing, [this] {
    tick_ = 0;
    liveness();
    if (!sessions_.empty()) arm();
  });
}

void Server::liveness() {
  const int64_t now = loop_.now();
  const auto l = sessions_;
  for (const auto &c : l) {
    if (!c->authed) {
      if (now - c->connectedAt > kUnauth) c->ws->ws->terminate();
      continue;
    }
    // Each of the session's sockets on its own (a quiet fallback goes; the session lives on).
    for (const SockPtr &s : {c->ws, c->alt}) {
      if (!s) continue;
      const int64_t limit = s->ble ? kBleTimeout : quiet_.silence(kTimeout, phone(c->os));
      const auto b = s->blePort ? blePorts.find(s->blePort) : blePorts.end();
      int64_t rx = std::max({s->lastRx, s->lastBytes, b == blePorts.end() ? 0 : b->second}); // bytes of a big message still arriving count too
      // Quiet links (shared/quiet.js): both ends idle, a ping every few minutes. Not through Bluetooth.
      if (!s->ble && s->ws->open()) {
        const auto q = quiet_.tick(s->quiet, now, rx, [&](const Json &m) { raw(s, m); }, false, {s->address, 0, s->ws->buffered()});
        if (q.quiet) {
          if (q.dead) s->ws->terminate();
          else if (q.ping) raw(s, Json{{"t", "ping"}, {"ts", now}});
          continue;
        }
        rx = q.rx;
      }
      if (now - rx > limit) s->ws->terminate();
      else raw(s, Json{{"t", "ping"}, {"ts", now}});
    }
  }
}

void Server::send(const Ctx &x, const Json &m) {
  const SessionPtr c = of(x);
  if (!c || !c->ws->ws->open()) return;
  Json n = m;
  // A phone on the USB cable (or over Tailscale): its WebRTC goes through the relay too (wired.js / tailturn.js).
  const Json &ice = c->ice.kind() == Json::Null ? c->tailIce : c->ice;
  const Json &t = m["t"];
  if (ice.kind() != Json::Null && (t.is("rtc.offer") || (t.is("rtc2.offer") && !mac()) || t.is("audio.offer"))) n.set("ice", ice);
  if (on_.offer) n = on_.offer(c, n);
  if (one_) n = one_->offer(std::move(n), *c->ws->ws, c->ble, c->ice.kind() != Json::Null);
  // Cursor › Mouse and keyboard over Bluetooth: the pointer and keys on that socket.
  const SockPtr s = on_.route ? on_.route(c->ws, c->alt, n) : c->ws;
  quiet_.sent(s->quiet, n);
  raw(s, n);
}

void Server::dropAlt(const SessionPtr &c) {
  if (!c->alt) return;
  const SockPtr alt = std::move(c->alt);
  c->alt = nullptr;
  alt->detached = true;
  alt->ws->close();
}

// Send an error and close the socket.
void Server::fail(const Ctx &x, const std::string &code, const std::string &message) {
  const SessionPtr c = of(x);
  c->expectedClose = true;
  fprintf(stderr, "[server] %s%s: %s: %s\n", (c->name.empty() ? c->address : c->name).c_str(), c->ble ? " (Bluetooth)" : "", code.c_str(), message.c_str());
  send(c, Json{{"t", "error"}, {"code", code}, {"message", message}});
  dropAlt(c); // the whole session goes, not just this path of it
  c->ws->ws->close();
}
void Server::close(const Ctx &x) { of(x)->ws->ws->close(); }

// Mark c authenticated; a newer client replaces the older one.
// gate: reclaim only. Run at the commit, after the fast-files wait, before anyone is evicted.
// Not ok: this socket is refused and the session already held stays.
void Server::authenticate(const Ctx &x, const Who &who, const Json &welcome, std::function<Refusal()> gate) {
  const SessionPtr c = of(x);
  if (mac() && asleep_) return fail(c, "asleep", "Asleep"); // it fell asleep while this one waited
  c->pendingId = who.deviceId, c->pendingOs = who.os;
  if (gate) c->gate = std::move(gate);
  const auto released = [&] { fail(c, "released", "The " + word_ + " disconnected"); };
  // Bye already won (Disconnect while connecting). Do not commit, and do not evict whoever is current.
  if (c->released) return released();
  const auto again = [this, alive = alive_, weak = std::weak_ptr<Session>(c), who, welcome] {
    const SessionPtr c = weak.lock();
    if (!*alive || !c || c->released || c->authed || std::find(sessions_.begin(), sessions_.end(), c) == sessions_.end() || !c->ws->ws->open()) return;
    authenticate(c, who, welcome, nullptr);
  };
  // Fast files v2: the files engine starts on demand and its port goes in this welcome, so when it isn't
  // listening yet the welcome waits for it, a few tens of ms. Never long: without it, the fx way.
  const bool fxOn = on_.fxOn && on_.fxOn();
  if (c->fxWanted && c->fx2Wanted && fxOn && !c->fx2Waited && on_.fx2Wait) {
    c->fx2Waited = true;
    if (on_.fx2Wait(1500, again)) return;
    c->fx2Waited = false;
  }
  if (!c->tailWaited && on_.tailWait) {
    c->tailWaited = true;
    if (on_.tailWait(c, who.os, again)) return;
    c->tailWaited = false;
  }
  if (c->gate) {
    const auto g = std::move(c->gate);
    c->gate = nullptr;
    const Refusal r = g();
    if (!r.ok) return fail(c, r.code.empty() ? "busy" : r.code, r.message.empty() ? "Reclaim refused" : r.message);
  }
  if (current && current != c) {
    const SessionPtr old = of(current);
    current = nullptr;
    old->released = true; // taken over: a phone gets no grace
    // A computer a phone took over from waits and comes back when the phone lets go (busy);
    // one a computer took over from stays away until someone connects it again (replaced).
    if (phone(who.os) && !phone(old->os)) fail(old, "busy", "In use by " + who.name);
    else fail(old, "replaced", old->deviceId == who.deviceId ? "Another connection from this device replaced this one" : who.name + " took over");
  }
  c->authed = true;
  c->deviceId = who.deviceId, c->name = who.name, c->os = who.os;
  c->ice = on_.iceFor ? on_.iceFor(c) : Json(); // a phone through adb reverse: the relay's RTCConfiguration
  c->tailIce = c->ice.kind() == Json::Null && on_.tailIceFor ? on_.tailIceFor(c) : Json(); // a phone over Tailscale: its own relay
  c->resumeKey = on_.randomHex(16);
  // Fast files (shared/fastfile.js): when its hello asked and this app serves them, a token for them,
  // and fast files v2 (shared/fx2.js) when it asked too and our files engine is listening.
  c->fx = c->fxWanted && fxOn ? on_.randomHex(16) : "";
  c->fx2 = !c->fx.empty() && c->fx2Wanted && on_.fx2Port ? on_.fx2Port() : 0;
  current = c;
  // The input lane (shared/inputlane.js): when its hello asked, over the network only.
  const Json il = c->ilWanted.kind() != Json::Null && !c->ble && on_.ilOffer ? on_.ilOffer(c) : Json();
  Json w = welcome;
  w.set("resume", c->resumeKey);
  if (one_) w.set("one", one_->welcome());
  if (!c->fx.empty()) w.set("fx", c->fx);
  if (c->fx2) w.set("fx2", Json{{"port", c->fx2}});
  if (on_.welcome) on_.welcome(c, w);
  if (il.kind() != Json::Null) w.set("il", il);
  send(c, w);
  if (on_.client) on_.client(c);
}

// A phone holds the session (or just dropped it and may resume): computers are refused.
bool Server::phoneHolds() { return (current && phone(current->os)) || (!graceId.empty() && loop_.now() < graceUntil); }

void Server::startGrace(const std::string &id) {
  loop_.cancel(graceTimer_);
  graceId = id, graceUntil = loop_.now() + kGrace;
  graceTimer_ = loop_.after(kGrace, [this] { graceTimer_ = 0, endPhoneGrace(); });
}
// The computers may connect again (the phone's grace ran out, or it was let go).
void Server::endPhoneGrace() {
  loop_.cancel(graceTimer_);
  graceTimer_ = 0;
  if (graceId.empty()) return;
  graceId.clear();
  if (on_.phoneFree) on_.phoneFree();
}

// A phone hello that has not committed yet (fast files can defer welcome). Disconnect during
// that wait must block reclaim and must not let the callback welcome.
void Server::releasePending(const std::string &id) {
  const auto l = sessions_;
  for (const auto &c : l) {
    if (c->authed || c->released || c->pendingId.empty() || !phone(c->pendingOs) || (!id.empty() && c->pendingId != id)) continue;
    c->released = true;
    noteReleased(c->pendingId);
    if (c->ws->ws->open()) c->ws->ws->close();
  }
}

// Disconnect on purpose (a phone or a computer): it doesn't resume or reconnect by itself, and
// a computer may connect at once.
void Server::release() {
  if (const SessionPtr c = of(current)) {
    if (phone(c->os)) noteReleased(c->deviceId);
    c->released = true;
    fail(c, "released", "The " + word_ + " disconnected");
    loop_.after(1000, [s = std::weak_ptr<WebSocket>(c->ws->ws)] { if (const auto x = s.lock()) x->terminate(); }); // an older app never answers the close
  }
  endPhoneGrace();
}

bool Server::arriving(const std::string &id) const {
  return std::any_of(sessions_.begin(), sessions_.end(), [&](const SessionPtr &c) { return !c->authed && c->pendingId == id && !c->expectedClose && !c->released && c->ws->ws->open(); });
}

// The computer is going to sleep: the session ends with `asleep`, and until it wakes for real hellos are refused.
std::string Server::sleep(bool on) {
  asleep_ = on;
  if (mac()) {
    if (!on) return "";
    const SessionPtr guest = of(current);
    const auto l = sessions_;
    for (const auto &c : l) {
      if (c != guest && (c->authed || !c->fx2Waited)) continue; // or one still waiting for its welcome
      const SockPtr s = c->ws, alt = c->alt;
      c->released = true; // no phone grace, and the phone may still come back by itself later
      if (!c->expectedClose) fail(c, "asleep", "Asleep");
      // It ends here even if the guest never answers the close.
      if (std::find(sessions_.begin(), sessions_.end(), c) != sessions_.end()) socketClosed(s, 0);
      s->detached = true;
      for (const SockPtr &x : {s, alt}) if (x) loop_.after(1000, [w = std::weak_ptr<WebSocket>(x->ws)] { if (const auto ws = w.lock()) ws->terminate(); });
    }
    endPhoneGrace();
    return guest ? guest->deviceId : "";
  }
  const SessionPtr c = on ? of(current) : nullptr;
  if (!c) return "";
  c->released = true; // no phone grace: it's told why
  fail(c, "asleep", "Went to sleep");
  return c->deviceId;
}

// Close every socket that belongs to a device id (used by Forget).
void Server::closeDevice(const std::string &id, const std::string &code, const std::string &message) {
  if (on_.forget) on_.forget(id);
  const auto l = sessions_;
  for (const auto &c : l) if (c->deviceId == id) fail(c, code, message);
}

} // namespace td
