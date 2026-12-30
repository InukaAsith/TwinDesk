// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "turn.h"
#include "crypto.h"
#include "routes.h"
#include "web.h"
#include <arpa/inet.h>
#include <cerrno>
#include <fcntl.h>
#include <future>
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <sys/socket.h>
#include <unistd.h>
#include <unordered_map>

namespace td {

namespace {

constexpr uint32_t kCookie = 0x2112a442, kLife = 600;
constexpr size_t kConns = 16, kShared = 64; // at once: on the session's port several devices
constexpr size_t kMax = 1024 * 1024; // answers nobody reads
constexpr size_t kBatch = 16 * 1024;
constexpr int kAuthMs = 15000, kEndMs = 5000;
const char kRealm[] = "twindesk";
enum { Binding = 1, Allocate = 3, Refresh = 4, Permission = 8, ChannelBind = 9, Send = 0x16, Data = 0x17, Success = 0x100, Error = 0x110 };
enum { UserName = 6, Integrity = 8, ErrorCode = 9, Channel = 0xc, Lifetime = 0xd, Peer = 0x12, DataAttr = 0x13, Realm = 0x14, Nonce = 0x15, Relayed = 0x16, Transport = 0x19, Mapped = 0x20 };

size_t pad4(size_t n) { return (n + 3) & ~size_t(3); }
unsigned u16(std::string_view b, size_t at) { return unsigned(uint8_t(b[at]) << 8 | uint8_t(b[at + 1])); }
uint32_t u32(std::string_view b, size_t at) { return uint32_t(u16(b, at)) << 16 | u16(b, at + 2); }
std::string b16(unsigned n) { return {char(n >> 8), char(n)}; }
std::string b32(uint32_t n) { return b16(n >> 16) + b16(n & 0xffff); }
std::string attr(int type, std::string_view v) { return b16(unsigned(type)) + b16(unsigned(v.size())) + std::string(v) + std::string(pad4(v.size()) - v.size(), 0); }
// An address: its number and the port.
uint64_t peerOf(uint32_t ip, unsigned port) { return uint64_t(ip) << 16 | port; }
std::string address(uint64_t p) { return std::string("\0\1", 2) + b16(unsigned(p & 0xffff) ^ (kCookie >> 16)) + b32(uint32_t(p >> 16) ^ kCookie); }
uint32_t number(const std::string &ip) {
  in_addr a{};
  return inet_pton(AF_INET, ip.c_str(), &a) == 1 ? ntohl(a.s_addr) : 0;
}
std::string sha1(const std::string &key, std::string_view a, std::string_view b = {}) {
  std::string all(a), o(20, 0);
  all.append(b);
  unsigned n = 20;
  HMAC(EVP_sha1(), key.data(), int(key.size()), reinterpret_cast<const unsigned char *>(all.data()), all.size(), reinterpret_cast<unsigned char *>(o.data()), &n);
  return o;
}
void nonblocking(int fd) { fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK), fcntl(fd, F_SETFD, FD_CLOEXEC); }

} // namespace

struct Turn::Message {
  int type = 0;
  std::string_view id;
  std::map<int, std::string_view> attrs; // the first of each
  size_t signature = 0; // where it is; 0: none
};

struct Turn::Conn {
  int fd = -1, udp = -1, timer = 0;
  uint32_t host = 0, from = 0;
  unsigned fromPort = 0, relayPort = 0;
  std::string in, out;
  size_t sent = 0;
  bool ending = false, dead = false;
  std::unordered_map<unsigned, uint64_t> channels;
  std::unordered_map<uint64_t, unsigned> peers;
  size_t waiting() const { return out.size() - sent; }
};

Turn::Turn(Loop &loop, Options o) : loop_(loop), o_(std::move(o)), behind_(o_.shared || tailnet::is(o_.host) ? 256 * 1024 : 64 * 1024), nonce_(randomHex(8)), host_(number(o_.host)) {
  const std::string s = std::string(TurnThread::kUser) + ":" + kRealm + ":" + o_.password;
  unsigned char h[EVP_MAX_MD_SIZE];
  unsigned n = 0;
  EVP_Digest(s.data(), s.size(), h, &n, EVP_md5(), nullptr);
  key_.assign(reinterpret_cast<char *>(h), n);
}
Turn::~Turn() {
  if (fd_ >= 0) loop_.unwatch(fd_), ::close(fd_);
  while (!conns_.empty()) gone(*conns_.begin());
}

