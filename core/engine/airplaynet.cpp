// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The AirPlay receiver on the network, and the sender's remote control: shared/airplay/{advertise,dacp}.js.
#include "airplay.h"
#include "net.h"
#include "netif.h"
#include <algorithm>

namespace td::airplay {
namespace {
constexpr int kPort = 5353;
constexpr const char *kGroup = "224.0.0.251";
enum { A = 1, Ptr = 12, Text = 16, Srv = 33, Any = 255 };
using Labels = std::vector<std::string>;

std::string be(uint32_t v, int n) {
  std::string o;
  while (n--) o += char(v >> (n * 8));
  return o;
}
int u16(std::string_view b, size_t at) { return uint8_t(b[at]) << 8 | uint8_t(b[at + 1]); }
uint32_t number(const std::string &ip) {
  in_addr a{};
  return inet_pton(AF_INET, ip.c_str(), &a) == 1 ? ntohl(a.s_addr) : 0;
}
std::string dotted(uint32_t ip) { return std::to_string(ip >> 24) + "." + std::to_string(ip >> 16 & 255) + "." + std::to_string(ip >> 8 & 255) + "." + std::to_string(ip & 255); }
std::string encode(const Labels &l) {
  std::string o;
  for (const auto &p : l) if (!p.empty()) o += char(std::min<size_t>(p.size(), 63)), o += p.substr(0, 63);
  return o += '\0';
}
std::string lower(std::string s) {
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
std::string joined(const Labels &l) {
  std::string o;
  for (const auto &p : l) o += (&p == &l[0] ? "" : ".") + p;
  return lower(o);
}
std::string rr(const Labels &l, int type, uint32_t ttl, const std::string &data, bool flush) {
  return encode(l) + be(uint32_t(type), 2) + be(flush ? 0x8001 : 1, 2) + be(ttl, 4) + be(uint32_t(data.size()), 2) + data;
}
// A name, and where what comes after it is. false: it runs past the end.
bool name(std::string_view b, size_t at, std::string &out, size_t &next) {
  out.clear(), next = 0;
  for (int guard = 0; guard < 128; guard++) {
    if (at >= b.size()) return false;
    const uint8_t n = uint8_t(b[at]);
    if (!n) return next = next ? next : at + 1, true;
    if ((n & 0xc0) == 0xc0) {
      if (at + 1 >= b.size()) return false;
      if (!next) next = at + 2;
      at = size_t(n & 0x3f) << 8 | uint8_t(b[at + 1]);
      continue;
    }
    if (n > 63 || at + 1 + n > b.size()) return false;
    if (!out.empty()) out += '.';
    out += b.substr(at + 1, n), at += 1 + size_t(n);
  }
  return false;
}
struct Service {
  std::string key, inst, ptr, srv, txt, meta;
};
struct Said {
  Service s[2];
  std::string a, host;
};
Said records(const Records &r, const std::string &ip, uint32_t ttl) {
  const Labels host{r.host, "local"};
  const auto one = [&](const std::string &inst, const char *kind, const Txt &t) {
    const Labels type{kind, "_tcp", "local"}, full{inst, kind, "_tcp", "local"};
    return Service{joined(type), joined(full), rr(type, Ptr, ttl, encode(full), false), rr(full, Srv, ttl ? 120 : 0, be(0, 4) + be(uint32_t(r.port), 2) + encode(host), true),
      rr(full, Text, ttl, txtData(t), true), rr({"_services", "_dns-sd", "_udp", "local"}, Ptr, ttl, encode(type), false)};
  };
  return {{one(r.name, "_airplay", r.airplay), one(r.raopName, "_raop", r.raop)}, rr(host, A, ttl ? 120 : 0, be(number(ip), 4), true), joined(host)};
}
std::string packet(const std::vector<std::string> &answers, const std::vector<std::string> &extra, int id) {
  std::string o = be(uint32_t(id), 2) + be(0x8400, 2) + be(0, 2) + be(uint32_t(answers.size()), 2) + be(0, 2) + be(uint32_t(extra.size()), 2);
  for (const auto *l : {&answers, &extra}) for (const auto &x : *l) o += x;
  return o;
}
} // namespace

std::vector<Near> nears() {
  std::vector<Near> l;
  net::addresses([&](const net::Address &a) {
    if (!a.running) return;
    const std::string n = lower(a.name), ip = dotted(a.ip);
    for (const char *p : {"utun", "awdl", "llw", "bridge", "vmnet", "vboxnet", "docker", "veth", "tailscale", "zt"}) if (n.rfind(p, 0) == 0 && ip.rfind("192.168.", 0) != 0) return;
    l.push_back({ip, dotted(a.mask)});
  });
  return l;
}
std::string txtData(const Txt &t) {
  std::string o;
  for (const auto &[k, v] : t) {
    const std::string x = (k + "=" + v).substr(0, 255);
    o += char(x.size()), o += x;
  }
  return o;
}

std::string Records::hello(const std::string &ip) const {
  const Said r = records(*this, ip, 4500);
  return packet({r.s[0].ptr, r.s[0].srv, r.s[0].txt, r.s[1].ptr, r.s[1].srv, r.s[1].txt, r.a}, {}, 0);
}
std::string Records::goodbye(const std::string &ip) const {
  const Said r = records(*this, ip, 0);
  return packet({r.s[0].ptr, r.s[0].srv, r.s[0].txt, r.s[1].ptr, r.s[1].srv, r.s[1].txt}, {}, 0);
}
std::vector<Records::Send> Records::answer(std::string_view b, const std::string &from, int fromPort, const std::vector<Near> &l) const {
  if (b.size() < 12 || (u16(b, 2) & 0x8000) || l.empty()) return {};
  struct Question {
    std::string name;
    int type;
    bool qu;
  };
  std::vector<Question> qs;
  size_t at = 12;
  for (int q = u16(b, 4); q > 0 && at < b.size(); q--) {
    std::string n;
    size_t next = 0;
    if (!airplay::name(b, at, n, next) || next + 4 > b.size()) break;
    qs.push_back({lower(n), u16(b, next), (u16(b, next + 2) & 0x8000) != 0});
    at = next + 4;
  }
  if (qs.empty()) return {};
  const uint32_t who = number(from);
  const auto one = std::find_if(l.begin(), l.end(), [&](const Near &i) { return (number(i.address) & number(i.netmask)) == (who & number(i.netmask)); });
  const Near &by = one == l.end() ? l[0] : *one;
  const Said r = records(*this, by.address, 4500);
  std::vector<std::string> answers, extra;
  const auto more = [&](const std::string &x) { if (std::find(extra.begin(), extra.end(), x) == extra.end()) extra.push_back(x); };
  bool qu = false;
  for (const auto &q : qs) {
    const bool any = q.type == Any;
    bool hit = false;
    for (const Service &s : r.s) {
      if (q.name == s.key && (q.type == Ptr || any)) answers.push_back(s.ptr), more(s.srv), more(s.txt), more(r.a), hit = true;
      if (q.name == s.inst) {
        if (q.type == Srv || any) answers.push_back(s.srv), more(r.a), hit = true;
        if (q.type == Text || any) answers.push_back(s.txt), hit = true;
      }
      if (q.name == "_services._dns-sd._udp.local" && (q.type == Ptr || any)) answers.push_back(s.meta), hit = true;
    }
    if (q.name == r.host && (q.type == A || any)) answers.push_back(r.a), hit = true;
    if (hit && q.qu) qu = true;
    if (answers.size() > 64) break; // one question over and over: today's makes a packet too big to go
  }
  if (answers.empty()) return {};
  extra.erase(std::remove_if(extra.begin(), extra.end(), [&](const std::string &x) { return std::find(answers.begin(), answers.end(), x) != answers.end(); }), extra.end());
  if (fromPort != kPort) return {{packet(answers, extra, u16(b, 0)), "", from, fromPort}}; // a one-shot resolver: the answer back to it, with its id
  const std::string msg = packet(answers, extra, 0);
  std::vector<Send> out;
  if (qu) out.push_back({msg, "", from, kPort});
  out.push_back({msg, by.address, "", kPort});
  return out;
}

Advertiser::Advertiser(Loop &loop, Records r, std::function<void(const std::string &)> log) : loop_(loop), r_(std::move(r)), log_(std::move(log)) { open(); }
Advertiser::~Advertiser() {
  if (fd_ >= 0) for (const Near &i : nears()) send({r_.goodbye(i.address), i.address, ""});
  shut();
  loop_.cancel(retry_);
}
void Advertiser::shut() {
  loop_.cancel(poll_), loop_.cancel(again_);
  poll_ = again_ = 0, joined_.clear();
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
  fd_ = -1;
}
void Advertiser::open() {
  const int fd = net::socket(AF_INET, SOCK_DGRAM);
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(kPort), a.sin_addr.s_addr = htonl(INADDR_ANY);
  if (fd >= 0) {
    net::nonblock(fd);
#ifdef __APPLE__
    net::set(fd, SOL_SOCKET, SO_REUSEPORT); // the system's own has the port too
#else
    net::set(fd, SOL_SOCKET, SO_REUSEADDR);
#endif
  }
  if (fd < 0 || ::bind(fd, reinterpret_cast<sockaddr *>(&a), sizeof a) != 0) {
    log_("[airplay mdns] " + netError(net::error()));
    if (fd >= 0) net::close(fd);
    retry_ = loop_.after(10000, [this] { retry_ = 0, open(); });
    return;
  }
  net::set(fd, IPPROTO_IP, IP_MULTICAST_TTL, 255), net::set(fd, IPPROTO_IP, IP_MULTICAST_LOOP, 1);
  fd_ = fd;
  loop_.watch(fd, false, [this](bool, bool) { read(); });
  announce();
  poll_ = loop_.after(5000, [this] { poll(); });
}
void Advertiser::poll() {
  poll_ = loop_.after(5000, [this] { poll(); });
  if (!(nears() == last_)) announce();
}
void Advertiser::join(const std::vector<Near> &l) {
  for (const Near &i : l) {
    ip_mreq m{};
    m.imr_multiaddr.s_addr = htonl(number(kGroup)), m.imr_interface.s_addr = htonl(number(i.address));
    if (!joined_.count(i.address) && ::setsockopt(fd_, IPPROTO_IP, IP_ADD_MEMBERSHIP, reinterpret_cast<const char *>(&m), sizeof m) == 0) joined_.insert(i.address);
  }
}
void Advertiser::hello() {
  for (const Near &i : nears()) send({r_.hello(i.address), i.address, ""});
}
void Advertiser::announce() {
  last_ = nears(), join(last_), hello();
  loop_.cancel(again_);
  again_ = loop_.after(1000, [this] { again_ = 0, hello(); });
}
void Advertiser::send(const Records::Send &s) {
  if (!s.by.empty()) {
    in_addr a{};
    a.s_addr = htonl(number(s.by));
    ::setsockopt(fd_, IPPROTO_IP, IP_MULTICAST_IF, reinterpret_cast<const char *>(&a), sizeof a);
  }
  sockaddr_in to{};
  to.sin_family = AF_INET, to.sin_port = htons(uint16_t(s.port)), to.sin_addr.s_addr = htonl(number(s.to.empty() ? kGroup : s.to));
  net::sendto(fd_, s.bytes.data(), s.bytes.size(), reinterpret_cast<sockaddr *>(&to), sizeof to);
}
void Advertiser::read() {
  static thread_local const net::Room b;
  std::vector<Near> l;
  for (int k = 0; k < 32; k++) {
    sockaddr_in a{};
    socklen_t len = sizeof a;
    const ssize_t n = net::recvfrom(fd_, b, b.size, reinterpret_cast<sockaddr *>(&a), &len);
    if (n < 0) return;
    if (n < 12 || (uint8_t(b[2]) & 0x80)) continue; // an answer
    if (l.empty()) l = nears();
    for (const auto &s : r_.answer({b.at.get(), size_t(n)}, dotted(ntohl(a.sin_addr.s_addr)), ntohs(a.sin_port), l)) send(s);
  }
}

// ---- the sender's remote control ----

int srvPort(std::string_view b, const std::string &id) {
  if (b.size() < 12) return 0;
  const std::string want = id.empty() ? "" : "itunes_ctrl_" + lower(id) + "._dacp._tcp.local";
  std::string n;
  size_t at = 12, next = 0;
  for (int q = u16(b, 4); q > 0; q--) {
    if (!name(b, at, n, next)) return 0;
    at = next + 4;
  }
  for (int r = u16(b, 6) + u16(b, 8) + u16(b, 10); r > 0; r--) {
    if (!name(b, at, n, next) || next + 10 > b.size()) return 0;
    const int type = u16(b, next), len = u16(b, next + 8);
    if (next + 10 + size_t(len) > b.size()) return 0; // cut short: nothing after it can be trusted either
    if (type == Srv && len >= 6 && (want.empty() || lower(n) == want)) return u16(b, next + 14);
    at = next + 10 + size_t(len);
  }
  return 0;
}

struct Dacp::Ask {
  std::shared_ptr<Datagrams> udp;
  std::shared_ptr<TcpSock> tcp;
  std::function<void(int)> found;
  std::function<void(bool)> done;
  std::string in;
  int again = 0, timer = 0;
};
Dacp::~Dacp() {
  for (const auto &a : asks_) {
    clock_.cancel(a->again), clock_.cancel(a->timer);
    if (a->udp) a->udp->onData = nullptr;
    if (a->tcp) a->tcp->destroy();
  }
}
void Dacp::find(const Remote &to, std::function<void(int)> done) {
  if (to.id.size() + 12 > 63) return done(0); // no DNS label holds it
  const std::string key = to.ip + " " + to.id;
  if (const auto x = ports_.find(key); x != ports_.end()) return done(x->second);
  const auto a = std::make_shared<Ask>();
  a->udp = net_.udp(), a->found = std::move(done);
  if (!a->udp) return a->found(0);
  asks_.insert(a);
  const auto over = [this, a, key](int port) {
    if (!a->found) return;
    clock_.cancel(a->again), clock_.cancel(a->timer);
    clock_.after(0, [udp = std::move(a->udp)] {}); // not from inside a call to it
    if (port) ports_[key] = port;
    asks_.erase(a);
    std::exchange(a->found, nullptr)(port);
  };
  a->udp->onData = [w = std::weak_ptr<Ask>(a), over, id = to.id](std::string_view b) {
    const auto a = w.lock();
    if (const int p = a && a->found ? srvPort(b, id) : 0) over(p);
  };
  const std::string q = std::string("\0\x2a\0\0\0\1\0\0\0\0\0\0", 12) + encode({"iTunes_Ctrl_" + to.id, "_dacp", "_tcp", "local"}) + std::string("\0\x21\x80\1", 4); // SRV, unicast answer wanted
  const auto ask = std::make_shared<std::function<void()>>();
  *ask = [this, w = std::weak_ptr<Ask>(a), me = std::weak_ptr(ask), q, ip = to.ip] {
    const auto a = w.lock();
    const auto next = me.lock();
    if (!a || !a->udp || !next) return;
    a->udp->send(kGroup, kPort, q), a->udp->send(ip, kPort, q); // straight to the sender too
    a->again = clock_.after(700, [next] { (*next)(); });
  };
  (*ask)();
  a->timer = clock_.after(2500, [over] { over(0); });
}
void Dacp::send(const Remote &to, const std::string &cmd, std::function<void(bool)> done) {
  static const std::set<std::string> known{"playpause", "nextitem", "previtem", "play", "pause"};
  if (to.ip.empty() || to.id.empty() || to.remote.empty() || !known.count(cmd)) return done(false);
  find(to, [this, to, cmd, done = std::move(done)](int port) {
    if (!port) return log_("[airplay] no remote control found on " + to.ip), done(false);
    const auto a = std::make_shared<Ask>();
    a->tcp = net_.tcp(to.ip, port), a->done = done;
    asks_.insert(a);
    const auto over = [this, to, w = std::weak_ptr<Ask>(a)](int status) { // 0: it didn't answer
      const auto a = w.lock();
      if (!a || !a->done) return;
      clock_.cancel(a->timer);
      if (!status || status >= 400) ports_.erase(to.ip + " " + to.id);
      clock_.after(0, [tcp = a->tcp] { tcp->destroy(); });
      asks_.erase(a);
      std::exchange(a->done, nullptr)(status && status < 400);
    };
    a->tcp->onData = [w = std::weak_ptr<Ask>(a), over](std::string_view b) {
      const auto a = w.lock();
      if (!a || !a->done) return;
      a->in += b;
      if (a->in.find("\r\n\r\n") == a->in.npos && a->in.size() < 16384) return;
      const bool http = a->in.rfind("HTTP/1.", 0) == 0 && a->in.size() > 12 && a->in[8] == ' ';
      over(http ? atoi(a->in.substr(9, 3).c_str()) : 0);
    };
    a->tcp->onClose = [over](const std::string &) { over(0); };
    a->timer = clock_.after(3000, [over] { over(0); });
    a->tcp->write("GET /ctrl-int/1/" + cmd + " HTTP/1.1\r\nActive-Remote: " + to.remote + "\r\nHost: " + to.ip + ":" + std::to_string(port) + "\r\nConnection: keep-alive\r\n\r\n");
  });
}

} // namespace td::airplay
