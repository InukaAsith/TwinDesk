// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "meshserver.h"
#include "crypto.h"

namespace td {
namespace {

// shared/protocol.js
constexpr int kTick = 250, kPing = 1000, kTimeout = 8000, kIdlePing = 5000, kIdleTimeout = 15000, kBleTimeout = 20000, kUnauth = 70000, kMax = 16 * 1024 * 1024;
constexpr size_t kStranger = 256 * 1024;

bool phone(const std::string &os) { return os == "android" || os == "ios"; }
bool loopback(const std::string &a) { return a == "127.0.0.1" || a == "::1"; }
template <class T> bool erase(std::vector<T> &l, const T &x) {
  const auto at = std::find(l.begin(), l.end(), x);
  return at != l.end() && (l.erase(at), true);
}

} // namespace

MeshServer::MeshServer(Loop &loop, Quiet &quiet, const std::string &key, const std::string &cert, int port, std::string os, Hooks hooks)
    : loop_(loop), quiet_(quiet), os_(std::move(os)), on_(std::move(hooks)), wanted_(port), web_(loop, key, cert, size_t(kMax)) {
  web_.onSocket = [this](std::shared_ptr<WebSocket> ws) { connection(std::move(ws)); };
  web_.onSecure = on_.secure;
  if (on_.request) {
    http_ = std::make_unique<HttpServer>(loop, 5000, on_.request, on_.net); // Node's time for the next request
    web_.onHttp = [this](Handed &&h) { http_->adopt(std::move(h)); };
  }
  unquiet_ = quiet_.onChange([this] { if (tick_) liveness(); }); // a hold reaches the other end at once
}

MeshServer::~MeshServer() {
  *alive_ = false;
  closed_ = true;
  quiet_.offChange(unquiet_);
  for (const int t : {tick_, retry_}) loop_.cancel(t);
  for (const auto &s : socks_) s->ws->onMessage = nullptr, s->ws->onData = nullptr, s->ws->onClose = nullptr, s->ws->terminate();
}

void MeshServer::listen() {
  if (web_.listen(wanted_)) return on_.listening ? on_.listening() : void();
  if (on_.listenError) on_.listenError(web_.error());
  // The port taken (another copy, or a program in WSL with mirrored networking, #124): tried again every 10 s.
  if (web_.error() == "EADDRINUSE" || web_.error() == "EACCES") loop_.cancel(retry_), retry_ = loop_.after(10000, [this] { retry_ = 0, listen(); });
}

MeshSessionPtr MeshServer::find(const std::string &id) const {
  for (const auto &c : clients_) if (c->deviceId == id) return c;
  return nullptr;
}
MeshSessionPtr MeshServer::primary() const {
  if (const auto c = primaryId_.empty() ? nullptr : find(primaryId_)) return c;
  MeshSessionPtr best;
  for (const auto &c : clients_) {
    if (!best) best = c;
    else if (phone(best->os) != phone(c->os)) best = phone(c->os) ? best : c;
    else if (c->seq > best->seq) best = c;
  }
  return best;
}

void MeshServer::connection(std::shared_ptr<WebSocket> ws) {
  const auto c = std::make_shared<MeshSession>();
  const auto s = std::make_shared<MeshSock>();
  const int64_t now = loop_.now();
  s->ws = std::move(ws), s->ctx = c, s->lastRx = s->lastTx = now, s->address = s->ws->address;
  s->ble = loopback(s->address) && blePorts.count(s->ws->remotePort);
  s->blePort = s->ble ? s->ws->remotePort : 0;
  c->ws = s, c->connectedAt = c->lastRx = c->lastTx = now, c->address = s->address, c->ble = s->ble;
  // At most 16 sockets from one address that haven't authenticated: past that the oldest goes, never the new one,
  // so a phone retrying on flaky Wi-Fi always gets in. Our own Bluetooth/wired pipes are loopback.
  if (!loopback(c->address)) {
    MeshSessionPtr oldest;
    int waiting = 0;
    for (const auto &x : sessions_) if (!x->authed && x->address == c->address && !waiting++) oldest = x;
    if (waiting >= 16) oldest->ws->ws->terminate();
  }
  sessions_.push_back(c);
  arm();
  socks_.insert(s);
  const std::weak_ptr<MeshSock> me = s;
  s->ws->onMessage = [this, me](std::string &&m, bool binary) { if (const auto s = me.lock()) message(s, std::move(m), binary); };
  s->ws->onData = [this, me] { if (const auto s = me.lock()) s->lastBytes = loop_.now(); }; // pieces of a big message: heard (#904)
  s->ws->onClose = [this, me](int code, const std::string &) {
    const auto s = me.lock();
    if (s) socks_.erase(s), socketClosed(s, code);
  };
}

void MeshServer::socketClosed(const MeshSockPtr &s, int code) {
  const MeshSessionPtr c = s->ctx.lock();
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
  erase(sessions_, c);
  const bool was = erase(clients_, c);
  if (on_.ilDrop) on_.ilDrop(c); // its input lane
  if (on_.closed) on_.closed(c, was && code == 1006 && !c->expectedClose && !c->released && !closed_);
}

// hello {resume}: the session's guest reached us another way (the network, once both are on one, or Bluetooth).
// The new socket becomes the session's, the old one stays as the fallback.
void MeshServer::resume(const MeshSessionPtr &tmp, const Json &m) {
  MeshSessionPtr c;
  for (const auto &x : clients_) if (!c && !x->resumeKey.empty() && m["resume"].is(x->resumeKey) && m["id"].is(x->deviceId)) c = x;
  if (!c) return fail(tmp, "bad_message", "Nothing to resume");
  erase(sessions_, tmp);
  const MeshSockPtr s = tmp->ws;
  if (c->alt) c->ws->detached = true, c->ws->ws->terminate(); // already moved once: the newest path replaces the current one
  else c->alt = c->ws;
  s->ctx = c;
  c->ws = s, c->ble = s->ble, c->address = s->address;
  s->ws->send(Json{{"t", "welcome"}, {"v", 1}, {"resumed", true}}.text());
  if (on_.transport) on_.transport(c);
}

void MeshServer::message(const MeshSockPtr &s, std::string &&data, bool binary) {
  const MeshSessionPtr c = s->ctx.lock();
  if (!c || (mac() && s->detached)) return;
  c->lastRx = s->lastRx = loop_.now();
  Json m;
  // Nobody we don't know yet has much to say: a hello is a few hundred bytes.
  if (binary || (!c->authed && data.size() > kStranger) || !Json::parse(data, m) || m["t"].kind() != Json::String) return fail(c, "bad_message", "Expected a JSON object with a \"t\" field");
  std::string().swap(data);
  const Json &t = m["t"];

  if (!c->authed) {
    if (asleep_ && t.is("hello")) return fail(c, "asleep", "Asleep"); // a dark wake: not for a session
    if (t.is("hello") && m["resume"].kind() == Json::String) return resume(c, m);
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
    if (!c->released && on_.parted) on_.parted(c);
    c->released = true;
    dropAlt(c); // the whole session goes, its fallback path too
    return c->ws->ws->close();
  }
  if (t.is("pong")) {
    if (m["ts"].kind() == Json::Number && s == c->ws) { // the session's socket only, not the fallback's
      c->rtt = int(std::clamp(double(loop_.now()) - m["ts"].num(), 0.0, 1e9));
      if (on_.rtt) on_.rtt(c);
    }
    return;
  }
  // Battery alerts need the session itself, before the message is routed.
  if (!mac() && t.is("phone.info") && !s->detached && (s == c->ws || s == c->alt) && on_.phoneInfo) on_.phoneInfo(c, m);
  if (on_.message) on_.message(m, c, s);
}

// Looks at every socket four times a second while there is one; with none, nothing wakes the app.
void MeshServer::arm() {
  if (tick_ || closed_) return;
  tick_ = loop_.after(kTick, [this] {
    tick_ = 0;
    liveness();
    if (!sessions_.empty()) arm();
  });
}

// Pings the sockets that have been silent for their interval, closes the ones silent too long.
// Each of a session's sockets on its own (a quiet fallback goes; the session lives on).
void MeshServer::liveness() {
  const int64_t now = loop_.now();
  const auto l = sessions_;
  for (const auto &c : l) {
    if (!c->authed) {
      if (now - c->connectedAt > kUnauth) c->ws->ws->terminate();
      continue;
    }
    for (const MeshSockPtr &s : {c->ws, c->alt}) if (s) check(c, s, now);
  }
}

void MeshServer::check(const MeshSessionPtr &c, const MeshSockPtr &s, int64_t now) {
  const auto flag = busy_.find(c->deviceId);
  const bool busy = flag == busy_.end() ? c == primary() : flag->second;
  const bool own = s == c->ws; // the session's own socket: its times are the client's
  const auto b = s->blePort ? blePorts.find(s->blePort) : blePorts.end();
  // A big message takes seconds (Bluetooth, a slow Wi-Fi): bytes still arriving count as a sign of life.
  int64_t rx = std::max({own ? c->lastRx : s->lastRx, s->lastBytes, b == blePorts.end() ? 0 : b->second});
  // Quiet links (shared/quiet.js): both ends idle, a ping every few minutes. Not through Bluetooth; never the input
  // partner's link (setBusy true).
  if (!s->ble && s->ws->open()) {
    const auto q = quiet_.tick(s->quiet, now, rx, [&](const Json &m) { raw(s, m); }, flag != busy_.end() && flag->second, {s->address, own ? c->lastTx : s->lastTx, s->ws->buffered()});
    if (q.quiet) {
      if (q.dead) s->ws->terminate();
      else if (q.ping) s->lastPing = now, raw(s, Json{{"t", "ping"}, {"ts", now}});
      return;
    }
    rx = q.rx;
  }
  const int64_t limit = s->ble ? kBleTimeout : quiet_.silence(busy ? kTimeout : kIdleTimeout, phone(c->os));
  if (now - rx > limit) return s->ws->terminate();
  // A busy link pings on its own every second (both ends measure the round trip, which the window shows); an idle one
  // only when nothing was sent for a while.
  if (!s->ws->open() || (busy ? now - s->lastPing < kPing : now - (own ? c->lastTx : s->lastTx) < kIdlePing)) return;
  s->lastPing = now;
  const Json ping{{"t", "ping"}, {"ts", now}};
  if (own) send(c, ping);
  else raw(s, ping);
}

void MeshServer::raw(const MeshSockPtr &s, const Json &m) {
  s->ws->send(m.text());
  s->lastTx = loop_.now();
}

void MeshServer::send(const Ctx &x, const Json &m) {
  const MeshSessionPtr c = of(x);
  if (!c || !c->ws->ws->open()) return;
  Json n = m;
  // A phone on the USB cable (or over Tailscale): its WebRTC goes through the relay too (wired.js / tailturn.js).
  const Json &ice = c->ice.kind() == Json::Null ? c->tailIce : c->ice;
  const Json &t = m["t"];
  if (ice.kind() != Json::Null && (t.is("rtc.offer") || (t.is("rtc2.offer") && !mac()) || t.is("audio.offer"))) n.set("ice", ice);
  if (on_.offer) n = on_.offer(c, n);
  if (one_) n = one_->offer(std::move(n), *c->ws->ws, c->ble, c->ice.kind() != Json::Null);
  // Cursor › Mouse and keyboard over Bluetooth: the pointer and keys on that socket.
  const MeshSockPtr s = on_.route ? on_.route(c->ws, c->alt, n) : c->ws;
  quiet_.sent(s->quiet, n);
  raw(s, n);
  c->lastTx = s->lastTx;
}

void MeshServer::dropAlt(const MeshSessionPtr &c) {
  if (!c->alt) return;
  const MeshSockPtr alt = std::move(c->alt);
  c->alt = nullptr;
  alt->detached = true;
  alt->ws->close();
}

// Send an error and close the socket(s) of that client.
void MeshServer::fail(const Ctx &x, const std::string &code, const std::string &message) {
  const MeshSessionPtr c = of(x);
  c->expectedClose = true;
  fprintf(stderr, "[server] %s%s: %s: %s\n", (c->name.empty() ? c->address : c->name).c_str(), c->ble ? " (Bluetooth)" : "", code.c_str(), message.c_str());
  send(c, Json{{"t", "error"}, {"code", code}, {"message", message}});
  dropAlt(c); // the whole session goes, not just this path of it
  c->ws->ws->close();
}
void MeshServer::close(const Ctx &x) { of(x)->ws->ws->close(); }

// Mark c authenticated. One with the same device id replaces the older socket of that device only; the others stay.
void MeshServer::authenticate(const Ctx &x, const Who &who, const Json &welcome) {
  const MeshSessionPtr c = of(x);
  if (asleep_) return fail(c, "asleep", "Asleep"); // it fell asleep while this one waited
  c->pendingId = who.deviceId;
  const auto again = [this, alive = alive_, weak = std::weak_ptr<MeshSession>(c), who, welcome] {
    const MeshSessionPtr c = weak.lock();
    if (!*alive || !c || c->released || c->authed || std::find(sessions_.begin(), sessions_.end(), c) == sessions_.end() || !c->ws->ws->open()) return;
    authenticate(c, who, welcome);
  };
  // The files engine starts on demand and its port goes in this welcome: when it isn't listening yet the welcome
  // waits for it, a few tens of ms, never long.
  if (c->fxWanted && c->fx2Wanted && !c->fx2Waited && on_.fx2Wait) {
    c->fx2Waited = true;
    if (on_.fx2Wait(1500, again)) return;
    c->fx2Waited = false;
  }
  if (!c->tailWaited && on_.tailWait) {
    c->tailWaited = true;
    if (on_.tailWait(c, who.os, again)) return;
    c->tailWaited = false;
  }
  if (const MeshSessionPtr old = find(who.deviceId); old && old != c) {
    erase(clients_, old);
    fail(old, "replaced", "Another connection from a paired device replaced this one");
  }
  c->authed = true;
  c->deviceId = who.deviceId, c->name = who.name, c->os = who.os;
  c->seq = ++seq_;
  c->ice = on_.iceFor ? on_.iceFor(c) : Json(); // a phone through adb reverse: the relay's RTCConfiguration
  c->tailIce = c->ice.kind() == Json::Null && on_.tailIceFor ? on_.tailIceFor(c) : Json(); // a phone over Tailscale: its own relay
  c->resumeKey = on_.randomHex(16);
  clients_.push_back(c);
  // The input lane: a lane of its own, when its hello asked, over the network only.
  const Json il = c->ilWanted.kind() != Json::Null && !c->ble && on_.ilOffer ? on_.ilOffer(c) : Json();
  c->fx = c->fxWanted ? on_.randomHex(16) : ""; // fast files: this session's token
  c->fx2 = !c->fx.empty() && c->fx2Wanted && on_.fx2Port ? on_.fx2Port() : 0; // its files engine's port
  Json w = welcome;
  w.set("resume", c->resumeKey);
  if (one_) w.set("one", one_->welcome());
  if (c->tds) w.set("tds", 1);
  if (on_.welcome) on_.welcome(w);
  if (il.kind() != Json::Null) w.set("il", il);
  if (!c->fx.empty()) w.set("fx", c->fx);
  if (c->fx2) w.set("fx2", Json{{"port", c->fx2}});
  send(c, w);
  if (on_.client) on_.client(c);
}

void MeshServer::endSoon(const MeshSessionPtr &c) { // an older app never answers the close
  loop_.after(1000, [weak = std::weak_ptr<MeshSession>(c)] { if (const auto c = weak.lock()) c->ws->ws->terminate(); });
}

void MeshServer::release(MeshSessionPtr c) {
  if (!c) return;
  c->released = true;
  if (on_.parted) on_.parted(c);
  fail(c, "released", "The " + word() + " disconnected");
  endSoon(c);
}

void MeshServer::releasePhone(const std::string &id) {
  const auto end = [this](const MeshSessionPtr &c) {
    c->released = true;
    fail(c, "released", "The " + word() + " disconnected the phone");
    endSoon(c);
  };
  const auto l = clients_;
  if (mac() || !id.empty()) {
    for (const auto &c : l) if (phone(c->os) && (id.empty() || c->deviceId == id)) end(c);
  } else if (const auto c = primary(); c && phone(c->os)) end(c);
}

bool MeshServer::arriving(const std::string &id) const {
  return std::any_of(sessions_.begin(), sessions_.end(), [&](const MeshSessionPtr &c) { return !c->authed && c->pendingId == id && !c->expectedClose && !c->released && c->ws->ws->open(); });
}

// The computer is going to sleep: the sessions end with `asleep`, and until it wakes for real hellos are refused. A
// dark wake (Power Nap, network upkeep) answers for a few seconds now and then: a guest let in then only went silent
// again, every ~20 s.
std::vector<std::string> MeshServer::sleep(bool on) {
  asleep_ = on;
  std::vector<std::string> ids;
  if (!on) return ids;
  const auto l = clients_, all = sessions_;
  for (const auto &c : l) ids.push_back(c->deviceId);
  if (!mac()) {
    for (const auto &c : l) c->released = true, fail(c, "asleep", "Went to sleep");
    return ids;
  }
  for (const auto &c : all) { // the ones whose welcome still waits for fast files too
    if (find(c->deviceId) != c && (c->authed || !c->fx2Waited)) continue;
    const MeshSockPtr ws = c->ws, alt = c->alt;
    c->released = true;
    if (!c->expectedClose) fail(c, "asleep", "Asleep");
    // End the session even if the guest never answers the goodbye.
    if (std::find(sessions_.begin(), sessions_.end(), c) != sessions_.end()) socketClosed(ws, 1005);
    ws->detached = true;
    loop_.after(1000, [a = std::weak_ptr<WebSocket>(ws->ws), b = alt ? std::weak_ptr<WebSocket>(alt->ws) : std::weak_ptr<WebSocket>()] {
      for (const auto &w : {a, b}) if (const auto x = w.lock()) x->terminate();
    });
  }
  return ids;
}

// Close every socket that belongs to a device id (used by Forget).
void MeshServer::closeDevice(const std::string &id, const std::string &code, const std::string &message) {
  if (on_.forget) on_.forget(id);
  const auto l = sessions_;
  for (const auto &c : l) if (c->authed && c->deviceId == id) fail(c, code, message);
}

} // namespace td