bool Turn::listen(int port) {
  const int fd = socket(AF_INET, SOCK_STREAM, 0), on = 1;
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(uint16_t(port)), a.sin_addr.s_addr = htonl(host_);
  socklen_t n = sizeof a;
  if (fd >= 0) setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
  if (fd < 0 || bind(fd, reinterpret_cast<sockaddr *>(&a), n) != 0 || ::listen(fd, 64) != 0 || getsockname(fd, reinterpret_cast<sockaddr *>(&a), &n) != 0) {
    error_ = strerror(errno);
    if (fd >= 0) ::close(fd);
    return false;
  }
  nonblocking(fd);
  fd_ = fd, port_ = ntohs(a.sin_port);
  loop_.watch(fd, false, [this](bool, bool) { accept(); });
  return true;
}
void Turn::accept() {
  for (int k = 0; k < 16; k++) {
    const int fd = ::accept(fd_, nullptr, nullptr);
    if (fd < 0) return;
    take(fd);
  }
}

void Turn::take(int fd) {
  sockaddr_in from{}, to{};
  socklen_t a = sizeof from, b = sizeof to;
  const bool v4 = getpeername(fd, reinterpret_cast<sockaddr *>(&from), &a) == 0 && getsockname(fd, reinterpret_cast<sockaddr *>(&to), &b) == 0 && from.sin_family == AF_INET;
  const uint32_t ip = ntohl(from.sin_addr.s_addr);
  const auto fine = [&] { // shared: the password decides
    if (o_.shared) return true;
    return tailnet::is(o_.host) ? ip == host_ || (ip & 0xffc00000) == 0x64400000 : ip == INADDR_LOOPBACK;
  };
  if (!v4 || conns_.size() >= (o_.shared ? kShared : kConns) || !fine()) return void(::close(fd));
  nonblocking(fd);
  const int on = 1;
  setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
  const auto c = std::make_shared<Conn>();
  c->fd = fd, c->from = ip, c->fromPort = ntohs(from.sin_port), c->host = o_.shared ? ntohl(to.sin_addr.s_addr) : host_;
  conns_.insert(c);
  const std::weak_ptr<Conn> weak = c;
  c->timer = loop_.after(kAuthMs, [this, weak] { if (const auto c = weak.lock()) c->timer = 0, gone(c); });
  loop_.watch(fd, false, [this, weak](bool r, bool w) {
    const auto c = weak.lock();
    if (!c) return;
    if (w) flush(*c);
    if (r && !c->dead) read(c);
    if (c->dead) gone(c);
  });
}

void Turn::gone(const ConnPtr &p) {
  const ConnPtr c = p; // p may be the list's own
  if (!conns_.erase(c)) return;
  loop_.cancel(c->timer);
  c->dead = true;
  if (c->udp >= 0) loop_.unwatch(c->udp), ::close(c->udp);
  loop_.unwatch(c->fd), ::close(c->fd);
}

void Turn::leave(Conn &c) {
  for (const auto &p : conns_) if (p.get() == &c) return gone(p);
}

void Turn::read(const ConnPtr &c) {
  char b[65536];
  const ssize_t n = recv(c->fd, b, sizeof b, 0);
  if (n < 0 && (errno == EAGAIN || errno == EINTR)) return;
  if (n <= 0) return void(c->dead = true);
  if (c->ending) return; // it said goodbye
  c->in.append(b, size_t(n));
  if (!frames(c)) c->dead = true;
}

// STUN messages (top bits 00) and channel data (01), each on a multiple of four.
bool Turn::frames(const ConnPtr &c) {
  const std::string_view in = c->in;
  size_t at = 0;
  while (in.size() - at >= 4 && !c->dead && !c->ending) {
    const int kind = uint8_t(in[at]) >> 6;
    if (kind > 1) return false;
    const size_t len = u16(in, at + 2), total = kind ? pad4(4 + len) : 20 + len;
    if (in.size() - at < total) break;
    const std::string_view f = in.substr(at, total);
    at += total;
    if (!kind) {
      if (!stun(*c, f)) return false;
    } else if (const auto x = c->channels.find(u16(f, 0)); x != c->channels.end() && !relay(*c, x->second, f.substr(4, len))) return false;
  }
  c->in.erase(0, at);
  return true;
}

