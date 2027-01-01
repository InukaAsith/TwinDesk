// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "tetherrelay.h"
#include "net.h"
#include <algorithm>
#include <utility>
#include <vector>
#ifdef _WIN32
#include <iphlpapi.h>
#else
#include <fstream>
#include <sstream>
#endif

namespace td {

namespace {
constexpr size_t kMaxSeg = Relay::kMtu - 40;
constexpr int kWindow = 65535;
constexpr size_t kSockHigh = 512 * 1024; // the phone's data waiting for a slow socket: the window closes past this
constexpr int64_t kUdpIdleMs = 60000, kTcpIdleMs = 30 * 60000;
constexpr int kConnectMs = 20000, kSweepMs = 10000;
constexpr size_t kMostFlows = 2048; // the oldest UDP flow goes first, then new TCP connections are refused
enum { Fin = 1, Syn = 2, Rst = 4, Psh = 8, Ack = 16 };

uint16_t u16(std::string_view p, size_t at) { return uint16_t(uint8_t(p[at]) << 8 | uint8_t(p[at + 1])); }
uint32_t u32(std::string_view p, size_t at) { return uint32_t(u16(p, at)) << 16 | u16(p, at + 2); }
void put16(std::string &p, size_t at, uint32_t v) { p[at] = char(v >> 8), p[at + 1] = char(v); }
void put32(std::string &p, size_t at, uint32_t v) { put16(p, at, v >> 16), put16(p, at + 2, v & 0xffff); }

uint64_t sum(std::string_view p, size_t at, size_t end) {
  uint64_t s = 0;
  for (; at + 1 < end; at += 2) s += u16(p, at);
  if (at < end) s += uint32_t(uint8_t(p[at])) << 8;
  return s;
}
uint16_t fold(uint64_t s) {
  while (s > 0xffff) s = (s & 0xffff) + (s >> 16);
  return uint16_t(~s);
}

// A packet from the far end to the phone's app, with room for `size` bytes of TCP or UDP.
std::string packet(int proto, uint32_t from, uint32_t to, size_t size) {
  std::string p(20 + size, '\0');
  p[0] = 0x45, p[6] = 0x40 /* don't fragment */, p[8] = 64, p[9] = char(proto);
  put16(p, 2, uint32_t(p.size()));
  put32(p, 12, from), put32(p, 16, to);
  put16(p, 10, fold(sum(p, 0, 20)));
  return p;
}
std::string sealed(std::string p, size_t at) { // with the pseudo-header: addresses, protocol, length
  uint16_t c = fold(sum(p, 12, 20) + uint8_t(p[9]) + p.size() - 20 + sum(p, 20, p.size()));
  if (p[9] == 17 && !c) c = 0xffff;
  put16(p, 20 + at, c);
  return p;
}
std::string address(uint32_t ip) { return std::to_string(ip >> 24) + "." + std::to_string(ip >> 16 & 255) + "." + std::to_string(ip >> 8 & 255) + "." + std::to_string(ip & 255); }

size_t synMss(std::string_view p, size_t at, size_t end) { // 536 when it says none
  while (at < end) {
    const int kind = uint8_t(p[at]);
    if (!kind) break;
    if (kind == 1) {
      at++;
      continue;
    }
    const size_t n = at + 1 < p.size() ? uint8_t(p[at + 1]) : 0;
    if (n < 2) break;
    if (kind == 2 && n == 4 && at + 4 <= end) return u16(p, at + 2);
    at += n;
  }
  return 536;
}
bool before(uint32_t a, uint32_t b) { return int32_t(a - b) < 0; }
const std::string kMssOpt = {2, 4, char(kMaxSeg >> 8), char(kMaxSeg & 255)};
} // namespace

Relay::Relay(Clock &clock, Sockets &net, Hooks h) : clock_(clock), net_(net), h_(std::move(h)) {
  timer_ = clock_.after(kSweepMs, [this] { sweep(); });
}
Relay::~Relay() {
  clock_.cancel(timer_);
  std::vector<C> l;
  for (const auto &x : tcp_) l.push_back(x.second);
  std::sort(l.begin(), l.end(), [](const C &a, const C &b) { return a->n < b->n; });
  for (const auto &c : l) end(c, false);
}

void Relay::feed(std::string_view p) {
  if (p.size() < 20 || uint8_t(p[0]) >> 4 != 4) return;
  const size_t head = (p[0] & 15) * 4u, total = std::min<size_t>(u16(p, 2), p.size());
  if (head < 20 || total < head) return;
  if (u16(p, 6) & 0x3fff) return; // a fragment: the phone's MTU is ours, so none come
  counts->up += total;
  Key k;
  k.src = u32(p, 12), k.dst = u32(p, 16);
  if (p[9] == 6) tcp(p, head, total, k);
  else if (p[9] == 17) udp(p, head, total, k);
}

void Relay::out(std::string p) {
  counts->down += p.size();
  h_.write(std::move(p));
}

// ---- UDP ----

void Relay::udp(std::string_view p, size_t off, size_t end, const Key &from) {
  if (end - off < 8) return;
  Key k = from;
  k.sport = u16(p, off), k.dport = u16(p, off + 2);
  const size_t to = std::min<size_t>(end, off + u16(p, off + 4));
  auto x = udp_.find(k);
  if (x == udp_.end()) {
    if (udp_.size() + tcp_.size() >= kMostFlows) dropOldest();
    Flow f;
    f.sock = net_.udp();
    if (!f.sock) return;
    f.n = ++n_;
    f.sock->onData = [this, k](std::string_view d) {
      if (d.size() > 65535 - 28) return;
      const auto x = udp_.find(k);
      if (x == udp_.end()) return;
      x->second.last = clock_.now();
      std::string p = packet(17, k.dst, k.src, 8 + d.size());
      put16(p, 20, k.dport), put16(p, 22, k.sport), put16(p, 24, uint32_t(8 + d.size()));
      std::copy(d.begin(), d.end(), p.begin() + 28);
      out(sealed(std::move(p), 6));
    };
    x = udp_.emplace(k, std::move(f)).first;
    count();
  }
  x->second.last = clock_.now();
  const bool dns = k.dport == 53 && address(k.dst) == kDns;
  x->second.sock->send(dns ? h_.dns() : address(k.dst), dns ? h_.dnsPort : k.dport, to > off + 8 ? std::string(p.substr(off + 8, to - off - 8)) : "");
}

void Relay::dropOldest() {
  const auto x = std::min_element(udp_.begin(), udp_.end(), [](const auto &a, const auto &b) { return std::tie(a.second.last, a.second.n) < std::tie(b.second.last, b.second.n); });
  if (x != udp_.end()) udp_.erase(x), count();
}

// ---- TCP ----

int Relay::window(const Conn &c) const {
  const size_t queued = c.sock ? c.sock->waiting() : 0, free = kSockHigh - size_t(kWindow);
  return queued <= free ? kWindow : int(std::max<int64_t>(0, kWindow - int64_t(queued - free)));
}
void Relay::send(Conn &c, int flags, uint32_t seq, uint32_t ack, std::string_view opts, std::string_view data) {
  c.lastWindow = window(c);
  std::string p = packet(6, c.key.dst, c.key.src, 20 + opts.size() + data.size());
  put16(p, 20, c.key.dport), put16(p, 22, c.key.sport); // from the far end to the phone's app
  put32(p, 24, seq), put32(p, 28, ack);
  p[32] = char((20 + opts.size()) / 4 << 4), p[33] = char(flags);
  put16(p, 34, uint32_t(c.lastWindow));
  std::copy(opts.begin(), opts.end(), p.begin() + 40);
  std::copy(data.begin(), data.end(), p.begin() + 40 + ptrdiff_t(opts.size()));
  out(sealed(std::move(p), 16));
}
void Relay::ack(Conn &c, bool onlyIfOpened) {
  if (!c.live || c.state == Conn::Connecting || (onlyIfOpened && window(c) <= c.lastWindow)) return;
  send(c, Ack, c.next, c.theirs);
}

void Relay::tcp(std::string_view p, size_t off, size_t to, const Key &from) {
  if (to - off < 20) return;
  Key k = from;
  k.sport = u16(p, off), k.dport = u16(p, off + 2);
  const uint32_t seq = u32(p, off + 4), acked = u32(p, off + 8);
  const size_t head = size_t(uint8_t(p[off + 12]) >> 4) * 4;
  const int flags = uint8_t(p[off + 13]), win = u16(p, off + 14);
  if (head < 20 || off + head > to) return;
  const std::string_view data = p.substr(off + head, to - off - head);
  const auto x = tcp_.find(k);
  if (x == tcp_.end()) {
    if (flags & Rst) return;
    const auto refuse = [&](int f, uint32_t s, uint32_t a) {
      std::string o = packet(6, k.dst, k.src, 20);
      put16(o, 20, k.dport), put16(o, 22, k.sport), put32(o, 24, s), put32(o, 28, a);
      o[32] = 5 << 4, o[33] = char(f);
      out(sealed(std::move(o), 16));
    };
    if (!(flags & Syn) || (flags & Ack)) { // nothing open for it
      if (flags & Ack) return refuse(Rst, acked, 0);
      return refuse(Rst | Ack, 0, seq + uint32_t(data.size()) + (flags & Fin ? 1 : 0));
    }
    if (udp_.size() + tcp_.size() >= kMostFlows) dropOldest();
    if (udp_.size() + tcp_.size() >= kMostFlows) return refuse(Rst | Ack, 0, seq + 1);
    return open(k, seq, win, synMss(p, off + 20, off + head));
  }
  const C keep = x->second;
  Conn &c = *keep;
  c.last = clock_.now();
  if (flags & Rst) return end(keep, false);
  if (flags & Syn) { // again, sent before the SYN-ACK came: answered once connected
    if (c.state == Conn::Acked) send(c, Syn | Ack, c.iss, c.theirs, kMssOpt);
    return;
  }
  if (!(flags & Ack)) return;

  // What the phone has of ours.
  if (c.state == Conn::Acked && acked == c.iss + 1) c.state = Conn::Open;
  if (!before(c.next, acked) && before(c.una, acked)) c.una = acked;
  c.window = win;
  if (c.finSent && acked == c.next) c.finAcked = true;

  // The phone's data, only in order: nothing gets lost on the way, so anything else is a repeat.
  if (!data.empty() || (flags & Fin)) {
    if (seq == c.theirs) {
      if (!data.empty() && !c.finIn) {
        c.theirs += uint32_t(data.size());
        if (!c.sockEnded) c.sock->write(std::string(data));
      }
      if ((flags & Fin) && !c.finIn) {
        c.finIn = true, c.theirs++;
        if (!c.sockEnded) c.sockEnded = true, c.sock->end();
      }
    }
    ack(c);
  }
  pump(c);
  if (c.finIn && c.finAcked) end(keep, false);
}

void Relay::open(const Key &k, uint32_t seq, int win, size_t mss) {
  const C c = std::make_shared<Conn>();
  c->key = k, c->n = ++n_;
  c->iss = c->una = h_.random(), c->next = c->iss + 1, c->theirs = seq + 1;
  c->window = win, c->mss = std::max<size_t>(64, std::min(mss, kMaxSeg)), c->last = clock_.now(), c->lastWindow = kWindow;
  tcp_[k] = c;
  count();
  c->sock = net_.tcp(address(k.dst), k.dport);
  const std::weak_ptr<Conn> me = c;
  const auto refused = [this](const C &c) { // the phone's app hears it at once
    std::string o = packet(6, c->key.dst, c->key.src, 20);
    put16(o, 20, c->key.dport), put16(o, 22, c->key.sport), put32(o, 28, c->theirs);
    o[32] = 5 << 4, o[33] = Rst | Ack;
    out(sealed(std::move(o), 16));
    forget(c);
  };
  c->timer = clock_.after(kConnectMs, [me, refused] {
    if (const C c = me.lock()) c->timer = 0, c->sock->destroy(), refused(c);
  });
  c->sock->onOpen = [this, me] {
    const C c = me.lock();
    if (!c || !c->live) return;
    clock_.cancel(std::exchange(c->timer, 0));
    c->state = Conn::Acked;
    send(*c, Syn | Ack, c->iss, c->theirs, kMssOpt);
  };
  c->sock->onData = [this, me](std::string_view d) {
    const C c = me.lock();
    if (!c || !c->live) return;
    c->pending.emplace_back(d), c->waiting += d.size();
    c->last = clock_.now();
    pump(*c);
  };
  c->sock->onDrain = [this, me] { if (const C c = me.lock()) ack(*c, true); }; // the window opens again
  c->sock->onEnd = [this, me] {
    if (const C c = me.lock()) c->farEnded = true, pump(*c);
  };
  c->sock->onClose = [this, me, refused](const std::string &) {
    const C c = me.lock();
    if (!c || !c->live) return;
    if (c->state == Conn::Connecting) return refused(c);
    if (!c->farEnded) return send(*c, Rst | Ack, c->next, c->theirs), forget(c);
    pump(*c);
  };
}

// The socket's data to the phone while its window has room; then FIN once everything is out.
void Relay::pump(Conn &c) {
  if (!c.live || c.state != Conn::Open) return; // the phone's ACK of our SYN first
  while (c.waiting) {
    const int64_t room = c.window - int64_t(uint32_t(c.next - c.una));
    if (room <= 0) break;
    const size_t n = std::min({size_t(room), c.mss, c.waiting});
    std::string joined;
    std::string_view piece;
    if (c.pending.front().size() - c.at >= n) piece = std::string_view(c.pending.front()).substr(c.at, n);
    else {
      size_t at = c.at;
      for (const auto &b : c.pending) {
        joined.append(b, at, n - joined.size());
        at = 0;
        if (joined.size() == n) break;
      }
      piece = joined;
    }
    send(c, Ack | Psh, c.next, c.theirs, {}, piece);
    c.next += uint32_t(n), c.waiting -= n;
    for (size_t left = n; left;) {
      const size_t k = std::min(left, c.pending.front().size() - c.at);
      left -= k, c.at += k;
      if (c.at == c.pending.front().size()) c.pending.pop_front(), c.at = 0;
    }
  }
  if (const bool full = c.waiting > size_t(kWindow); full != c.paused) c.paused = full, c.sock->pause(full);
  if (c.farEnded && !c.waiting && !c.finSent) {
    c.finSent = true;
    send(c, Fin | Ack, c.next, c.theirs);
    c.next++;
  }
}

void Relay::forget(const C &c) {
  c->live = false;
  clock_.cancel(std::exchange(c->timer, 0));
  tcp_.erase(c->key);
  count();
}
void Relay::end(const C &c, bool reset) {
  if (!c->live) return;
  forget(c);
  if (reset) send(*c, Rst | Ack, c->next, c->theirs);
  c->sock->destroy();
}

void Relay::sweep() {
  timer_ = clock_.after(kSweepMs, [this] { sweep(); });
  const int64_t now = clock_.now();
  for (auto x = udp_.begin(); x != udp_.end();) x = now - x->second.last > kUdpIdleMs ? udp_.erase(x) : std::next(x);
  std::vector<C> l;
  for (const auto &x : tcp_) l.push_back(x.second);
  std::sort(l.begin(), l.end(), [](const C &a, const C &b) { return a->n < b->n; });
  for (const auto &c : l) {
    if (now - c->last > kTcpIdleMs) end(c, true);
    else if (c->finSent && c->finIn && now - c->last > 60000) end(c, false);
  }
  count();
}

// ---- the stream ----

bool IpPackets::push(std::string_view b) {
  if (!buf_.empty()) buf_.append(b), b = buf_;
  size_t at = 0;
  while (b.size() - at >= 20) {
    if (uint8_t(b[at]) >> 4 != 4) return false;
    const size_t n = u16(b, at + 2);
    if (n < 20 || n > Relay::kMtu) return false;
    if (b.size() - at < n) break;
    fn_(b.substr(at, n));
    at += n;
  }
  buf_ = std::string(b.substr(at));
  return true;
}

// ---- this computer's DNS ----

std::string systemDns() {
  const auto good = [](const std::string &s) {
    in_addr a;
    return inet_pton(AF_INET, s.c_str(), &a) == 1 && s.compare(0, 4, "127.") != 0 && s != "0.0.0.0";
  };
#ifdef _WIN32
  std::vector<char> room(16 * 1024);
  ULONG n = ULONG(room.size());
  DWORD r = GetNetworkParams(reinterpret_cast<FIXED_INFO *>(room.data()), &n);
  if (r == ERROR_BUFFER_OVERFLOW) room.resize(n), r = GetNetworkParams(reinterpret_cast<FIXED_INFO *>(room.data()), &n);
  if (r == NO_ERROR)
    for (const IP_ADDR_STRING *a = &reinterpret_cast<const FIXED_INFO *>(room.data())->DnsServerList; a; a = a->Next)
      if (good(a->IpAddress.String)) return a->IpAddress.String;
#else
  std::ifstream f("/etc/resolv.conf");
  for (std::string line; std::getline(f, line);) {
    std::istringstream l(line);
    std::string word, ip;
    if (l >> word >> ip && word == "nameserver" && good(ip)) return ip;
  }
#endif
  return "1.1.1.1";
}

} // namespace td
