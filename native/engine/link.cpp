// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "link.h"
#include "js.h"
#include "crypto.h"
#include "ownnet.h"
#include "routes.h"

namespace td {
namespace {

constexpr int kPairDials = 7500; // all of them, within pairwords' time for connecting
constexpr int kHello = 4000, kBle = 20000, kPing = 1000, kTimeout = 8000, kIdlePing = 5000, kIdleTimeout = 15000, kPort = 47800;
constexpr size_t kMax = 16 * 1024 * 1024;
constexpr int64_t kResumeRetry = 5000, kResumeLasted = 60000, kResumeMax = 5 * 60000, kNetworkRetry = 15000, kBleAgain = 5 * 60000;

bool isBle(const std::string &a) { return a.rfind("ble:", 0) == 0; }
std::string osOf(const Json &o) {
  for (const char *x : {"mac", "win", "linux", "android", "ios"}) if (o.is(x)) return x;
  return "mac"; // a host without `os` is an older Mac
}
std::string at(const std::string &address, int port) { return address + ":" + std::to_string(port); }
using js::cut, js::str, js::truthy;
bool either(const std::string &s, std::initializer_list<const char *> l) {
  return std::any_of(l.begin(), l.end(), [&](const char *x) { return s == x; });
}

std::string pairError(const std::string &code) {
  if (code == "pair_refused") return "{Name} refused pairing.";
  if (code == "pair_timeout") return "Pairing timed out.";
  if (code == "busy") return "{Name} is already pairing with another device.";
  if (code == "version_mismatch") return "{Name} runs a different TwinDesk version. Update both apps.";
  return "";
}
// windows: the addresses to dial, in order: the chosen route, the host's other networks best first, the saved one.
std::vector<std::string> routesOf(const Json &seen, const std::string &prefer, const std::string &saved) {
  std::vector<std::string> l{prefer}, out;
  if (seen["routes"].kind() == Json::Array) for (const Json &r : routes::order(seen["routes"].list(), prefer)) l.push_back(r["address"].s());
  else l.push_back(seen["address"].s());
  l.push_back(saved);
  for (const auto &a : l) if (!a.empty() && !isBle(a) && std::find(out.begin(), out.end(), a) == out.end()) out.push_back(a);
  return out;
}

} // namespace

// shared/pairlimit.js
namespace pairwords {
int limitOf(const std::string &phase) { return phase == "connecting" ? 8000 : phase == "starting" ? 15000 : phase == "waiting" ? 60000 : 0; }
std::string limitMessage(const std::string &phase, const std::string &name, const std::string &address) {
  if (phase == "connecting" && isBle(address)) return "Can’t reach " + name + " over Bluetooth. Is TwinDesk open there, and close by?";
  if (phase == "connecting") return "Can’t reach " + name + " at " + address + ". Is TwinDesk open there, on the same Wi-Fi? Guest networks keep devices apart.";
  if (phase == "starting") return name + " didn’t start pairing. Try again, and update TwinDesk there if it keeps happening.";
  return name + " didn’t answer.";
}
std::string versionMessage(const Json &m, const std::string &name) { // "… speaks protocol v7"
  const std::string &s = m["message"].s();
  const auto word = [](char c) { return isalnum(uint8_t(c)) || c == '_'; };
  for (size_t k = 0; k + 1 < s.size(); k++) {
    if (s[k] != 'v' || !isdigit(uint8_t(s[k + 1])) || (k && word(s[k - 1]))) continue;
    size_t e = k + 1;
    while (e < s.size() && isdigit(uint8_t(s[e]))) e++;
    if (e < s.size() && word(s[e])) continue;
    const double theirs = strtod(s.substr(k + 1, e - k - 1).c_str(), nullptr);
    return theirs < 1 ? name + " runs an older TwinDesk. Update it there." : theirs > 1 ? "This TwinDesk is older than the one on " + name + ". Update it here." : "";
  }
  return "";
}
std::string macError(const std::string &code) {
  if (code == "pair_refused") return "Pairing was refused.";
  if (code == "pair_timeout") return "Pairing timed out.";
  if (code == "busy") return "That computer is busy with another device.";
  if (code == "version_mismatch") return "That computer runs a different TwinDesk version. Update both.";
  return "";
}
} // namespace pairwords
using namespace pairwords;

Link::Link(Loop &loop, Quiet &quiet, Options o) : loop_(loop), quiet_(quiet), o_(std::move(o)), win_(o_.win), mac_(o_.mac), mesh_(o_.mesh) {
  pairing_ = o_.load();
  status_.state = pairing_ ? "connecting" : "not_paired";
}
Link::~Link() {
  *alive_ = false;
  if (unquiet_) quiet_.offChange(unquiet_);
  for (const int t : {reconnect_, helloTimer_, ping_, limit_, pendingTimer_, retryTimer_}) loop_.cancel(t);
  for (const auto &s : socks_) if (s->ws) s->ws->terminate();
}

int Link::after(int ms, std::function<void()> fn) {
  return loop_.after(ms, [alive = std::weak_ptr<bool>(alive_), fn = std::move(fn)] { if (const auto a = alive.lock(); a && *a) fn(); });
}

// ---- for the rest of the app ----

void Link::start() {
  if (pairing_) connectAs(SessionMode);
}

bool Link::send(const Json &m) {
  if (!authed_ || !ws_ || !ws_->open()) return false;
  const LinkSockPtr s = o_.route ? o_.route(ws_, alt_, m) : ws_;
  quiet_.sent(s->quiet, m);
  put(s, m);
  return true;
}

// Mouse and keyboard over Bluetooth just went on: a session on the network alone starts again through it, to have both.
bool Link::bleAgain() {
  if (destroyed_ || !authed_ || bleNow_ || alt_ || !pairing_ || !ble_ || !ble_->nigh(pairing_["macId"].s())) return false;
  if (mesh_ && (loop_.now() - bleAgainAt_ < kBleAgain || loop_.now() - bleFailAt_ < kBleAgain)) return false; // tried, or its pipe failed, a little while ago
  bleAgainAt_ = loop_.now();
  connectAs(SessionMode);
  return true;
}

Json Link::snapshot() const {
  const Json &p = pairing_;
  Json link{{"state", status_.state}, {"rtt", status_.rtt < 0 ? Json() : Json(status_.rtt)}, {"message", status_.message}, {"busy", authed_ ? "" : busyBy_}, {"macName", p["macName"].s()}, {"address", p["address"].s()}};
  if (!mac_) link.set("transport", !authed_ ? "" : bleNow_ ? "ble" : "ip");
  Json pair, paired;
  if (pair_) {
    pair = Json{{"phase", pair_->phase}, {"address", pair_->address}, {"port", pair_->port}, {"macName", pair_->macName}};
    if (!mac_) pair.set("id", pair_->id);
    if (win_) pair.set("route", pair_->route);
    pair.set("code", pair_->code), pair.set("error", pair_->error);
  }
  if (p) {
    paired = Json{{"macId", p["macId"]}, {"macName", p["macName"]}, {"address", p["address"]}, {"port", p["port"]}, {"os", osOf(p["os"])}};
    if (w1()) { // route: the chosen one; missed: it was tried and not reached; now: the address in use
      const std::string now = authed_ && !bleNow_ && ws_ ? ws_->address : "", &route = p["route"].s();
      paired.set("route", route), paired.set("routeMissed", !route.empty() && routeMissed_ == route && now != route ? route : ""), paired.set("now", now);
    }
  }
  return Json{{"link", link}, {"pairing", pair}, {"paired", paired}};
}

void Link::setRoute(const std::string &address) {
  if (!pairing_) return;
  if (!w1()) return;
  const std::string route = isIPv4(address) ? address : "";
  if (pairing_["route"].s() == route) return;
  Json p{std::initializer_list<std::pair<std::string, Json>>{}};
  for (const auto &x : pairing_.map()) if (x.first != "route") p.set(x.first, x.second);
  if (!route.empty()) p.set("route", route);
  pairing_ = p, o_.save(pairing_), routeMissed_.clear();
  changed();
  if (route.empty() || stopped_ || pairingActive()) return;
  if (authed_ && !bleNow_) resumeAt_ = networkRetryAt_ = 0, tryResume(); // moves now, without dropping the session
  else if (!authed_) poke();
}

void Link::startPairing(const Target &t) {
  stop(reconnect_);
  if (mac_) cancelPending();
  pair_ = std::make_shared<PairState>();
  pair_->phase = "connecting", pair_->address = t.address, pair_->port = t.port ? t.port : kPort, pair_->macName = t.macName.empty() ? t.address : t.macName, pair_->id = t.id, pair_->route = t.route;
  connectAs(PairMode);
  changed();
}
void Link::confirmCode() {
  if (!pair_ || pair_->phase != "code" || mode_ != PairMode) return;
  raw(Json{{"t", "pair.confirm"}});
  pair_->phase = "waiting";
  changed();
}
void Link::cancelPair() {
  if (!pair_) return;
  if (mode_ == PairMode && pair_->phase != "failed") raw(Json{{"t", "pair.cancel"}});
  pair_ = nullptr;
  if (mode_ == PairMode) closeSocket();
  resume();
}

void Link::disconnect() {
  if (!pairing_) return;
  stopped_ = std::make_shared<Stopped>(Stopped{"local", ""});
  stop(reconnect_);
  if (authed_) raw(Json{{"t", "bye"}}); // on purpose: the host doesn't wait for us
  closeSocket();
  setStatus("stopped", "");
}
void Link::connect(bool takeover) {
  if (!pairing_ || pairs()) return;
  stopped_ = nullptr;
  takeover_ = takeover;
  attempt_ = 0;
  if (w1()) networkRetryAt_ = 0;
  bad_.clear(), cool_.clear();
  connectAs(SessionMode);
}
void Link::forget() {
  stopped_ = nullptr;
  lan_.clear(), bad_.clear(), cool_.clear();
  stop(reconnect_);
  closeSocket();
  o_.clear();
  pairing_ = Json();
  setStatus("not_paired", "");
}

void Link::yieldSession() {
  if (!mesh_) {
    if (!authed_) return;
    closeSocket();
    return reconnectLater();
  }
  if (destroyed_) return;
  if (mac_) cancelPending();
  if (authed_) {
    closeSocket();
    return reconnectLater();
  }
  if (ws_) { // still dialling: the inbound link is the one
    closeSocket();
    reconnectLater();
  }
}
void Link::destroy() {
  if (destroyed_) return;
  destroyed_ = true;
  stop(reconnect_);
  closeSocket();
}
void Link::poke() {
  if (destroyed_ || !pairing_ || pairs() || ws_ || stopped_ || status_.state == "identity_changed") return;
  attempt_ = 0;
  stop(reconnect_);
  reconnect_ = after(300, [this] { if (!ws_ && !pairs()) connectAs(SessionMode); });
}

// ---- the connection ----

void Link::connectAs(Mode mode) {
  if (destroyed_) return;
  const bool session = mode == SessionMode;
  if (mac_) {
    const Candidate to = session ? dialTarget() : Candidate{pair_->address, "", pair_->port};
    stop(reconnect_);
    if (session && o_.blocked && o_.blocked()) return reconnectLater(); // wait our turn: before anything here ends
    closeSocket();
    mode_ = mode;
    nw_.clear(), nm_.clear();
    open(to.address, to.port, false);
    ws_->fromSeen = to.fromSeen;
    return;
  }
  closeSocket();
  stop(reconnect_);
  if (session && o_.blocked && o_.blocked()) return reconnectLater(); // hosting: try again later
  if (w1() && session && !pairingActive()) pair_ = nullptr;
  mode_ = mode, pairDials_ = 0;
  nw_.clear(), nm_.clear();
  std::string address = session ? pairing_["address"].s() : pair_->address;
  int port = session ? pairing_["port"].i() : pair_->port;
  const std::string hostId = session ? pairing_["macId"].s() : pair_->id;
  const std::string dialAt = session ? dialAt_ : "";
  dialSeen_ = Json();
  if (w1() && session) {
    dialSeen_ = seen();
    if (dialSeen_ && !isBle(dialSeen_["address"].s())) address = dialSeen_["address"].s(), port = dialSeen_["port"].i();
  }
  if (!dialAt.empty()) { // this attempt only (tailnet::pick, discovery)
    address = dialAt;
    if (!win_ && dialPort_) port = dialPort_;
  }
  const bool fromSeen = session && fromSeen_;
  routeQueue_.clear();
  if (w1()) routeMissed_.clear();
  if (win_ && session && dialAt.empty() && !isBle(address)) { // one that can't be reached moves on to the next at once
    if (mesh_) {
      dialSeen_ = seen();
      if (dialSeen_["port"].i()) port = dialSeen_["port"].i();
    }
    auto l = routesOf(dialSeen_, pairing_["route"].s(), pairing_["address"].s());
    l.erase(std::remove_if(l.begin(), l.end(), [&](const std::string &a) { return badAt_.count(at(a, port)) > 0; }), l.end());
    if (!l.empty()) address = l[0], routeQueue_.assign(l.begin() + 1, l.end());
  }
  dialAt_.clear(), dialPort_ = 0, fromSeen_ = false;
  const int seq = ++seq_;
  const bool nigh = ble_ && !hostId.empty() && ble_->nigh(hostId);
  const int64_t now = loop_.now();
  // Mouse and keyboard over Bluetooth: through it first even on the same network, so the session keeps it beside.
  const bool first = o_.route && (!mesh_ || now - bleFailAt_ > kBleAgain); // multi-device: its pipe failed: the network a while
  const bool viaBle = isBle(address) || (session && nigh && (!o_.resolve || !o_.resolve(hostId) || (w1() && now < networkRetryAt_) || first));
  if (!viaBle) {
    open(address, port, false);
    if (ws_) ws_->fromSeen = fromSeen;
    return;
  }
  if (!nigh) {
    lastError_ = "{Name} isn’t nearby";
    return session ? reconnectLater() : pairFailed("{Name} isn’t nearby any more.");
  }
  ws_ = std::make_shared<LinkSock>(); // opening the pipe
  ble_->open(hostId, [this, seq, alive = std::weak_ptr<bool>(alive_)](int port, const std::string &error) {
    if (const auto a = alive.lock(); !a || !*a || seq != seq_) return;
    if (port) return open("127.0.0.1", port, true);
    if (mesh_ && win_) bleFailAt_ = loop_.now();
    lastError_ = error;
    onClose();
  });
}

void Link::open(const std::string &address, int port, bool ble) {
  ws_ = socket(address, port, ble);
}

// A WSS to the host; messages go to whichever role it has then (session, fallback, moving).
LinkSockPtr Link::socket(const std::string &address, int port, bool ble) {
  auto s = std::make_shared<LinkSock>();
  s->address = address, s->port = port, s->ble = ble, s->lastRx = loop_.now();
  // Pairing dials once: each of our addresses it can go from (ownnet.h) gets its part of the time there is.
  const size_t ways = mode_ == PairMode && !ble ? net::ways().to(address).of : 1;
  s->ws = WebSocket::dial(loop_, address, port, kMax, ble ? kBle : ways > 1 ? kPairDials / int(ways) : 5000);
  socks_.insert(s);
  const std::weak_ptr<LinkSock> me = s;
  s->ws->onOpen = [this, me] {
    const auto s = me.lock();
    if (!s) return;
    s->fp = s->ws->fingerprint(), s->opened = true;
    if (s == ws_) onOpen(s->fp);
    else if (s == pending_ && mac_) upgradeOpened(s);
    else if (s == pending_) {
      if (s->fp != pairing_["fp"].s()) return net::ways().failed(s->address, s->ws->from, false), drop(s);
      s->ws->send(Json{{"t", "hello"}, {"v", 1}, {"id", o_.id}, {"name", o_.name}, {"os", os()}, {"resume", resumeKey_}}.text());
    }
  };
  s->ws->onMessage = [this, me](std::string &&text, bool binary) {
    const auto s = me.lock();
    if (!s || binary) return;
    s->lastRx = loop_.now();
    if (heard && authed_ && s == ws_) heard();
    if (s == ws_ || s == alt_) onMessage(text, s);
    else if (s == pending_) onPending(text);
  };
  s->ws->onClose = [this, me](int, const std::string &) {
    const auto s = me.lock();
    if (!s) return;
    if (!s->ws->error.empty()) {
      if (s == ws_) lastError_ = s->ws->error;
      if (w1() && !s->ble && ((s == ws_ && !authed_) || s == pending_)) networkRetryAt_ = loop_.now() + kNetworkRetry;
    }
    socks_.erase(s);
    socketClosed(s);
  };
  return s;
}

// windows: a session's network address that didn't open: the next of the host's routes, at once.
bool Link::nextRoute(const LinkSockPtr &s) {
  if (!win_ || mode_ != SessionMode || authed_ || s->opened || s->ble || routeQueue_.empty()) return false;
  const std::string address = routeQueue_.front();
  routeQueue_.erase(routeQueue_.begin());
  if (w1() && pairing_ && pairing_["route"].is(s->address)) routeMissed_ = s->address, changed(); // shown: the chosen route is out
  ws_ = nullptr;
  open(address, s->port, false);
  return true;
}

// A pairing tries each of our addresses before it says nobody is there.
bool Link::pairAgain(const LinkSockPtr &s) {
  if (mode_ != PairMode || s->opened || s->ble || !pair_ || pair_->phase != "connecting") return false;
  net::ways().failed(s->address, s->ws->from, false); // also when refused
  if (++pairDials_ >= net::ways().to(s->address).of) return false;
  ws_ = nullptr;
  open(s->address, s->port, false);
  return true;
}

void Link::socketClosed(const LinkSockPtr &s) {
  if (s == pending_ && mac_) return pendingFailed();
  if (s == pending_) {
    pending_ = nullptr;
    resumeAt_ = loop_.now() + kResumeRetry;
    return;
  }
  if (s == alt_) {
    alt_ = nullptr;
    return emit("transport");
  }
  if (s != ws_) return;
  if (!win_ && s->movedAt) { // the network a Bluetooth session moved onto went quiet: not again at once
    const bool lasted = loop_.now() - s->movedAt >= kResumeLasted;
    resumeBackoff_ = lasted ? 0 : std::min((resumeBackoff_ ? resumeBackoff_ : kResumeRetry) * 2, kResumeMax);
    resumeAt_ = loop_.now() + (resumeBackoff_ ? resumeBackoff_ : kResumeRetry);
  }
  if (authed_ && alt_ && alt_->open()) { // carry on through the other one
    ws_ = std::move(alt_), alt_ = nullptr;
    bleNow_ = ws_->ble;
    return emit("transport");
  }
  if (nextRoute(s) || pairAgain(s)) return;
  onClose();
}

// On Bluetooth and the host is on the network now: move the session there. windows: also back to the chosen route.
void Link::tryResume() {
  const int64_t now = loop_.now();
  if (!authed_ || pending_ || resumeKey_.empty() || now < resumeAt_ || (w1() ? now < networkRetryAt_ : !bleNow_)) return;
  const Json where = seen();
  std::string address = where["address"].s();
  if (!where || isBle(address)) return;
  if (w1() && !bleNow_) {
    const std::string &route = pairing_["route"].s();
    const auto &l = where["routes"].list();
    if (route.empty() || !ws_ || ws_->address == route || std::none_of(l.begin(), l.end(), [&](const Json &r) { return r["address"].is(route); })) return;
    address = route;
  }
  const auto s = pending_ = socket(address, where["port"].i(), false);
  after(10000, [this, me = std::weak_ptr<LinkSock>(s)] { if (const auto s = me.lock(); s && s == pending_) drop(s); });
}

void Link::onPending(const std::string &text) {
  if (mac_) return upgradeSaid(text);
  Json m;
  const auto s = pending_;
  if (!Json::parse(text, m)) return;
  if (!m["t"].is("welcome") || !m["resumed"]) {
    if (m["t"].is("error")) drop(s);
    return;
  }
  pending_ = nullptr;
  const bool routeBack = w1() && ws_ && !ws_->ble; // back on the chosen route: one network at a time, the other one goes
  if (alt_ || routeBack) { // moved before: the newest path replaces the current one (the server does the same)
    const auto old = std::move(ws_);
    ws_ = nullptr;
    drop(old);
  } else alt_ = ws_;
  if (routeBack) routeMissed_.clear();
  ws_ = s;
  bleNow_ = s->ble;
  if (!win_) s->movedAt = loop_.now();
  if (w1()) {
    networkRetryAt_ = 0;
    pairing_.set("address", s->address), pairing_.set("port", s->port);
    o_.save(pairing_);
    status_.rtt = -1;
  }
  emit("transport");
}

void Link::onOpen(const std::string &fp) {
  seenFp_ = fp;
  ws_->lastRx = loop_.now();
  bleNow_ = ws_->ble;
  lastError_.clear();
  if (mode_ == PairMode) {
    nw_ = randomHex(16);
    raw(Json{{"t", "pair.start"}, {"v", 1}, {"id", o_.id}, {"name", o_.name}, {"os", os()}, {"commit", commitOf(nw_)}});
    if (pair_) pair_->phase = "starting";
    return changed();
  }
  if (o_.blocked && o_.blocked()) { // another computer connected to us meanwhile
    closeSocket();
    return reconnectLater();
  }
  if (fp.empty() || fp != pairing_["fp"].s()) {
    const auto s = ws_;
    closeSocket();
    if (s->ws->from) {
      // From our own network only: with a VPN whose network has the same addresses, the host may be the one behind it. The way
      // Windows chooses says whether this address, or the host itself, is wrong.
      net::ways().failed(s->address, s->ws->from, false);
      lastError_ = "Another device answered at " + s->address;
      return reconnectLater();
    }
    if (s->ble || s->address != pairing_["address"].s() || s->port != pairing_["port"].i()) {
      // Not where the host was: whatever told us it was there (a beacon) was wrong. Not that one again.
      badAt_.insert(at(s->address, s->port));
      if (mac_) markBad(at(s->address, s->port)), markCooldown(at(s->address, s->port));
      lastError_ = "Another device answered at " + s->address;
      return reconnectLater();
    }
    return setStatus("identity_changed", mac_ ? pairing_["macName"].s() + " looks different now. Forget it and pair again." : "This Mac looks different now. Forget it and pair again.");
  }
  sayHello();
}

void Link::sayHello() {
  Json m{{"t", "hello"}, {"v", 1}, {"id", o_.id}, {"name", o_.name}, {"os", os()}, {"token", pairing_["token"]}};
  if (mesh_) m.set("mesh", 1);
  m.set("fx", 1);
  if (o_.hello) o_.hello(m, bleNow_);
  if (takeover_) m.set("takeover", true);
  raw(m);
  stop(helloTimer_);
  helloTimer_ = after(bleNow_ ? kBle : kHello, [this] {
    lastError_ = say("No answer", "No welcome from {name}");
    if (ws_) drop(ws_);
  });
}

void Link::onMessage(const std::string &text, const LinkSockPtr &s) {
  Json m;
  if (!Json::parse(text, m) || m["t"].kind() != Json::String) return;
  if (authed_ && Quiet::seen(s->quiet, m)) return;
  const std::string t = m["t"].s();
  if (t == "pair.nonce") return onNonce(m);
  if (t == "pair.ok") return onPairOk(m);
  if (t == "pair.cancel") return pairFailed(say("Pairing was cancelled on the other computer.", "Pairing was cancelled on {name}."));
  if (t == "welcome") return onWelcome(m);
  if (t == "error") return onError(m);
  if (t == "ping") {
    Json o{{"t", "pong"}};
    if (m.has("ts")) o.set("ts", m["ts"]);
    if (authed_ && s->open()) s->ws->send(o.text());
    return;
  }
  if (t == "pong") { // Linux: the session's socket only: the fallback's answer would show its own (slower) time
    if ((win_ || s == ws_) && m["ts"].kind() == Json::Number) status_.rtt = int(std::clamp(double(loop_.now()) - m["ts"].num(), 0.0, 1e9));
    return changed();
  }
  if (!authed_) return;
  if (either(t, {"rtc.offer", "rtc2.offer", "audio.offer", "mic.offer", "cam.offer"})) if (const Json ice = oneIce()) m.set("ice", ice);
  if (onAny) return onAny(m, s);
  if (handlers_.count(t)) emit(t, m);
  else if (unknown_.size() < 1000) unknown_.insert(t);
}

void Link::onNonce(const Json &m) {
  if (mode_ != PairMode || !pair_ || nw_.empty() || !nm_.empty()) return;
  const std::string &n = m["nonce"].s();
  if (n.size() < 32 || n.size() > 128 || n.size() % 2 || !isHex(n, n.size())) return pairFailed(say("The other computer sent a bad pairing message.", "{Name} sent a bad pairing message."));
  if (mac_ && truthy(m["os"]) && !m["os"].is("mac")) return pairFailed("That computer isn’t a Mac. Pair from TwinDesk on it instead.");
  nm_ = n;
  raw(Json{{"t", "pair.reveal"}, {"nonce", nw_}});
  pair_->code = sasCode(seenFp_, nw_, nm_);
  pair_->phase = "code";
  changed();
}

void Link::onPairOk(const Json &m) {
  if (mode_ != PairMode || !pair_ || pair_->phase != "waiting") return;
  if (m["token"].s().empty() || m["macId"].kind() != Json::String) return pairFailed(say("The other computer sent a bad pairing message.", "{Name} sent a bad pairing message."));
  pairing_ = Json{{"macId", m["macId"]}, {"macName", m["macName"].s().empty() ? pair_->macName : mac_ ? cut(m["macName"].s(), 64) : m["macName"].s()}, {"address", pair_->address}, {"port", pair_->port}, {"fp", seenFp_}, {"token", m["token"]}, {"os", osOf(m["os"])}};
  if (win_ && !pair_->route.empty()) pairing_.set("route", pair_->route);
  o_.save(pairing_);
  pair_ = nullptr;
  mode_ = SessionMode;
  setStatus("connecting", "");
  sayHello();
}

Json Link::oneIce() const { return authed_ && ws_ ? oneIceOf(one_, *ws_) : Json(); }
Json oneIceOf(const Json &one, const LinkSock &s) {
  if (one["u"].kind() != Json::String || one["p"].kind() != Json::String || s.ble || s.address.empty() || !s.port) return Json();
  const std::string &a = s.address;
  const Json server{{"urls", "turn:" + (a.find(':') != std::string::npos ? "[" + a + "]" : a) + ":" + std::to_string(s.port) + "?transport=tcp"}, {"username", cut(one["u"].s(), 64)}, {"credential", cut(one["p"].s(), 128)}};
  return Json{{"iceServers", Json::List{server}}, {"iceTransportPolicy", "relay"}};
}

void Link::onWelcome(const Json &m) {
  if (mode_ != SessionMode || authed_) return;
  stop(helloTimer_);
  authed_ = true;
  if (w1() && !bleNow_) networkRetryAt_ = 0;
  one_ = m["one"].kind() == Json::Object ? m["one"] : Json(); // everything through its one port; most: null
  attempt_ = 0;
  const auto tail = tailnet::clean(m["tail"]); // its Tailscale addresses (none: older, or not on it)
  if (Json(tail).text() != (pairing_.has("tail") && pairing_["tail"] ? pairing_["tail"].text() : "[]")) pairing_.set("tail", tail), o_.save(pairing_);
  resumeKey_ = m["resume"].s(); // older hosts: none, no moving
  resumeAt_ = !win_ && resumeBackoff_ ? loop_.now() + resumeBackoff_ : 0; // a move that didn't last waits, even after a reconnect
  const std::string os = osOf(m["os"] ? m["os"] : pairing_["os"]), name = m["macName"].s();
  const auto here = [&] { return pairing_["address"].is(ws_->address) && pairing_["port"].is(ws_->port); };
  const bool moved = w1() && !bleNow_ && !here();
  if ((!name.empty() && !pairing_["macName"].is(name)) || !pairing_["os"].is(os) || moved) {
    if (!name.empty()) pairing_.set("macName", mac_ ? cut(name, 64) : name);
    pairing_.set("os", os);
    if (moved) pairing_.set("address", ws_->address), pairing_.set("port", ws_->port);
    o_.save(pairing_);
  }
  status_.rtt = -1;
  ws_->lastTx = loop_.now();
  if (!unquiet_) unquiet_ = quiet_.onChange([this] { if (authed_) beat(); }); // a hold reaches the other end at once
  const auto every = std::make_shared<std::function<void()>>();
  *every = [this, next = std::weak_ptr<std::function<void()>>(every)] {
    const auto me = next.lock();
    ping_ = after(mesh_ ? 250 : kPing, [me] { (*me)(); });
    if (authed_) beat();
  };
  stop(ping_);
  ping_ = after(mesh_ ? 250 : kPing, [every] { (*every)(); });
  takeover_ = false;
  busyBy_.clear();
  badAt_.clear();
  if (mac_) {
    const std::string key = at(ws_->address, ws_->port);
    upgradeRetries_ = 0;
    bad_.erase(std::remove(bad_.begin(), bad_.end(), key), bad_.end());
    cool_.erase(std::remove_if(cool_.begin(), cool_.end(), [&](const auto &x) { return x.first == key; }), cool_.end());
    peerLan(m);
  }
  if (win_ && mesh_ && bleNow_ && !pairing_["ble"]) pairing_.set("ble", true), o_.save(pairing_); // reached that way: looked for that way
  const bool fromSeen = win_ ? dialSeen_ && !bleNow_ && dialSeen_["address"].is(ws_->address) && dialSeen_["port"].is(ws_->port) : ws_->fromSeen;
  if (fromSeen && !here()) pairing_.set("address", ws_->address), pairing_.set("port", ws_->port), o_.save(pairing_); // the host is here now: proven
  setStatus("connected", "");
  emit("welcome", m);
  if (mac_) upgradeIfBetter(); // a better network is known already
}

// Each socket on its own: a quiet fallback goes, the session lives on. Multi-device: a busy link pings every second
// (each end measures the round trip), an idle one only when quiet for 5 s.
void Link::beat() {
  const int64_t now = loop_.now();
  const bool busy = !mesh_ || !o_.busy || o_.busy();
  const LinkSockPtr both[] = {ws_, alt_};
  for (const auto &s : both) {
    if (!s || !s->ws) continue;
    int64_t rx = std::max(s->lastRx, s->ble && ble_ && ble_->lastDown ? ble_->lastDown() : 0); // a big message's bytes count too
    const auto ping = [&] { s->lastPing = s->lastTx = now, s->ws->send(Json{{"t", "ping"}, {"ts", now}}.text()); };
    const auto gone = [&] {
      if (s == ws_) lastError_ = say("Stopped answering", "{Name} stopped answering");
      drop(s);
    };
    if (!s->ble && s->open()) { // quiet links: not through Bluetooth
      const auto q = quiet_.tick(s->quiet, now, rx, [&](const Json &m) { put(s, m); }, mesh_ && o_.partner && o_.partner(), {s->address, s->lastTx, s->ws->buffered()});
      if (q.quiet) {
        if (q.dead) gone();
        else if (q.ping) ping(), upgradeIfBetter();
        continue;
      }
      rx = q.rx;
    }
    if (now - rx > (s->ble ? kBle : busy ? kTimeout : kIdleTimeout)) gone();
    else if (s->open() && (!mesh_ || (busy ? now - (mac_ ? s->lastTx : s->lastPing) >= kPing : now - s->lastTx >= kIdlePing))) ping(), upgradeIfBetter();
  }
  if (!mac_) tryResume();
}

void Link::onError(const Json &m) {
  const std::string code = m["code"].kind() == Json::String ? m["code"].s() : m.has("code") ? m["code"].text() : "undefined";
  if (mode_ == PairMode) {
    const std::string name = pair_ && !pair_->macName.empty() ? pair_->macName : mesh_ ? "The other computer" : "{Name}";
    std::string why = code == "version_mismatch" ? versionMessage(m, name) : "";
    if (why.empty()) why = mac_ ? macError(code) : pairError(code);
    return pairFailed(why.empty() ? "Pairing failed (" + code + ")." : why);
  }
  if (code == "bad_token") {
    const std::string name = pairing_ ? pairing_["macName"].s() : "the other computer";
    forget();
    return setStatus("not_paired", mac_ ? name + " forgot this Mac. Pair again." : "Your Mac forgot {me}. Pair again.");
  }
  const auto said = [&](const char *other) { return cut(truthy(m["message"]) ? str(m["message"]) : other, 120); };
  if (code == "version_mismatch" && !mac_) lastError_ = pairError(code);
  else if (code == "asleep" && !win_ && !mac_) stopped_ = std::make_shared<Stopped>(Stopped{code, "{Name} is asleep"}); // it invites us when it wakes
  else if (code == "replaced" || code == "released") stopped_ = std::make_shared<Stopped>(Stopped{code, said(code == "released" ? say("Disconnected", "{Name} disconnected") : "Another device took over")});
  else if (code == "busy") lastError_ = busyBy_ = said("In use by another device");
  else lastError_ = say("Closed (", "{Name} closed the link (") + code + ")";
  // The host closes the socket after an error; onClose reconnects.
}

void Link::pairFailed(const std::string &error) {
  if (!pair_) return;
  pair_->phase = "failed", pair_->error = error, pair_->code.clear();
  closeSocket();
  changed();
  resume();
}

void Link::onClose() {
  const bool was = authed_;
  if (mac_) {
    session_++;
    cancelPending();
    // One that failed waits, the stored one too (the host may have another now): the next attempt is elsewhere.
    if (!was && ws_ && mode_ == SessionMode && pairing_) markCooldown(at(ws_->address, ws_->port));
  }
  clearSocketTimers();
  ws_ = nullptr;
  dropOthers();
  authed_ = false;
  if (was) emit("closed");
  if (mode_ == PairMode) {
    if (pairingActive()) {
      const bool nobody = either(lastError_, {"ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH"});
      if (mac_) return pairFailed(pair_->phase != "connecting" ? "The connection closed." : "Couldn’t connect to " + pair_->address + (lastError_.empty() ? "" : " (" + lastError_ + ")") + ".");
      pairFailed(pair_->phase != "connecting" ? "The connection to {name} closed." : nobody ? "No TwinDesk at " + pair_->address + "." : "Could not connect to " + pair_->address + (lastError_.empty() ? "" : " (" + lastError_ + ")") + ".");
    }
    return;
  }
  if (stopped_) return setStatus("stopped", stopped_->message);
  if (pairing_ && status_.state != "identity_changed") reconnectLater();
}

// Back to the stored pairing (if any) after a pairing attempt ended.
void Link::resume() {
  if (!pairing_) return setStatus("not_paired", std::string(status_.message));
  attempt_ = 0;
  if (!ws_ || mode_ != SessionMode) reconnectLater();
}

// Where discovery sees the host, unless something else answered there since the last session: anyone on the network
// can send a beacon with its id (and its fingerprint, which beacons show).
Json Link::seen() const {
  const Json s = o_.resolve ? o_.resolve(pairing_["macId"].s()) : Json();
  return s && !badAt_.count(at(s["address"].s(), s["port"].i())) ? s : Json();
}

void Link::reconnectLater() {
  if (destroyed_) return;
  stop(reconnect_);
  if (stopped_) return setStatus("stopped", stopped_->message);
  // In use by another device: now and then (and at once when the host says it's free: poke).
  const int delay = !busyBy_.empty() ? 10000 : std::min(attempt_, 2) * 1000 + 1000;
  attempt_++;
  setStatus("reconnecting", lastError_);
  stop(reconnect_);
  reconnect_ = after(delay, [this] {
    reconnect_ = 0;
    if (!pairing_ || pairs()) return;
    if (mac_) return connectAs(SessionMode);
    const Json s = seen();
    const std::string &here = pairing_["address"].s();
    const bool moved = !win_ && s && (!s["address"].is(here) || !s["port"].is(pairing_["port"].i()));
    const std::string to = tailnet::pick(here, bool(s), pairing_["tail"], attempt_, o_.tailnet);
    dialAt_ = moved ? s["address"].s() : to != here ? to : "";
    dialPort_ = moved ? s["port"].i() : 0;
    fromSeen_ = moved;
    connectAs(SessionMode);
  });
}

void Link::drop(const LinkSockPtr &s) {
  if (s->ws) s->ws->terminate();
}
void Link::dropOthers() {
  const auto a = std::move(alt_), p = std::move(pending_);
  alt_ = pending_ = nullptr;
  if (a) drop(a);
  if (p) drop(p);
}
void Link::closeSocket() {
  const auto s = std::move(ws_);
  if (mac_) session_++, cancelPending();
  clearSocketTimers();
  seq_++;
  ws_ = nullptr;
  dropOthers();
  const bool was = authed_;
  authed_ = false;
  if (was) emit("closed");
  if (!s || !s->ws) return;
  if (s->open()) s->ws->close();
  else drop(s);
}
void Link::clearSocketTimers() { stop(ping_), stop(helloTimer_), stop(pendingTimer_), stop(retryTimer_); }

void Link::put(const LinkSockPtr &s, const Json &m) {
  if (!s->open()) return;
  s->ws->send(m.text());
  s->lastTx = loop_.now();
}
void Link::raw(const Json &m) {
  if (ws_) put(ws_, m);
}
void Link::emit(const std::string &type, const Json &m) {
  const auto x = handlers_.find(type);
  if (x == handlers_.end()) return;
  const auto l = x->second; // one may add another while it's told
  const std::weak_ptr<bool> alive = alive_;
  for (const auto &fn : l) if (!alive.expired()) fn(m);
}
void Link::setStatus(const std::string &state, const std::string &message) {
  status_.state = state, status_.message = message;
  if (state != "connected") status_.rtt = -1;
  changed();
}
void Link::changed() {
  limits();
  const auto l = stateFns_;
  const std::weak_ptr<bool> alive = alive_;
  for (const auto &fn : l) if (!alive.expired()) fn();
}

// shared/pairlimit.js: each phase that waits on the other computer has a time limit.
void Link::limits() {
  const std::string phase = pair_ && limitOf(pair_->phase) ? pair_->phase : "";
  if (pair_ == limitFor_ && phase == limitPhase_) return;
  stop(limit_);
  limitFor_ = pair_, limitPhase_ = phase;
  if (phase.empty()) return;
  limit_ = after(limitOf(phase) * (isBle(pair_->address) ? 3 : 1), [this, ps = pair_, phase, name = pair_->macName, address = pair_->address] {
    if (limitFor_ == ps && ps->phase == phase) pairFailed(limitMessage(phase, name, address));
  });
}

} // namespace td
