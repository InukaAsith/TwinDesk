// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "mdnshost.h"
#include "crypto.h"
#include "js.h"
#include "net.h"
#include "netif.h"
#include "places.h"
#include "web.h"
#include <algorithm>

namespace td {
namespace {

using S = std::string;
const char *const kGroup = "224.0.0.251";
const char *const kService = "_twindesk-web._tcp.local"; // each one has a PTR from it to its own name
constexpr int kPort = 5353, kBrowse = 30000;
constexpr uint32_t kTtl = 120;
enum { A = 1, PTR = 12, TXT = 16, ANY = 255 };

int chance(int below) {
  unsigned v = 0;
  RAND_bytes(reinterpret_cast<unsigned char *>(&v), sizeof v);
  return int(v % unsigned(below));
}
S n16(unsigned v) { return S{char(v >> 8), char(v)}; }
S n32(uint32_t v) { return n16(v >> 16) + n16(v & 0xffff); }
unsigned r16(const S &b, size_t at) { return unsigned(uint8_t(b[at])) << 8 | uint8_t(b[at + 1]); }
S encode(const S &name) {
  S o;
  for (size_t at = 0; at < name.size();) {
    const size_t e = std::min(name.find('.', at), name.size());
    o += char(e - at), o.append(name, at, e - at), at = e + 1;
  }
  return o + '\0';
}
// The name at `at`, compressed ones followed; next: what's after it. false: it runs out of the message.
bool nameAt(const S &b, size_t at, S &name, size_t &next) {
  bool jumped = false;
  next = at, name.clear();
  for (int guard = 0; guard < 64; guard++) {
    if (at >= b.size()) return false;
    const uint8_t l = uint8_t(b[at]);
    if (!l) {
      if (!jumped) next = at + 1;
      break;
    }
    if ((l & 0xc0) == 0xc0) {
      if (at + 1 >= b.size()) return false;
      if (!jumped) next = at + 2;
      at = size_t(l & 0x3f) << 8 | uint8_t(b[at + 1]), jumped = true;
      continue;
    }
    if (at + 1 + l > b.size()) return false;
    name += (name.empty() ? "" : ".") + js::utf8(std::string_view(b).substr(at + 1, l)), at += 1u + l;
  }
  name = places::lower(name);
  return true;
}
S question(const S &name, int type) { return S(4, '\0') + n16(1) + S(6, '\0') + encode(name) + n16(unsigned(type)) + n16(1); }
S record(const S &name, int type, bool flush, uint32_t ttl, const S &data) { return encode(name) + n16(unsigned(type)) + n16(flush ? 0x8001 : 1) + n32(ttl) + n16(unsigned(data.size())) + data; }
S answer(const S &name, const std::vector<S> &ips, uint32_t ttl, const S &extra = {}, unsigned extras = 0) {
  S o = n16(0) + n16(0x8400) + n16(0) + n16(unsigned(ips.size()) + extras) + n32(0) + extra;
  for (const S &ip : ips) o += record(name, A, true, ttl, n32(Ifaces::number(ip)));
  return o;
}
std::vector<S> addresses(const std::vector<Iface> &l) {
  std::vector<S> o;
  for (const Iface &i : l) o.push_back(i.address);
  return o;
}
S joined(const std::vector<S> &l) {
  S o;
  for (const S &s : l) o += (o.empty() ? "" : ",") + s;
  return o;
}

} // namespace

std::vector<Iface> webnet::ipv4s() {
  std::vector<Iface> o;
  for (const Iface &i : Ifaces::list(true)) {
    const S n = places::lower(i.name);
    const bool other = [&] { for (const char *x : {"utun", "awdl", "llw", "bridge", "vmnet", "vboxnet", "docker", "veth", "tailscale", "zt"}) if (n.rfind(x, 0) == 0) return true; return false; }();
    if (!other || i.address.rfind("192.168.", 0) == 0) o.push_back(i);
  }
  return o;
}

MdnsHost::MdnsHost(Loop &loop, S name, S alias) : loop_(loop), name_(places::lower(name)), alias_(places::lower(alias)) {}
MdnsHost::~MdnsHost() {
  stop();
  for (const int t : timers_) loop_.cancel(t);
}
int MdnsHost::later(int &timer, int ms, std::function<void()> fn) {
  loop_.cancel(timer);
  return timer = loop_.after(ms, [&timer, fn = std::move(fn)] { timer = 0, fn(); });
}

void MdnsHost::start() {
  if (on_) return;
  on_ = true;
  open();
}
void MdnsHost::open() {
  const int fd = net::socket(AF_INET, SOCK_DGRAM);
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(kPort), a.sin_addr.s_addr = htonl(INADDR_ANY);
  if (fd >= 0) {
    net::set(fd, SOL_SOCKET, SO_REUSEADDR); // shared with the system's own
#if defined(SO_REUSEPORT) && !defined(__linux__)
    net::set(fd, SOL_SOCKET, SO_REUSEPORT);
#endif
  }
  if (fd < 0 || bind(fd, reinterpret_cast<sockaddr *>(&a), sizeof a) != 0) {
    error_ = "bind " + netError(net::error()) + " 0.0.0.0:5353";
    if (fd >= 0) net::close(fd);
    later(retry_, 10000, [this] { open(); });
    if (onError) onError();
    return;
  }
  net::nonblock(fd);
  net::set(fd, IPPROTO_IP, IP_MULTICAST_TTL, 255), net::set(fd, IPPROTO_IP, IP_MULTICAST_LOOP);
  fd_ = fd, error_.clear();
  loop_.watch(fd, false, [this](bool, bool) { read(); });
  join(), announce(), probe(), browse(), poll();
}
void MdnsHost::stop() {
  if (!on_) return;
  on_ = false;
  end(true);
}
void MdnsHost::end(bool goodbye) {
  for (int *t : {&retry_, &probe_, &browse_, &poll_, &second_}) loop_.cancel(*t), *t = 0;
  peers_.clear();
  if (fd_ >= 0 && goodbye && !last_.empty()) {
    std::vector<S> ips;
    for (size_t at = 0; at < last_.size();) {
      const size_t e = std::min(last_.find(',', at), last_.size());
      ips.push_back(last_.substr(at, e - at)), at = e + 1;
    }
    if (held_) send(answer(alias_, ips, 0), "");
    const S x = services(0);
    send(answer(name_, ips, 0, x, x.empty() ? 0 : 2), "");
  }
  held_ = probing_ = false;
  joined_.clear();
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
  fd_ = -1;
}

void MdnsHost::poll() { // new addresses (another network, the cable): join there and tell the network
  later(poll_, 5000, [this] {
    if (joined(addresses(webnet::ipv4s())) != last_) join(), announce();
    poll();
  });
}
void MdnsHost::browse() {
  if (fd_ >= 0 && txt) for (const Iface &i : webnet::ipv4s()) send(question(kService, PTR), i.address);
  later(browse_, kBrowse, [this] { browse(); });
}
void MdnsHost::join() {
  for (const Iface &i : webnet::ipv4s()) {
    if (joined_.count(i.address)) continue;
    ip_mreq m{};
    inet_pton(AF_INET, kGroup, &m.imr_multiaddr), inet_pton(AF_INET, i.address.c_str(), &m.imr_interface);
    if (::setsockopt(fd_, IPPROTO_IP, IP_ADD_MEMBERSHIP, reinterpret_cast<const char *>(&m), sizeof m) == 0) joined_.insert(i.address);
  }
}
void MdnsHost::send(const S &b, const S &via, const S &to, int port) {
  if (fd_ < 0) return;
  if (!via.empty() && to.empty()) {
    in_addr a{};
    inet_pton(AF_INET, via.c_str(), &a);
    ::setsockopt(fd_, IPPROTO_IP, IP_MULTICAST_IF, reinterpret_cast<const char *>(&a), sizeof a);
  }
  sockaddr_in x{};
  x.sin_family = AF_INET, x.sin_port = htons(uint16_t(port ? port : kPort));
  inet_pton(AF_INET, to.empty() ? kGroup : to.c_str(), &x.sin_addr);
  net::sendto(fd_, b.data(), b.size(), reinterpret_cast<sockaddr *>(&x), sizeof x);
}
// The service: a PTR to this computer's name, and what the others show for it as a TXT on that name.
std::string MdnsHost::services(uint32_t ttl) const {
  if (!txt) return "";
  S t;
  const Json v = txt();
  for (const auto &[k, x] : v.map()) {
    const S one = (k + "=" + js::str(x)).substr(0, 255);
    t += char(one.size()), t += one;
  }
  return record(kService, PTR, false, ttl, encode(name_)) + record(name_, TXT, true, ttl, t.empty() ? S(1, '\0') : t);
}
void MdnsHost::announce() {
  last_ = joined(addresses(webnet::ipv4s()));
  if (last_.empty()) return;
  tellAll();
  later(second_, 1000, [this] { tellAll(); }); // twice (RFC 6762 8.3)
}
void MdnsHost::tellAll() {
  const S x = services(kTtl);
  for (const Iface &i : webnet::ipv4s()) { // each network hears the address it has there
    send(answer(name_, {i.address}, kTtl, x, x.empty() ? 0 : 2), i.address);
    if (held_) send(answer(alias_, {i.address}, kTtl), i.address);
  }
}

// ---- the short name: ours when nobody says it's theirs after three questions ----
void MdnsHost::probe() {
  if (alias_.empty() || fd_ < 0 || held_ || probing_) return;
  probing_ = true, taken_ = false;
  later(probe_, chance(250), [this] { step(0); });
}
void MdnsHost::step(int n) {
  if (fd_ < 0 || !probing_) return;
  if (taken_) return probing_ = false, again();
  if (n < 3) {
    for (const Iface &i : webnet::ipv4s()) send(question(alias_, A), i.address);
    later(probe_, 250, [this, n] { step(n + 1); });
    return;
  }
  probing_ = false, held_ = true;
  announce();
  if (onAlias) onAlias();
}
void MdnsHost::again() { later(probe_, 60000 + chance(60000), [this] { probe(); }); } // it may have gone by then

// ---- what comes ----
void MdnsHost::read() {
  char b[65536];
  for (int k = 0; k < 64 && fd_ >= 0; k++) {
    sockaddr_in a{};
    socklen_t len = sizeof a;
    const ssize_t n = net::recvfrom(fd_, b, sizeof b, reinterpret_cast<sockaddr *>(&a), &len);
    if (n < 0) return;
    took(S(b, size_t(n)), Ifaces::text(ntohl(a.sin_addr.s_addr)), ntohs(a.sin_port));
  }
}
std::vector<MdnsHost::Rr> MdnsHost::answers(const S &b) {
  std::vector<Rr> o;
  size_t at = 12;
  S n;
  for (unsigned q = r16(b, 4); q--;) {
    if (!nameAt(b, at, n, at)) return {};
    at += 4;
  }
  for (unsigned left = r16(b, 6) + r16(b, 8) + r16(b, 10); left-- && at < b.size();) {
    Rr r;
    if (!nameAt(b, at, r.name, at) || at + 10 > b.size()) break;
    const size_t len = r16(b, at + 8), data = at + 10;
    r.type = int(r16(b, at)), r.ttl = uint32_t(r16(b, at + 4)) << 16 | r16(b, at + 6);
    if (data + len > b.size()) break;
    if (r.type == A && len == 4) r.ip = Ifaces::text(uint32_t(r16(b, data)) << 16 | r16(b, data + 2)), o.push_back(r);
    else if (size_t end; r.type == PTR && nameAt(b, data, r.target, end)) o.push_back(r);
    else if (r.type == TXT) {
      for (size_t j = data; j < data + len;) {
        const size_t l = uint8_t(b[j]);
        const S kv = js::utf8(b.substr(j + 1, std::min(l, data + len - j - 1)));
        if (const size_t eq = kv.find('='); eq != S::npos && eq) r.txt[kv.substr(0, eq)] = kv.substr(eq + 1);
        j += 1 + l;
      }
      o.push_back(r);
    }
    at = data + len;
  }
  return o;
}
void MdnsHost::learn(const std::vector<Rr> &l) {
  const int64_t now = loop_.now();
  for (const Rr &r : l) {
    if (r.type != PTR || r.name != kService || r.target == name_) continue;
    if (!r.ttl) { peers_.erase(r.target); continue; }
    if (peers_.size() >= 200 && !peers_.count(r.target)) continue; // a flood of made-up ones ends there
    Peer &p = peers_[r.target];
    std::vector<S> ips;
    for (const Rr &x : l) {
      if (x.name != r.target) continue;
      if (x.type == A && x.ttl && std::find(ips.begin(), ips.end(), x.ip) == ips.end()) ips.push_back(x.ip);
      if (x.type == TXT) p.txt = x.txt, p.told = true;
    }
    if (!ips.empty()) p.ips = ips;
    p.seen = now, p.ttl = r.ttl;
  }
  for (const Rr &r : l) { // one that's known, by its addresses alone: still there, or gone
    const auto p = r.type == A ? peers_.find(r.name) : peers_.end();
    if (p == peers_.end()) continue;
    if (r.ttl) p->second.seen = now;
    else peers_.erase(p);
  }
}
void MdnsHost::response(const std::vector<Rr> &l) {
  learn(l);
  if (alias_.empty()) return;
  const std::vector<S> mine = addresses(webnet::ipv4s());
  uint32_t low = ~0u, own = ~0u;
  bool others = false;
  for (const Rr &r : l) if (r.type == A && r.ttl && r.name == alias_ && std::find(mine.begin(), mine.end(), r.ip) == mine.end()) others = true, low = std::min(low, Ifaces::number(r.ip));
  if (!others) return;
  for (const S &m : mine) own = std::min(own, Ifaces::number(m));
  if (probing_) taken_ = true;
  if (!held_) return;
  if (own < low) return announce(); // both took it at once: the lower address keeps it
  held_ = false;
  if (onAlias) onAlias();
  again();
}
void MdnsHost::took(const S &b, const S &from, int port) {
  if (b.size() < 12) return;
  if (uint8_t(b[2]) & 0x80) return response(answers(b));
  bool own = false, shorter = false, service = false, ownQu = false, shorterQu = false;
  size_t at = 12;
  for (unsigned q = r16(b, 4); q-- && at < b.size();) {
    S n;
    if (!nameAt(b, at, n, at) || at + 4 > b.size()) break;
    const unsigned type = r16(b, at);
    const bool qu = r16(b, at + 2) & 0x8000; // the answer to them alone
    at += 4;
    if (type == A || type == ANY) {
      if (n == name_ && !own) own = true, ownQu = qu;
      if (n == alias_ && !shorter) shorter = true, shorterQu = qu;
    }
    if (n == kService && (type == PTR || type == ANY)) service = txt != nullptr;
  }
  const bool alias = !own && held_ && shorter;
  if (!own && !alias && !service) return;
  // The address on the asker's network, else all of them.
  std::vector<Iface> nigh, all = webnet::ipv4s();
  for (const Iface &i : all) if (const uint32_t m = Ifaces::number(i.netmask); !((Ifaces::number(i.address) ^ Ifaces::number(from)) & m)) nigh.push_back(i);
  const std::vector<S> ips = addresses(nigh.empty() ? all : nigh);
  if (ips.empty()) return;
  const S x = alias ? "" : services(kTtl), m = answer(alias ? alias_ : name_, ips, kTtl, x, x.empty() ? 0 : 2), via = nigh.empty() ? "" : nigh[0].address;
  if (port != kPort) return send(b.substr(0, 2) + m.substr(2), "", from, port); // someone who asks once, from another port: there, with its number
  if (!own && !alias) { // many may have an answer to this one: not all at once
    const auto id = std::make_shared<int>(0);
    *id = loop_.after(20 + chance(100), [this, id, m, via] { timers_.erase(*id), send(m, via); });
    timers_.insert(*id);
    return;
  }
  if (own ? ownQu : shorterQu) send(m, "", from, kPort);
  send(m, via);
}

std::vector<MdnsHost::Other> MdnsHost::others() {
  std::vector<Other> o;
  const int64_t now = loop_.now();
  for (auto x = peers_.begin(); x != peers_.end();) {
    const Peer &p = x->second;
    if (now - p.seen > int64_t(std::max<uint32_t>(p.ttl, 60)) * 1000 + kBrowse * 2) { x = peers_.erase(x); continue; }
    const auto t = [&](const char *k) { const auto y = p.txt.find(k); return y == p.txt.end() ? S() : y->second; };
    if (!p.ips.empty() && p.told) o.push_back({x->first, t("id"), t("name"), t("os"), p.ips, std::clamp(atoi(t("port").c_str()), 0, 65535), t("short") == "1"});
    ++x;
  }
  std::sort(o.begin(), o.end(), [](const Other &a, const Other &b) { return js::compare(a.name, b.name) < 0; });
  return o;
}

} // namespace td
