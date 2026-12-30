// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The Mac's link between networks (mac/mesh/link.js): the best of the host's addresses is dialled, and a session on a
// slower network moves to a better one (Wi-Fi to a Thunderbolt cable) without ending: `hello {resume}` on a new socket.
// Until that one is proven, what's there stays untouched.
#include "crypto.h"
#include "link.h"
#include "routes.h"
#include "lantype.h"

namespace td {
namespace {

constexpr size_t kMostLan = 8, kMostBad = 64, kMax = 16 * 1024 * 1024;
constexpr int kRetries = 6, kPort = 47800;

std::string at(const std::string &address, int port) { return address + ":" + std::to_string(port); }
bool good(const Json &p) { return p.kind() == Json::Number && p.num() == double(p.i()) && p.i() > 0 && p.i() < 65536; }
// An address the host says is its own: one of ours' networks, not ours itself.
bool eligible(const std::string &a, const std::vector<Iface> &l) {
  if (!isIPv4(a)) return false;
  const uint32_t first = Ifaces::number(a) >> 24;
  return first && first != 127 && first < 224 && std::none_of(l.begin(), l.end(), [&](const Iface &i) { return i.address == a; }) && !lantype::ifaceFor(a, l).empty();
}

} // namespace

void Link::markBad(const std::string &key) {
  if (std::find(bad_.begin(), bad_.end(), key) != bad_.end()) return;
  if (bad_.size() >= kMostBad) bad_.erase(bad_.begin());
  bad_.push_back(key);
}
void Link::markCooldown(const std::string &key) {
  const int64_t until = loop_.now() + o_.upgradeCooldown;
  for (auto &x : cool_) if (x.first == key) return void(x.second = until);
  if (cool_.size() >= kMostBad) cool_.erase(cool_.begin());
  cool_.emplace_back(key, until);
}
bool Link::cooledDown(const std::string &key) {
  const auto x = std::find_if(cool_.begin(), cool_.end(), [&](const auto &y) { return y.first == key; });
  if (x == cool_.end()) return false;
  if (loop_.now() < x->second) return true;
  cool_.erase(x);
  return false;
}

void Link::peerLan(const Json &m) {
  lan_.clear();
  const auto ours = o_.ifaces();
  for (const Json &a : m["lan"].list()) {
    if (lan_.size() >= kMostLan) break;
    if (a.kind() == Json::String && eligible(a.s(), ours) && std::find(lan_.begin(), lan_.end(), a.s()) == lan_.end()) lan_.push_back(a.s());
  }
  lanPort_ = good(m["lanPort"]) ? m["lanPort"].i() : pairing_["port"].i();
}

std::vector<Link::Candidate> Link::candidates(const std::vector<Iface> &l) const {
  std::vector<Candidate> o;
  if (!pairing_) return o;
  const auto add = [&](const std::string &address, const Json &p, bool fromSeen, bool live) {
    if (address.empty()) return;
    const Json &q = good(p) ? p : pairing_["port"];
    if (!good(q)) return;
    const std::string key = at(address, q.i());
    if (std::any_of(o.begin(), o.end(), [&](const Candidate &c) { return c.key == key; })) return;
    o.push_back({address, key, q.i(), rank(address, l), fromSeen, live});
  };
  const Json s = o_.resolve ? o_.resolve(pairing_["macId"].s()) : Json();
  add(s["address"].s(), s["port"], true, true);
  for (const Json &a : s["addrs"].list()) add(a["address"].s(), a["port"], true, true);
  for (const auto &a : lan_) add(a, lanPort_, true, false); // what it said last time, perhaps on another network
  add(pairing_["address"].s(), pairing_["port"], false, false);
  return o;
}

// The best network that hasn't failed lately; Tailscale now and then while discovery doesn't see it; else where it was.
Link::Candidate Link::dialTarget() {
  const std::string &here = pairing_["address"].s();
  const int port = pairing_["port"].i();
  const std::string stored = at(here, port);
  Candidate best;
  bool live = false;
  for (const Candidate &c : candidates(o_.ifaces())) {
    if (passed(c.key)) continue;
    live |= c.live;
    if (best.key.empty() || c.rank > best.rank || (c.rank == best.rank && c.key == stored)) best = c;
  }
  if (!live) {
    const std::string to = tailnet::pick(here, false, pairing_["tail"], attempt_, o_.tailnet);
    if (to != here && !passed(at(to, port))) return {to, at(to, port), port};
  }
  if (best.key.empty()) return {here, stored, port};
  best.fromSeen = best.fromSeen && best.key != stored;
  return best;
}

bool Link::upgradeIfBetter() {
  if (!mac_ || destroyed_ || !authed_ || mode_ != SessionMode || !ws_ || !pairing_) return false;
  if (pending_ || pair_ || resumeKey_.empty() || (o_.partner && o_.partner()) || (o_.blocked && o_.blocked())) return false;
  const auto l = o_.ifaces();
  const std::string now = at(ws_->address, ws_->port);
  const int current = rank(ws_->address, l);
  Candidate best;
  for (const Candidate &c : candidates(l)) if (c.key != now && c.rank > current && !passed(c.key) && (best.key.empty() || c.rank > best.rank)) best = c;
  if (best.key.empty()) return false;
  stop(retryTimer_), stop(pendingTimer_);
  upgrade_ = best, pendingSession_ = session_;
  pending_ = socket(best.address, best.port, false);
  pendingTimer_ = after(o_.upgradeTimeout, [this] { pendingTimer_ = 0, pendingFailed(); });
  return true;
}

void Link::cancelPending() {
  stop(pendingTimer_);
  const auto s = std::move(pending_);
  pending_ = nullptr;
  if (s) drop(s);
}
void Link::pendingFailed() {
  if (!pending_) return;
  markCooldown(upgrade_.key);
  cancelPending();
  if (pendingSession_ == session_) upgradeRetry();
}
void Link::upgradeRetry() {
  if (destroyed_ || !authed_ || upgradeRetries_ >= kRetries) return;
  stop(retryTimer_);
  upgradeRetries_++;
  retryTimer_ = after(o_.upgradeCooldown + 250, [this, session = session_] {
    retryTimer_ = 0;
    if (session == session_) upgradeIfBetter();
  });
}

void Link::upgradeOpened(const LinkSockPtr &s) {
  if (destroyed_ || !authed_ || pendingSession_ != session_ || (o_.blocked && o_.blocked())) return cancelPending();
  if (s->fp.empty() || s->fp != pairing_["fp"].s()) {
    markBad(upgrade_.key), markCooldown(upgrade_.key);
    return cancelPending();
  }
  s->ws->send(Json{{"t", "hello"}, {"v", 1}, {"id", o_.id}, {"name", o_.name}, {"os", "mac"}, {"resume", resumeKey_}}.text());
}

void Link::upgradeSaid(const std::string &text) {
  Json m;
  if (!Json::parse(text, m)) return;
  if (m["t"].is("error")) return pendingFailed();
  if (!m["t"].is("welcome") || !m["resumed"]) return;
  const auto l = o_.ifaces();
  const auto c = candidates(l);
  if (destroyed_ || !authed_ || pendingSession_ != session_ || (o_.blocked && o_.blocked()) || (o_.partner && o_.partner())
      || std::none_of(c.begin(), c.end(), [&](const Candidate &x) { return x.key == upgrade_.key; }) // it isn't there any more
      || rank(upgrade_.address, l) <= rank(ws_->address, l)) return cancelPending();
  stop(pendingTimer_), stop(retryTimer_);
  upgradeRetries_ = 0;
  bad_.erase(std::remove(bad_.begin(), bad_.end(), upgrade_.key), bad_.end());
  cool_.erase(std::remove_if(cool_.begin(), cool_.end(), [&](const auto &x) { return x.first == upgrade_.key; }), cool_.end());
  const auto old = std::move(ws_);
  ws_ = std::move(pending_), pending_ = nullptr;
  ws_->lastRx = ws_->lastTx = loop_.now();
  if (old->open()) old->ws->close();
  else drop(old);
  if (!pairing_["address"].is(upgrade_.address) || !pairing_["port"].is(upgrade_.port)) {
    pairing_.set("address", upgrade_.address), pairing_.set("port", upgrade_.port);
    o_.save(pairing_);
  }
  fprintf(stderr, "[link] upgraded %s to %s (resumed)\n", pairing_["macName"].s().c_str(), upgrade_.key.c_str());
  changed();
  emit("transport");
}

} // namespace td
