// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "discovery.h"
#include "js.h"
#include "routes.h"
#include "netif.h"

namespace td {
namespace {

constexpr size_t kMostAddresses = 16;
constexpr int kBeacon = 2000, kProbe = 10000, kProbeReply = 1500, kAgain = 500, kStale = 10000, kRetry = 5000;
const char *const kAll = "255.255.255.255";

std::string code(int e) { // as Node names them
  switch (e) {
  case EACCES: return "EACCES";
  case EADDRINUSE: return "EADDRINUSE";
  case EADDRNOTAVAIL: return "EADDRNOTAVAIL";
  case ECONNREFUSED: return "ECONNREFUSED";
  case EHOSTDOWN: return "EHOSTDOWN";
  case EHOSTUNREACH: return "EHOSTUNREACH";
  case EINVAL: return "EINVAL";
  case EMFILE: return "EMFILE";
  case EMSGSIZE: return "EMSGSIZE";
  case ENETDOWN: return "ENETDOWN";
  case ENETUNREACH: return "ENETUNREACH";
  case ENOBUFS: return "ENOBUFS";
  case EPERM: return "EPERM";
  }
  return "error " + std::to_string(e);
}
bool noRoute(int e) { return e == ENETUNREACH || e == EHOSTUNREACH || e == ENETDOWN; }
sockaddr_in to(const std::string &ip, int port) {
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(uint16_t(port)), a.sin_addr.s_addr = htonl(Ifaces::number(ip));
  return a;
}
bool sameNet(const Iface &i, const std::string &a) { return ((Ifaces::number(i.address) ^ Ifaces::number(a)) & Ifaces::number(i.netmask)) == 0; }
std::string osOf(const Json &o) {
  for (const char *x : {"mac", "win", "linux", "android", "ios"}) if (o.is(x)) return x;
  return "mac"; // older beacons came only from Macs
}
std::string nameOf(const std::string &os) { return os == "mac" ? "Mac" : os == "win" ? "PC" : os == "linux" ? "Linux" : ""; }
std::vector<std::string> words(const std::string &l) {
  std::vector<std::string> o;
  for (size_t k = 0; k < l.size();) {
    const size_t a = l.find_first_not_of(" \t\r", k);
    if (a == std::string::npos) break;
    k = std::min(l.find_first_of(" \t\r", a), l.size());
    o.push_back(l.substr(a, k - a));
  }
  return o;
}
bool isVirtual(const std::string &n) {
  for (const char *x : {"docker", "br-", "veth", "virbr", "tun", "tap", "wg", "tailscale", "zt", "vmnet", "vboxnet", "lxc", "lxd", "podman", "cni", "flannel"}) if (n.rfind(x, 0) == 0) return true;
  return false;
}

} // namespace

// ---- ports

int ports::clean(const Json &v, bool tcp) {
  if (v.kind() == Json::Array) return v.list().size() == 1 ? clean(v.list()[0], tcp) : 0; // Number([8080]) is 8080
  double d = v.num(0);
  if (v.kind() == Json::String) {
    const auto w = words(v.s());
    char *end = nullptr;
    d = w.size() == 1 ? strtod(w[0].c_str(), &end) : 0;
    if (end && *end) d = 0;
  }
  if (!(d >= 1 && d <= 65535) || d != std::floor(d)) return 0;
  const int n = int(d);
  if (n < 1024 && n != 53 && n != 80 && n != 443) return 0; // the relay for screens takes no other below
  const auto in = [&](std::initializer_list<int> l) { return std::find(l.begin(), l.end(), n) != l.end(); };
  if (!tcp) return in({5353, kUdp}) ? 0 : n; // mDNS
  // ours for other things; the ones a phone's or a window's browser refuses
  return in({kTcp, 47801, 47802, 47803, 47806, 47807}) || in({1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080}) ? 0 : n;
}
ports::Set ports::of(const Json &app) {
  Set o;
  if (const int n = clean(app["tcpPort"], true)) o.tcp = n;
  if (const int n = clean(app["udpPort"], false)) o.udp = n;
  o.one = app["onePort"].yes();
  return o;
}

// ---- interfaces

uint32_t Ifaces::number(const std::string &ip) {
  in_addr a{};
  return inet_pton(AF_INET, ip.c_str(), &a) == 1 ? ntohl(a.s_addr) : 0;
}
std::string Ifaces::text(uint32_t n) {
  std::string o;
  for (int s = 24; s >= 0; s -= 8) o += (s < 24 ? "." : "") + std::to_string(n >> s & 255);
  return o;
}
std::vector<Iface> Ifaces::list(bool cables) {
  std::vector<Iface> o;
  net::addresses([&](const net::Address &a) {
    if (!a.running || (a.ip >> 16 == 0xa9fe && !cables)) return; // link-local: no DHCP answer, nobody to find
    o.push_back({a.name, text(a.ip), text(a.mask), text(a.ip | ~a.mask)});
  });
  return o;
}
std::string Ifaces::defaultOne(const std::string &routes) {
  std::string best;
  double least = 0;
  for (size_t at = routes.find('\n'); at != std::string::npos;) {
    const size_t from = at + 1;
    at = routes.find('\n', from);
    const auto f = words(routes.substr(from, at == std::string::npos ? at : at - from));
    if (f.size() < 8 || f[1] != "00000000" || f[7] != "00000000" || !(strtol(f[3].c_str(), nullptr, 16) & 1 /* up */)) continue;
    const double metric = strtod(f[6].c_str(), nullptr);
    if (best.empty() || metric < least) best = f[0], least = metric;
  }
  return best;
}
const char *Ifaces::kind(const std::string &n) {
  return isVirtual(n) ? "virtual" : n.rfind("wl", 0) == 0 ? "wifi" : n.rfind("en", 0) == 0 || n.rfind("eth", 0) == 0 ? "ethernet" : "other";
}
// The one picked in General, the connected device's network, the internet's, a cable, Wi-Fi and the rest, virtual ones.
std::vector<std::string> Ifaces::rank(const std::vector<Iface> &l, const std::string &peer, const std::string &prefer, const std::string &def) {
  const auto rank = [&](const Iface &i) {
    if (!prefer.empty() && i.name == prefer) return 0;
    if (isIPv4(peer) && sameNet(i, peer)) return 1;
    if (isVirtual(i.name)) return 6;
    if (!def.empty() && i.name == def) return 2;
    return std::string_view(kind(i.name)) == "ethernet" ? 3 : 4;
  };
  std::vector<Iface> s = l;
  std::stable_sort(s.begin(), s.end(), [&](const Iface &a, const Iface &b) { return rank(a) < rank(b); });
  std::vector<std::string> o;
  for (const Iface &i : s) o.push_back(i.address);
  return o;
}
std::vector<std::string> Ifaces::rankWindows(const std::vector<Iface> &l, const std::string &peer) {
  const auto low = [](std::string s) { return std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return char(c > 64 && c < 91 ? c + 32 : c); }), s; };
  const auto rank = [&](const Iface &i) {
    if (isIPv4(peer) && sameNet(i, peer)) return 0;
    const std::string n = low(i.name);
    for (const char *x : {"vethernet", "hyper-v", "wsl", "virtualbox", "vmware", "loopback", "tun", "tap", "vpn", "wireguard", "tailscale", "zerotier", "npcap", "bluetooth"}) if (n.find(x) != n.npos) return 4;
    return n.rfind("ethernet", 0) == 0 ? 1 : n.rfind("wifi", 0) == 0 || n.rfind("wi-fi", 0) == 0 ? 2 : 3;
  };
  std::vector<Iface> s = l;
  std::stable_sort(s.begin(), s.end(), [&](const Iface &a, const Iface &b) { return rank(a) < rank(b); });
  std::vector<std::string> o;
  for (const Iface &i : s) o.push_back(i.address);
  return o;
}
Json Ifaces::choices(const std::vector<Iface> &l) {
  Json o = Json::List{};
  std::set<std::string> seen;
  for (const Iface &i : l) if (seen.insert(i.name).second) o.push(Json{{"name", i.name}, {"kind", kind(i.name)}, {"address", i.address}});
  return o;
}
std::vector<std::string> Ifaces::gateways(const std::string &s) {
  std::vector<std::string> o;
  const auto w = words([&] { std::string x = s; std::replace(x.begin(), x.end(), '\n', ' '); return x; }());
  for (size_t k = 0; k + 2 < w.size(); k++) {
    if (w[k] != "0.0.0.0" || w[k + 1] != "0.0.0.0") continue;
    const std::string &g = w[k += 2];
    if (isIPv4(g) && g.rfind("127.", 0) && g.rfind("0.", 0) && std::find(o.begin(), o.end(), g) == o.end()) o.push_back(g);
  }
  return o;
}