bool Turn::stun(Conn &c, std::string_view raw) {
  if (u32(raw, 4) != kCookie) return true;
  Message m;
  m.type = int(u16(raw, 0)), m.id = raw.substr(8, 12);
  for (size_t o = 20; o + 4 <= raw.size();) {
    const int t = int(u16(raw, o));
    const size_t len = u16(raw, o + 2);
    if (t == Integrity) m.signature = o;
    m.attrs.emplace(t, raw.substr(o + 4, len));
    o += 4 + pad4(len);
  }
  const auto get = [&](int t) { const auto x = m.attrs.find(t); return x == m.attrs.end() ? std::string_view() : x->second; };
  const std::string mapped = attr(Mapped, address(peerOf(c.from, c.fromPort)));
  const std::string_view p = get(Peer);
  const bool known = p.size() >= 8 && p[1] == 1;
  const uint64_t peer = known ? peerOf(u32(p, 4) ^ kCookie, u16(p, 2) ^ (kCookie >> 16)) : 0;
  const bool fine = known && allowed(uint32_t(peer >> 16));

  switch (m.type) {
  case Binding: return write(c, b16(Binding | Success) + b16(unsigned(mapped.size())) + b32(kCookie) + std::string(m.id) + mapped), true;
  case Allocate: {
    if (!authed(c, raw, m)) return true;
    if (c.udp < 0) {
      if (get(Transport).empty() || get(Transport)[0] != 17) return error(c, m, 442, "Unsupported Transport Protocol"), true;
      sockaddr_in a{};
      a.sin_family = AF_INET, a.sin_addr.s_addr = htonl(c.host);
      socklen_t n = sizeof a;
      const int fd = socket(AF_INET, SOCK_DGRAM, 0), room = 1 << 20; // a whole picture may come at once
      if (fd < 0 || bind(fd, reinterpret_cast<sockaddr *>(&a), n) != 0 || getsockname(fd, reinterpret_cast<sockaddr *>(&a), &n) != 0) {
        if (fd >= 0) ::close(fd);
        return error(c, m, 508, "Insufficient Capacity"), true;
      }
      nonblocking(fd);
      setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &room, sizeof room);
      c.udp = fd, c.relayPort = ntohs(a.sin_port);
      loop_.cancel(c.timer);
      c.timer = 0;
      loop_.watch(fd, false, [this, &c](bool, bool) { fromPeers(c); }); // unwatched before c goes
    }
    return ok(c, m, attr(Relayed, address(peerOf(c.host, c.relayPort))) + mapped + attr(Lifetime, b32(kLife))), true;
  }
  case Refresh: {
    if (!authed(c, raw, m)) return true;
    const std::string_view l = get(Lifetime);
    const uint32_t s = l.size() == 4 ? std::min(u32(l, 0), kLife) : kLife;
    ok(c, m, attr(Lifetime, b32(s)));
    if (!s && !c.dead) {
      loop_.cancel(c.timer);
      c.timer = loop_.after(kEndMs, [this, &c] { leave(c); }); // cancelled before c goes
      c.ending = true, flush(c);
    }
    return true;
  }
  case Permission:
    if (authed(c, raw, m)) fine ? ok(c, m, "") : error(c, m, 403, "Forbidden");
    return true;
  case ChannelBind: {
    if (!authed(c, raw, m)) return true;
    const std::string_view ch = get(Channel);
    const unsigned n = ch.size() >= 2 ? u16(ch, 0) : 0;
    if (!fine || n < 0x4000 || n > 0x4fff) return error(c, m, 400, "Bad Request"), true;
    c.channels[n] = peer, c.peers[peer] = n;
    return ok(c, m, ""), true;
  }
  case Send: return !fine || !m.attrs.count(DataAttr) || relay(c, peer, get(DataAttr));
  default:
    if (!(m.type & 0x110)) error(c, m, 400, "Bad Request"); // something we don't do
    return true;
  }
}

// Long-term credentials: the first request gets the realm and nonce; those after it are signed with MD5(user:realm:password).
bool Turn::authed(Conn &c, std::string_view raw, const Message &m) {
  if (m.signature && m.attrs.count(UserName) && raw.size() >= m.signature + 24) {
    const std::string head = std::string(raw.substr(0, 2)) + b16(unsigned(m.signature + 4)); // as long as it is with the signature
    const std::string want = sha1(key_, head, raw.substr(4, m.signature - 4));
    if (CRYPTO_memcmp(want.data(), raw.data() + m.signature + 4, 20) == 0) return true;
  }
  error(c, m, 401, "Unauthorized", attr(Realm, kRealm) + attr(Nonce, nonce_));
  return false;
}

