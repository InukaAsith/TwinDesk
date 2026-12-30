// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "netlink.h"
#include "crypto.h"
#include "js.h"
#include <algorithm>
#include <cstdio>

namespace td {

namespace {
constexpr int kAskMs = 60000, kHotspotMs = 180000, kOpenMs = 300000; // the network up, joined, the session on it; a person at the phone
constexpr int kLingerMs = 15000, kFilesIdleMs = 20000;
constexpr int kRecentMs = 10 * 60000, kPauseMs = 90000;

bool starts(const std::string &s, const char *with) { return s.rfind(with, 0) == 0; }
bool waits(const Json &t) { return t.is("file.offer") || t.is("drag.start"); }
} // namespace

NetLink::NetLink(Loop &loop, Clock &clock, Options o) : loop_(loop), clock_(clock), o_(std::move(o)) {}
NetLink::~NetLink() {
  for (const int t : {ask_, linger_, back_, ticker_}) clock_.cancel(t);
}
void NetLink::change() {
  const auto l = onChange;
  for (const auto &fn : l) fn();
}

bool NetLink::groupAddress(const std::string &a) {
  // Wi-Fi Direct (Android), Linux's and Windows' access points, a phone's hotspot
  for (const char *net : {"192.168.49.", "10.42.", "192.168.137.", "192.168.43.", "172.20.10."}) if (starts(a, net)) return true;
  return false;
}
// This computer's own network: an address outside the links' ranges and virtual adapters.
bool NetLink::ownLan(const std::vector<Iface> &l) {
  for (const Iface &i : l) {
    std::string name = i.name;
    for (char &c : name) if (c >= 'A' && c <= 'Z') c = char(c + 32);
    bool skip = i.internal || groupAddress(i.address) || starts(i.address, "169.254.");
    for (const char *v : {"docker", "br-", "veth", "virbr", "tun", "tap", "wg", "tailscale", "zt", "vmnet", "vboxnet", "lo", "ap", "p2p", "local area connection*"}) skip = skip || starts(name, v);
    int a = 0, b = 0;
    if (!skip && sscanf(i.address.c_str(), "%d.%d.", &a, &b) == 2 && a == 100 && b >= 64 && b <= 127) skip = true; // Tailscale
    if (!skip) return true;
  }
  return false;
}
bool NetLink::onBle() const {
  const Session *c = o_.current();
  return c && c->ble;
}
bool NetLink::onGroup() const {
  const Session *c = o_.current();
  return c && !c->ble && groupAddress(c->address);
}
Json NetLink::view() const {
  Json why = Json::List{}, peer = Json::List{};
  for (const Need &n : needs_) why.push(n.why);
  for (const auto &n : peerNeeds_) peer.push(n);
  return Json{{"onGroup", onGroup()}, {"state", state_}, {"linked", linked()}, {"kind", kind_}, {"error", error_}, {"ssid", ssid_}, {"why", why}, {"peerWhy", peer}};
}
NetLink::Need *NetLink::find(const std::string &why) {
  for (Need &n : needs_) if (n.why == why) return &n;
  return nullptr;
}

// ---- the session ----

void NetLink::started() {
  peer_ = nullptr;
  noHost_ = false;
  lanBack_ = 0;
  noteLan();
  caps();
}
void NetLink::transport() {
  noteLan();
  fallback();
}
void NetLink::caps() {
  if (!onBle()) return;
  Json m{{"t", "net.caps"}, {"host", canHost()}, {"join", canJoin()}, {"hotspot", false}};
  if (o_.band5 && !o_.band5()) m.set("band5", false);
  o_.send(m);
}
void NetLink::ended() {
  stop(linger_), stop(back_);
  noHost_ = false;
  needs_.clear(), peerNeeds_.clear();
  peer_ = nullptr;
  held_.clear(), heldId_++, later_ = nullptr;
  settle(false);
  down();
  error_.clear();
  set("idle");
}

// ---- Network fallback ----

void NetLink::lanBack() {
  if (!find("fallback")) return;
  log("the network is back: the fallback link goes");
  lanBack_ = clock_.now();
  stop(back_);
  back_ = clock_.after(kPauseMs + 1000, [this] { back_ = 0, fallback(); }); // still on Bluetooth by then: again
  release("fallback");
}
void NetLink::noteLan() {
  const Session *c = o_.current();
  if (c && !c->deviceId.empty() && !c->ble && !onGroup()) lanSeen_[c->deviceId] = clock_.now();
}
// On Bluetooth now, after a network a moment ago: a link for the session, kept until net.lan.
void NetLink::fallback() {
  if (!o_.fallback || !o_.fallback() || !onBle() || find("fallback")) return;
  const Session *c = o_.current();
  if (c->deviceId.empty() || c->os == "ios" || !peer_) return;
  if (lanBack_ && clock_.now() - lanBack_ < kPauseMs) return; // moving back onto the network
  const auto seen = lanSeen_.find(c->deviceId);
  if (seen == lanSeen_.end() || clock_.now() - seen->second > kRecentMs) return;
  log("the network dropped: a Wi-Fi link for the session (Network fallback)");
  lanGone_ = false;
  need("fallback");
}

// ---- what they say ----

void NetLink::onMessage(const Json &m) {
  const std::string &t = m["t"].s();
  if (t == "file.chunk") return touch("files");
  if (!starts(t, "net.")) return;
  const auto text = [](const Json &v, const char *other) { return js::truthy(v) ? js::str(v) : std::string(other); };
  if (t == "net.caps") {
    peer_ = std::make_unique<Caps>(Caps{js::truthy(m["host"]), js::truthy(m["join"])});
    fallback();
  } else if (t == "net.lan") lanBack();
  else if (t == "net.need") {
    if (o_.cable && o_.cable()) return; // the session moves onto the cable instead
    const std::string why = js::cut(text(m["why"], "files"), 20);
    if (std::find(peerNeeds_.begin(), peerNeeds_.end(), why) == peerNeeds_.end()) peerNeeds_.push_back(why);
    stop(linger_);
    if (js::truthy(m["keep"]) && linked()) return; // on the link already: only keep it up
    if (state_ == "hosting" || state_ == "joined") return joinMsg();
    if (plan() != Plan::me) return o_.send(Json{{"t", "net.join"}, {"error", "can’t host"}});
    startHost();
  } else if (t == "net.join") {
    const bool error = js::truthy(m["error"]);
    if (error && js::truthy(m["retry"]) && plan() == Plan::me) return startHost(); // it couldn't host after all
    if (error || m["ssid"].kind() != Json::String || m["pass"].kind() != Json::String) return fail("The other side can’t host Wi-Fi" + (error ? " (" + js::str(m["error"]) + ")" : ""));
    join(js::cut(m["ssid"].s(), 32), js::cut(m["pass"].s(), 63), false, {});
  } else if (t == "net.joined") {
    if (js::truthy(m["ok"]) || state_ != "hosting") return;
    if (js::truthy(m["retry"])) return swapped(); // it hosts now: its network comes in net.join
    cantHost(js::cut(text(m["error"], "The other side couldn’t join"), 200), nullptr);
  } else if (t == "net.release") {
    if (js::truthy(m["all"])) { // Back to Bluetooth on the other side
      dropAll();
      const auto l = onDropped;
      for (const auto &fn : l) fn();
      return;
    }
    peerNeeds_.erase(std::remove(peerNeeds_.begin(), peerNeeds_.end(), text(m["why"], "")), peerNeeds_.end());
    maybeDown();
  }
}

// ---- needing it ----

void NetLink::need(const std::string &why, int idleMs, Answer done) {
  const auto tell = [&](bool ok) { if (done) loop_.post([done, ok] { done(ok); }); };
  if (!o_.current()) return tell(false);
  if (o_.cable && o_.cable()) return tell(!onBle());
  const auto want = [&] {
    if (Need *n = find(why)) n->idleMs = idleMs, n->last = clock_.now();
    else needs_.push_back({why, idleMs, clock_.now()});
    arm();
    stop(linger_);
  };
  if (!onBle()) {
    // On a link made for something else: kept up for this too, on both sides, or it would come down under a transfer.
    if (linked()) {
      if (!find(why)) o_.send(Json{{"t", "net.need"}, {"why", why}, {"keep", true}});
      want();
      change();
    }
    return tell(true);
  }
  want();
  waiters_.push_back(std::move(done)); // first: ensure can fail at once
  if (state_ == "idle" || state_ == "failed") ensure(why);
  change();
}
void NetLink::release(const std::string &reason) {
  const std::string why = reason; // it may be the list's own
  const Need *n = find(why);
  if (!n) return;
  needs_.erase(needs_.begin() + (n - needs_.data()));
  o_.send(Json{{"t", "net.release"}, {"why", why}});
  maybeDown();
  change();
}
void NetLink::cancel() {
  for (const Need &n : std::vector<Need>(needs_)) o_.send(Json{{"t", "net.release"}, {"why", n.why}});
  needs_.clear();
  stop(linger_);
  down();
  error_.clear();
  set("idle");
  flush();
  settle(false);
}
void NetLink::drop() {
  if (o_.current()) o_.send(Json{{"t", "net.release"}, {"why", ""}, {"all", true}});
  dropAll();
}
void NetLink::dropAll() {
  needs_.clear(), peerNeeds_.clear();
  cancel();
}
void NetLink::touch(const std::string &why) {
  if (Need *n = find(why)) n->last = clock_.now();
}

bool NetLink::holdOut(const Json &m, Send later) {
  const Json &t = m["t"];
  if (t.is("file.chunk")) touch("files");
  if (!waits(t) && !(!held_.empty() && starts(t.s(), "file."))) return false;
  if (!onBle() && linked() && waits(t)) need("files", kFilesIdleMs); // on a link made here: keep it up for these
  if (!onBle() || !possible()) return false;
  held_.push_back(m);
  later_ = std::move(later);
  if (held_.size() == 1) need("files", kFilesIdleMs, [this, id = heldId_, alive = std::weak_ptr<bool>(alive_)](bool) { if (alive.lock() && heldId_ == id) flush(); });
  return true;
}
void NetLink::joinHotspot(const std::string &ssid, const std::string &pass, Answer done) {
  if (state_ != "hotspot" && state_ != "failed") return loop_.post([done] { done(false); });
  kind_ = "hotspot";
  join(ssid, pass, true, std::move(done));
}

// ---- who hosts ----

NetLink::Plan NetLink::plan() const {
  const Session *c = o_.current();
  if (c && c->os == "ios") return Plan::open; // it comes onto the network itself
  if (!c || !peer_) return Plan::none;
  const bool me = canHost() && peer_->join, them = peer_->host && canJoin();
  if (me != them) return me ? Plan::me : Plan::peer;
  if (!me) return Plan::none;
  if ((o_.os == "win") != (c->os == "win")) return o_.os == "win" ? Plan::me : Plan::peer;
  return c->guest ? Plan::me : Plan::peer; // they connected to us: we host the session
}
void NetLink::ensure(const std::string &why) {
  const Session *c = o_.current();
  if (c && c->os == "ios") {
    kind_ = "open", error_.clear();
    set("asking");
    deadline(kOpenMs);
    return o_.send(Json{{"t", "net.need"}, {"why", why}});
  }
  if (o_.hotspot && o_.hotspot(why, c ? c->os : "")) {
    kind_ = "hotspot", error_.clear();
    o_.send(Json{{"t", "net.hotspot"}, {"on", true}});
    set("hotspot");
    return deadline(kHotspotMs);
  }
  const Plan p = plan();
  if (p == Plan::none) return fail(peer_ ? "Neither side can host Wi-Fi" : "The other side can’t move to Wi-Fi");
  kind_ = "direct", error_.clear();
  if (p == Plan::me) return startHost();
  set("asking");
  deadline(kAskMs);
  o_.send(Json{{"t", "net.need"}, {"why", why}});
}
void NetLink::deadline(int ms) {
  stop(ask_);
  ask_ = clock_.after(ms, [this] { if (ask_ = 0, onBle() && state_ != "idle" && state_ != "failed") fail("Wi-Fi didn’t come up in time"); });
}

void NetLink::startHost() {
  if (state_ == "hosting") return;
  const int mine = ++generation_;
  hostReady_ = false;
  kind_ = "direct";
  ssid_ = "DIRECT-TD-" + randomHex(3);
  pass_ = randomHex(12);
  set("hosting");
  deadline(kAskMs);
  o_.host.start(ssid_, pass_, [this, mine, alive = std::weak_ptr<bool>(alive_)](const std::string &error) {
    if (!alive.lock() || mine != generation_) return;
    if (!error.empty()) return cantHost("Couldn’t host Wi-Fi: " + error, &error);
    hostReady_ = true;
    joinMsg();
  });
}
// It didn't work here (detail: it didn't start, for the other side to hear): the other side hosts when it can.
void NetLink::cantHost(const std::string &error, const std::string *detail) {
  noHost_ = true;
  caps();
  std::vector<Need> mine = needs_;
  if (plan() != Plan::peer || (mine.empty() && !detail)) {
    if (detail) o_.send(Json{{"t", "net.join"}, {"error", *detail}});
    return fail(error);
  }
  log(error + ": the other side hosts");
  down();
  if (mine.empty()) { // only the other side needs it: it hosts once it hears (an older version gives up instead)
    o_.send(Json{{"t", "net.join"}, {"error", *detail}, {"retry", true}});
    return set("idle");
  }
  error_.clear();
  set("asking");
  deadline(kAskMs);
  for (const Need &n : mine) o_.send(Json{{"t", "net.need"}, {"why", n.why}});
}
void NetLink::swapped() {
  log("the other side couldn’t join: it hosts");
  noHost_ = true;
  caps();
  down();
  set("asking");
  deadline(kAskMs);
}
void NetLink::joinMsg() {
  if (hostReady_ && state_ == "hosting") o_.send(Json{{"t", "net.join"}, {"ssid", ssid_}, {"pass", pass_}});
}

void NetLink::join(const std::string &ssid, const std::string &pass, bool hotspot, Answer done) {
  if (!done) done = [](bool) {};
  if (ssid_ == ssid && (state_ == "joining" || state_ == "joined")) return loop_.post([done, ok = state_ == "joined"] { done(ok); });
  if (linked()) down();
  else generation_++, stop(ask_), stop(linger_);
  const int mine = generation_;
  ssid_ = ssid;
  set("joining");
  deadline(kAskMs);
  const auto after = [this, ssid, hotspot, mine, done, alive = std::weak_ptr<bool>(alive_)](const std::string &error) {
    if (!alive.lock()) return;
    if (mine != generation_) return done(false);
    if (error.empty()) {
      if (!hotspot) o_.send(Json{{"t", "net.joined"}, {"ok", true}});
      set("joined");
      return done(true);
    }
    // Its network doesn't work here: ours, when we can (it can't host again: noHost there).
    const bool swap = !hotspot && canHost() && peer_ && peer_->join;
    Json m{{"t", "net.joined"}, {"ok", false}, {"error", error}};
    if (swap) m.set("retry", true);
    if (!hotspot) o_.send(m);
    if (swap) {
      log("couldn’t join " + ssid + " (" + error + "): hosting here");
      if (o_.join.stop) o_.join.stop();
      startHost();
    } else fail("Couldn’t join " + ssid + ": " + error);
    loop_.post([done] { done(false); });
  };
  if (o_.join.start) o_.join.start(ssid, pass, after);
  else loop_.post([after] { after("this computer can’t"); });
}

// ---- ends ----

void NetLink::fail(const std::string &error) {
  log(error);
  error_ = error;
  needs_.clear();
  down();
  set("failed");
  flush();
  settle(false);
}
void NetLink::maybeDown() {
  if (!needs_.empty() || !peerNeeds_.empty() || state_ == "idle" || state_ == "failed") return;
  stop(linger_);
  linger_ = clock_.after(kLingerMs, [this] {
    linger_ = 0;
    if (!needs_.empty() || !peerNeeds_.empty()) return;
    down();
    set("idle");
  });
}
void NetLink::down() {
  generation_++;
  hostReady_ = false;
  stop(ask_), stop(linger_);
  const std::string was = state_;
  if ((was == "joining" || was == "joined") && o_.join.stop) o_.join.stop();
  if (was == "hosting" && o_.host.stop) o_.host.stop();
  if (was == "hotspot" && o_.current()) o_.send(Json{{"t", "net.hotspot"}, {"on", false}});
  ssid_.clear(), pass_.clear();
}
void NetLink::flush() {
  const Json::List held = std::move(held_);
  const Send later = std::move(later_);
  held_.clear(), later_ = nullptr, heldId_++;
  if (later) for (const Json &m : held) later(m);
}
void NetLink::settle(bool ok) {
  const auto l = std::move(waiters_);
  waiters_.clear();
  for (const auto &fn : l) if (fn) loop_.post([fn, ok] { fn(ok); });
}
void NetLink::set(const char *state) {
  if (state_ == state) return;
  state_ = state;
  change();
}

// Every second, only while something waits for Wi-Fi or needs it.
void NetLink::arm() {
  if (!ticker_) ticker_ = clock_.after(1000, [this] { ticker_ = 0, tick(); });
}
void NetLink::tick() {
  if (waiters_.empty() && needs_.empty()) return;
  arm();
  if (!waiters_.empty() && !onBle() && o_.current()) stop(ask_), settle(true);
  const int64_t now = clock_.now();
  for (const Need &n : std::vector<Need>(needs_)) if (n.idleMs && now - n.last > n.idleMs) release(n.why);
  // Hosting the fallback link here: is this computer's own network back? Only once it was seen gone (one on Ethernet all
  // along never was: the phone's Wi-Fi dropped, not ours).
  if (state_ != "hosting" || !find("fallback") || now - lanChecked_ <= 5000 || !o_.ifaces) return;
  lanChecked_ = now;
  if (!ownLan(o_.ifaces())) lanGone_ = true;
  else if (lanGone_) lanGone_ = false, lanBack();
}

} // namespace td