// ---- discovery

Discovery::Discovery(Loop &loop, Options o) : loop_(loop), o_(std::move(o)) {}
Discovery::~Discovery() { stop(); }

void Discovery::start() {
  if (running_) return;
  running_ = true, beats_ = 0;
  loop_.post([this, w = std::weak_ptr<bool>(alive_)] {
    if (w.expired() || !running_) return;
    bind(false);
    if (o_.ports.udp != o_.ports.standard) bind(true); // another port chosen: the standard one too
  });
  timer_ = loop_.after(kBeacon, [this] { tick(); });
}
void Discovery::stop() {
  running_ = false;
  alive_ = std::make_shared<bool>(true); // what still waits is told nothing
  for (Sock *s : {&own_, &standard_}) loop_.cancel(s->retry), s->retry = 0, close(*s);
  loop_.cancel(timer_), timer_ = 0;
  waiters_.clear(), asked_.clear();
}
// One timer for all three: the beacon, the stale ones gone, every fifth time a probe.
void Discovery::tick() {
  timer_ = loop_.after(kBeacon, [this] { tick(); });
  beacon();
  const std::weak_ptr<bool> w = alive_;
  prune();
  if (!w.expired() && ++beats_ % (kProbe / kBeacon) == 0 && wantProbes) probe();
}