void Turn::error(Conn &c, const Message &m, int code, const char *why, const std::string &extra) {
  const std::string b = attr(ErrorCode, std::string{0, 0, char(code / 100), char(code % 100)} + why) + extra;
  write(c, b16(unsigned(m.type | Error)) + b16(unsigned(b.size())) + b32(kCookie) + std::string(m.id) + b);
}
void Turn::ok(Conn &c, const Message &m, const std::string &attrs) {
  std::string b = b16(unsigned(m.type | Success)) + b16(unsigned(attrs.size() + 24)) + b32(kCookie) + std::string(m.id) + attrs;
  b += attr(Integrity, sha1(key_, b));
  write(c, b);
}
void Turn::write(Conn &c, std::string_view b) {
  c.out.append(b);
  if (c.waiting() > kMax) c.dead = true;
  else flush(c);
}
void Turn::flush(Conn &c) {
  while (c.waiting() && !c.dead) {
    const ssize_t n = send(c.fd, c.out.data() + c.sent, c.waiting(), 0);
    if (n < 0 && errno == EINTR) continue;
    if (n < 0 && errno == EAGAIN) break;
    if (n <= 0) return void(c.dead = true);
    c.sent += size_t(n);
  }
  if (!c.waiting()) c.out.clear(), c.sent = 0;
  else if (c.sent > c.out.size() / 2) c.out.erase(0, c.sent), c.sent = 0;
  if (c.ending && !c.waiting()) shutdown(c.fd, SHUT_WR);
  loop_.want(c.fd, true, c.waiting() > 0);
}

// Only ever to this computer. false: a port there can't be.
bool Turn::relay(Conn &c, uint64_t peer, std::string_view b) {
  if (c.udp < 0 || !allowed(uint32_t(peer >> 16))) return true;
  if (!(peer & 0xffff)) return false;
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(uint16_t(peer & 0xffff)), a.sin_addr.s_addr = htonl(uint32_t(peer >> 16));
  sendto(c.udp, b.data(), b.size(), 0, reinterpret_cast<sockaddr *>(&a), sizeof a);
  return true;
}

void Turn::fromPeers(Conn &c) {
  char b[65536];
  for (int k = 0; k < 64 && !c.dead; k++) {
    sockaddr_in a{};
    socklen_t len = sizeof a;
    const ssize_t n = recvfrom(c.udp, b, sizeof b, 0, reinterpret_cast<sockaddr *>(&a), &len);
    if (n < 0) {
      if (errno == EINTR || errno == ECONNREFUSED) continue; // someone it was sent to isn't there any more
      break;
    }
    if (c.waiting() > behind_ || c.ending) continue; // lost, as on a network
    const uint64_t peer = peerOf(ntohl(a.sin_addr.s_addr), ntohs(a.sin_port));
    const std::string_view data(b, size_t(n));
    const auto x = c.peers.find(peer);
    if (x != c.peers.end()) c.out.append(b16(x->second)).append(b16(unsigned(n))).append(data).append(pad4(size_t(n)) - size_t(n), 0);
    else {
      const std::string m = attr(Peer, address(peer)) + attr(DataAttr, data);
      if (m.size() > 0xffff) continue;
      c.out.append(b16(Data)).append(b16(unsigned(m.size()))).append(b32(kCookie)).append(unhex(randomHex(12))).append(m);
    }
    if (c.waiting() >= kBatch) flush(c);
  }
  if (!c.dead) flush(c);
  if (c.dead) leave(c);
}

// Both ends have their relay on this computer, so nothing goes to another one.
bool Turn::allowed(uint32_t ip) {
  if (!o_.shared) return ip == host_;
  const int64_t now = loop_.now();
  if (own_.empty() || now - ownAt_ > 5000 || now < ownAt_) {
    ownAt_ = now, own_.clear();
    ifaddrs *l = nullptr;
    if (getifaddrs(&l) == 0) {
      for (const ifaddrs *x = l; x; x = x->ifa_next) if (x->ifa_addr && x->ifa_addr->sa_family == AF_INET && (x->ifa_flags & IFF_UP) && !(x->ifa_flags & IFF_LOOPBACK)) own_.insert(ntohl(reinterpret_cast<const sockaddr_in *>(x->ifa_addr)->sin_addr.s_addr));
      freeifaddrs(l);
    }
  }
  return own_.count(ip) > 0;
}

// ---- its thread ----

TurnThread::TurnThread(bool shared, const std::string &host)
    : host_(host), password_(randomHex(16)), turn_(loop_, {host, password_, shared}), thread_([this] { loop_.run(); }) {}
TurnThread::~TurnThread() {
  loop_.stop();
  thread_.join();
}
bool TurnThread::listen(int port) {
  std::promise<bool> done;
  loop_.post([&] { done.set_value(turn_.listen(port)); });
  const bool ok = done.get_future().get();
  port_ = turn_.port(), error_ = turn_.error();
  return ok;
}
void TurnThread::take(int fd) { loop_.post([this, fd] { turn_.take(fd); }); }

Json TurnThread::ice(const std::string &address, int port, const std::string &password) {
  const std::string at = address.find(':') == std::string::npos ? address : "[" + address + "]";
  return Json{{"iceServers", Json::List{Json{{"urls", "turn:" + at + ":" + std::to_string(port) + "?transport=tcp"}, {"username", kUser}, {"credential", password}}}}, {"iceTransportPolicy", "relay"}};
}

} // namespace td