void Discovery::close(Sock &s) {
  if (s.fd < 0) return;
  loop_.unwatch(s.fd), net::close(s.fd), s.fd = -1;
}
void Discovery::bind(bool standard) {
  Sock &s = standard ? standard_ : own_;
  s.retry = 0;
  s.fd = net::socket(AF_INET, SOCK_DGRAM);
  if (s.fd < 0) return failed(standard, net::error());
#ifdef __APPLE__
  net::set(s.fd, SOL_SOCKET, SO_REUSEPORT);
#else
  net::set(s.fd, SOL_SOCKET, SO_REUSEADDR);
#endif
  net::set(s.fd, SOL_SOCKET, SO_BROADCAST);
  net::nonblock(s.fd);
  const sockaddr_in a = to("0.0.0.0", standard ? o_.ports.standard : o_.ports.udp);
  if (::bind(s.fd, reinterpret_cast<const sockaddr *>(&a), sizeof a) != 0) return failed(standard, net::error());
  loop_.watch(s.fd, false, [this, standard](bool, bool) { read(standard); });
  if (standard) return;
  const std::weak_ptr<bool> w = alive_;
  setStatus(true, "");
  if (w.expired()) return;
  beacon();
  probe();
}
void Discovery::failed(bool standard, int err) {
  Sock &s = standard ? standard_ : own_;
  close(s);
  s.retry = loop_.after(kRetry, [this, standard] { bind(standard); });
  if (standard) return; // ours works
  if (o_.log) o_.log("[discovery] " + code(err));
  // Windows: another program holds the port for itself, such as one in WSL with mirrored networking (#124)
  setStatus(false, o_.win && (err == EACCES || err == EADDRINUSE) ? "Port " + std::to_string(o_.ports.udp) + " is in use by another program (another copy of TwinDesk, or one in WSL)" : "Can’t listen (" + code(err) + ")");
}
void Discovery::read(bool standard) {
  const std::weak_ptr<bool> w = alive_;
  char b[65536];
  for (int k = 0; k < 64; k++) { // the rest at the next turn: a flood doesn't hold everything else
    const int fd = (standard ? standard_ : own_).fd;
    if (fd < 0) return;
    sockaddr_in a{};
    socklen_t len = sizeof a;
    const ssize_t n = net::recvfrom(fd, b, sizeof b, reinterpret_cast<sockaddr *>(&a), &len);
    if (n < 0) {
      if (net::again(net::error())) return;
      return failed(standard, net::error());
    }
    took(std::string_view(b, size_t(n)), Ifaces::text(ntohl(a.sin_addr.s_addr)), ntohs(a.sin_port), standard);
    if (w.expired()) return;
  }
}

// ---- the list

Discovery::Device *Discovery::find(const std::string &id) {
  const auto x = std::find_if(found_.begin(), found_.end(), [&](const Device &d) { return d.id == id; });
  return x == found_.end() ? nullptr : &*x;
}
Json::List Discovery::routesOf(const Device &d) const {
  Json::List l;
  for (const Route &r : d.routes) l.push_back({{"address", r.address}, {"via", r.via}, {"local", r.local}});
  return routes::order(std::move(l), "");
}
Json Discovery::full(const Device &d) const {
  Json o{{"id", d.id}, {"name", d.name}, {"os", d.os}, {"address", d.address}, {"port", d.port}, {"fp", d.fp}, {"lastSeen", d.seen}, {"invited", d.invited}, {"free", d.free}, {"tv", d.tv}};
  if (o_.win) o.set("routes", routesOf(d));
  if (o_.mac) {
    o.set("dialPort", d.dialPort);
    Json l = Json::List{};
    for (const Device &a : d.addrs) l.push({{"address", a.address}, {"port", a.port}});
    if (!d.addrs.empty()) o.set("addrs", l);
  }
  return o;
}
Json Discovery::status() const {
  Json o{{"on", on_}, {"error", error_}};
  if (o_.mac) o.set("localNetwork", localNetwork_);
  return o;
}
// Mac: the address on the best network; among equals the one in use stays, else the latest.
const Discovery::Device *Discovery::best(const Device &d, const std::string &current) const {
  const auto l = o_.ifaces();
  const Device *best = nullptr;
  int top = 0;
  for (const Device &a : d.addrs) {
    const int r = o_.rank ? o_.rank(a.address, l) : 0;
    if (!best || r > top) best = &a, top = r;
    else if (r == top && ((!current.empty() && a.address == current) || ((current.empty() || best->address != current) && a.seen > best->seen))) best = &a;
  }
  return best;
}
bool Discovery::choose(Device &d, const std::string &current) {
  const Device *b = best(d, current);
  if (!b || (b->address == d.address && b->port == d.port)) return false;
  Device x = *b;
  x.seen = d.seen, x.invited = d.invited, x.addrs = std::move(d.addrs);
  d = std::move(x);
  return true;
}
void Discovery::rerank() {
  bool changed = false;
  for (Device &d : found_) if (d.addrs.size() > 1) changed |= choose(d, d.address);
  if (changed) change();
}
Json::List Discovery::list() const { // on the network first; Bluetooth adds the ones it alone sees
  Json::List o;
  for (const Device &d : found_) {
    Json x{{"id", d.id}, {"name", d.name}, {"os", d.os}, {"address", d.address}, {"port", d.port}, {"fp", d.fp}, {"invited", d.invited}, {"free", d.free}, {"tv", d.tv}};
    if (o_.win) x.set("routes", routesOf(d));
    o.push_back(std::move(x));
  }
  const size_t ours = o.size();
  for (const Extra &x : extras) for (Json d : x.list()) {
    if (o_.mac) {
      if (std::none_of(o.begin(), o.begin() + ptrdiff_t(ours), [&](const Json &y) { return y["id"].s() == d["id"].s(); })) d.set("invited", false), o.push_back(std::move(d));
      continue;
    }
    if (d["id"].is(o_.id) || std::any_of(o.begin(), o.end(), [&](const Json &y) { return y["id"].s() == d["id"].s(); })) continue;
    const bool invited = js::truthy(d["invited"]);
    d.set("invited", invited);
    o.push_back(std::move(d));
  }
  std::stable_sort(o.begin(), o.end(), [](const Json &a, const Json &b) { return a["invited"].yes() != b["invited"].yes() ? a["invited"].yes() : js::compare(a["name"].s(), b["name"].s()) < 0; });
  return o;
}
Json Discovery::get(const std::string &id) const {
  const Device *d = find(id);
  return d ? full(*d) : o_.mac ? nigh(id) : Json();
}
Json Discovery::nigh(const std::string &id) const {
  if (!find(id)) for (const Extra &x : extras) for (const Json &d : x.list()) if (d["id"].is(id)) return d;
  return Json();
}
void Discovery::clearInvite(const std::string &id) { // paired or cancelled: an ordinary entry again
  for (const Extra &x : extras) if (x.clearInvite) x.clearInvite(id);
  Device *d = find(id);
  if (d && d->invited) d->invited = false, change();
}
void Discovery::refresh() { // what was found is forgotten, an invite stays; whoever is there answers again
  const size_t was = found_.size();
  const std::weak_ptr<bool> w = alive_;
  found_.erase(std::remove_if(found_.begin(), found_.end(), [](const Device &d) { return !d.invited; }), found_.end());
  if (found_.size() != was) change();
  if (w.expired()) return;
  beacon();
  probe();
  loop_.after(kAgain, [this, w] { if (!w.expired()) probe(); }); // UDP may drop one
}
void Discovery::prune() {
  const int64_t now = loop_.now();
  bool changed = false;
  for (size_t k = 0; k < found_.size();) {
    Device &d = found_[k];
    if (o_.win) {
      const size_t was = d.routes.size();
      d.routes.erase(std::remove_if(d.routes.begin(), d.routes.end(), [&](const Route &r) { return now - r.seen > kStale; }), d.routes.end());
      changed |= d.routes.size() != was;
    }
    if (o_.mac) d.addrs.erase(std::remove_if(d.addrs.begin(), d.addrs.end(), [&](const Device &a) { return now - a.seen > kStale; }), d.addrs.end());
    if (o_.mac ? d.addrs.empty() : o_.win ? d.routes.empty() : now - d.seen > kStale) {
      found_.erase(found_.begin() + ptrdiff_t(k)), changed = true;
      continue;
    }
    if (o_.win) {
      const std::string best = routesOf(d)[0]["address"].s();
      if (best != d.address) d.address = best, changed = true;
    }
    if (o_.mac) changed |= choose(d, std::any_of(d.addrs.begin(), d.addrs.end(), [&](const Device &a) { return a.address == d.address; }) ? d.address : "");
    k++;
  }
  if (changed) change();
}
void Discovery::setStatus(bool on, const std::string &error) {
  if (on_ == on && error_ == error) return;
  on_ = on, error_ = error;
  change();
}

// ---- what's said

std::vector<std::string> Discovery::targets() const {
  std::vector<std::string> o;
  const auto add = [&](const std::string &a) { if (std::find(o.begin(), o.end(), a) == o.end()) o.push_back(a); };
  for (const Iface &i : o_.ifaces()) add(i.broadcast);
  add(kAll);
  if (o_.gateways) for (const std::string &g : o_.gateways()) add(g);
  return o;
}
Json Discovery::beaconOf() const {
  Json o{{"t", "beacon"}, {"v", 1}, {"id", o_.id}, {"name", o_.name}, {"port", o_.port}, {"fp", o_.fp}, {"os", o_.win ? "win" : o_.mac ? "mac" : "linux"}, {"role", "host"}};
  if (o_.reclaim) o.set("rc", 1); // a paired Android may come back by itself
  return o;
}
void Discovery::beacon() {
  const Json m = beaconOf();
  for (const std::string &a : targets()) send(m, a);
}
void Discovery::probe(const std::string &address) {
  const Json m{{"t", "probe"}, {"v", 1}, {"id", o_.id}};
  if (!address.empty()) return send(m, address);
  for (const std::string &a : targets()) send(m, a);
}
void Discovery::invite(const std::string &address, bool byItself) {
  if (address.rfind("ble:", 0) == 0) {
    for (const Extra &x : extras) if (x.invite) for (const Json &d : x.list()) if (d["address"].is(address)) return x.invite(d["id"].s(), !byItself);
    return;
  }
  Json m{{"t", "invite"}, {"v", 1}, {"id", o_.id}, {"name", o_.name}, {"os", o_.win ? "win" : o_.mac ? "mac" : "linux"}, {"port", o_.port}, {"fp", o_.fp}};
  if (byItself) m.set("auto", 1); // a phone in a session ignores it
  send(m, address);
}
void Discovery::ask(const std::string &address, std::function<void(const Json &)> done) {
  if (!isIPv4(address)) return done(Json());
  const std::weak_ptr<bool> w = alive_;
  auto answered = std::make_shared<bool>(false);
  if (o_.mac) {
    const auto me = std::make_shared<std::function<void(const Json &)>>(std::move(done));
    const auto end = [w, answered, me](const Json &d) {
      if (w.expired() || *answered) return;
      *answered = true;
      (*me)(d);
    };
    asked_.emplace_back(address, end);
    loop_.after(kProbeReply, [this, w, answered, end, address] {
      if (w.expired() || *answered) return;
      const auto x = std::find_if(asked_.begin(), asked_.end(), [&](const auto &y) { return y.first == address; }); // the oldest one's time is up first
      if (x != asked_.end()) asked_.erase(x);
      end(Json());
    });
    probe(address);
    loop_.after(kAgain, [this, w, address] { if (!w.expired() && std::any_of(asked_.begin(), asked_.end(), [&](const auto &y) { return y.first == address; })) probe(address); });
    return;
  }
  const auto end = [this, w, address, answered, done = std::move(done)](const Json &d) {
    if (w.expired() || *answered) return;
    *answered = true;
    waiters_.erase(address);
    done(d);
  };
  waiters_[address] = end;
  loop_.after(kProbeReply, [end] { end(Json()); });
  probe(address);
  loop_.after(kAgain, [this, w, address] { if (!w.expired() && waiters_.count(address)) probe(address); }); // UDP may drop one
}
void Discovery::send(const Json &m, const std::string &address, int port, bool standard) {
  if (own_.fd < 0 || !isIPv4(address)) return;
  const int fd = standard && standard_.fd >= 0 ? standard_.fd : own_.fd;
  const std::string b = m.text();
  for (const int p : port ? std::vector<int>{port} : o_.ports.udpAll()) {
    const sockaddr_in a = to(address, p);
    if (net::sendto(fd, b.data(), b.size(), reinterpret_cast<const sockaddr *>(&a), sizeof a) >= 0) {
      if (!localNetwork_ && address != kAll) localNetwork_ = true, loop_.post([this, w = std::weak_ptr<bool>(alive_)] { if (!w.expired()) change(); });
      continue;
    }
    const int e = net::error();
    if (e == EAGAIN || e == EWOULDBLOCK || e == EINTR) continue; // the next one comes in 2 s
    // Nothing is connected yet: no way out for it, and no failure to tell of
    if (!o_.win && !o_.mac && address == kAll && noRoute(e) && o_.ifaces().empty()) continue;
    if (told_.insert(address + ":" + code(e)).second && o_.log) o_.log("[discovery] send to " + address + " failed: " + code(e));
    // Mac: only a broadcast tells that the system doesn't let us: one address may just have gone.
    if (o_.mac && localNetwork_ && (e == EHOSTUNREACH || e == EPERM || e == EACCES || e == ENETUNREACH)) {
      const auto l = targets();
      if (std::find(l.begin(), l.end(), address) != l.end()) localNetwork_ = false, loop_.post([this, w = std::weak_ptr<bool>(alive_)] { if (!w.expired()) change(); });
    }
  }
}

void Discovery::took(std::string_view text, const std::string &from, int port, bool standard) {
  Json m;
  if (!Json::parse(js::utf8(text), m)) return;
  const std::string &id = m["id"].s();
  if (!m["v"].is(1) || m["id"].kind() != Json::String || id == o_.id) return;
  if (m["t"].is("probe")) return send(beaconOf(), from, port, standard);
  const bool invite = m["t"].is("invite");
  if (!invite && !m["t"].is("beacon")) return;

  const int64_t now = loop_.now();
  Device *old = find(id), d;
  if (old) d = *old;
  d.id = id, d.os = osOf(m["os"]);
  const double p = m["port"].kind() == Json::Number ? m["port"].num() : 0;
  d.port = p > 0 && p < 65536 && p == std::floor(p) ? int(p) : ports::kTcp;
  d.name = m["name"].s().empty() ? o_.mac ? d.os == "mac" ? "Mac" : "PC" : nameOf(d.os) : js::cut(m["name"].s(), 100);
  d.fp.clear();
  if (js::truthy(m["fp"])) for (const char c : js::str(m["fp"])) if (c != ':') d.fp += c >= 'A' && c <= 'Z' ? char(c + 32) : c;
  d.seen = now, d.invited = d.invited || invite, d.free = m["free"].is(1), d.tv = m["tv"].is(1);
  d.address = from;
  bool added = false;
  Json answer;
  if (o_.mac) {
    const double q = d.os == "android" && m["dp"].kind() == Json::Number ? m["dp"].num() : 0;
    d.dialPort = q > 0 && q < 65536 && q == std::floor(q) ? int(q) : 0;
    auto l = std::move(d.addrs);
    d.addrs.clear();
    answer = full(d); // who asked this address hears what it said, not a better address
    l.erase(std::remove_if(l.begin(), l.end(), [&](const Device &a) { return now - a.seen > kStale; }), l.end());
    const auto x = std::find_if(l.begin(), l.end(), [&](const Device &a) { return a.address == from; });
    if (x != l.end()) *x = d;
    else {
      if (l.size() >= kMostAddresses) l.erase(std::min_element(l.begin(), l.end(), [](const Device &a, const Device &b) { return a.seen < b.seen; }));
      l.push_back(d);
    }
    d.addrs = std::move(l);
    Device x2 = *best(d, old ? old->address : "");
    x2.seen = now, x2.invited = d.invited, x2.addrs = std::move(d.addrs);
    d = std::move(x2);
  }
  if (o_.win) { // every network it's seen on; the best of them is its address
    auto r = std::find_if(d.routes.begin(), d.routes.end(), [&](const Route &x) { return x.address == from; });
    if (r == d.routes.end()) added = true, d.routes.push_back({from, "", "", 0}), r = d.routes.end() - 1;
    r->via.clear(), r->local.clear(), r->seen = now;
    for (const Iface &i : o_.ifaces()) if (sameNet(i, from)) { r->via = i.name, r->local = i.address; break; }
    d.address = routesOf(d)[0]["address"].s();
  }
  const bool changed = !old || added || old->name != d.name || old->address != d.address || old->os != d.os || old->invited != d.invited || (o_.mac && (old->port != d.port || old->dialPort != d.dialPort));
  if (old) *old = d;
  else if (found_.size() < kMost) found_.push_back(d);
  else return;

  const std::weak_ptr<bool> w = alive_;
  const auto x = waiters_.find(from);
  const auto done = x == waiters_.end() ? nullptr : x->second; // it takes itself out
  std::vector<std::function<void(const Json &)>> all;
  for (size_t k = 0; k < asked_.size();) {
    if (asked_[k].first != from) k++;
    else all.push_back(std::move(asked_[k].second)), asked_.erase(asked_.begin() + ptrdiff_t(k));
  }
  if (invite && !w.expired() && onInvite) onInvite(full(d));
  if (changed && !w.expired()) change();
  if (done && !w.expired()) done(full(d));
  for (const auto &fn : all) if (!w.expired()) fn(answer);
}

} // namespace td
