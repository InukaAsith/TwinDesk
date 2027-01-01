// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "relay.h"
#include "../engine/crypto.h"
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>

namespace td::rtc {
namespace {

constexpr uint32_t kCookie = 0x2112a442;
constexpr size_t kBehind = 256 * 1024, kWaits = 16, kChannels = 128, kAsked = 512;
constexpr int kRenew = 240000; // ms: what we have there lasts five minutes at least
enum { Allocate = 3, Refresh = 4, ChannelBind = 9, Data = 0x17, Success = 0x100, Error = 0x110 };
enum { UserName = 6, Integrity = 8, ErrorCode = 9, Number = 0xc, Peer = 0x12, DataAttr = 0x13, Realm = 0x14, Nonce = 0x15, Relayed = 0x16, Transport = 0x19 };

size_t pad4(size_t n) { return (n + 3) & ~size_t(3); }
void add(Bytes &o, int type, View v) {
  put16(o, unsigned(type)), put16(o, unsigned(v.size())), o.append(v);
  o.resize(pad4(o.size()));
}
Bytes sha1(const Bytes &key, View b) {
  unsigned char h[EVP_MAX_MD_SIZE];
  unsigned n = 0;
  HMAC(EVP_sha1(), key.data(), int(key.size()), reinterpret_cast<const unsigned char *>(b.data()), b.size(), h, &n);
  return Bytes(reinterpret_cast<char *>(h), n);
}
// XOR-PEER-ADDRESS and XOR-RELAYED-ADDRESS, of IPv4 or IPv6.
Bytes mask(Bytes ip, View id) {
  Bytes key;
  put32(key, kCookie), key.append(id);
  for (size_t k = 0; k < ip.size(); k++) ip[k] = char(ip[k] ^ key[k]);
  return ip;
}
Bytes address(const Address &a, View id) {
  Bytes o;
  put8(o, 0), put8(o, a.v6() ? 2 : 1), put16(o, a.port ^ (kCookie >> 16));
  return o + mask(a.ip, id);
}
Address address(View v, View id) {
  In in{v};
  in.u8();
  const int family = in.u8();
  Address a;
  a.port = uint16_t(in.u16() ^ (kCookie >> 16));
  a.ip = mask(Bytes(in.take(family == 2 ? 16 : 4)), id);
  return in.ok ? a : Address{};
}

} // namespace

Ice Ice::parse(const Json &j) {
  Ice o;
  o.only = j["iceTransportPolicy"].is("relay");
  if (j["iceServers"].kind() != Json::Array) return o;
  for (const Json &s : j["iceServers"].list()) {
    std::vector<std::string> urls;
    if (s["urls"].kind() == Json::Array) for (const Json &u : s["urls"].list()) urls.push_back(u.s());
    else urls.push_back(s["urls"].s());
    for (const std::string &u : urls) { // turn:1.2.3.4:5678?transport=tcp, turn:[::1]:5678?transport=tcp
      const size_t q = u.find('?');
      if (u.compare(0, 5, "turn:") != 0 || q == std::string::npos || u.substr(q) != "?transport=tcp") continue;
      std::string at = u.substr(5, q - 5);
      const size_t colon = at.rfind(':');
      if (colon == std::string::npos || colon + 1 == at.size() || at.size() - colon > 6 || at.find_first_not_of("0123456789", colon + 1) != std::string::npos) continue;
      const int port = atoi(at.c_str() + colon + 1);
      at.resize(colon);
      if (at.size() > 2 && at.front() == '[' && at.back() == ']') at = at.substr(1, at.size() - 2);
      const Address a = Address::parse(at, port);
      if (!a.ip.empty() && o.relays.size() < 4) o.relays.push_back({a, s["username"].s(), s["credential"].s()});
    }
  }
  return o;
}

std::shared_ptr<Relay> Relay::make(Loop &loop, const Ice::Server &s) { return std::shared_ptr<Relay>(new Relay(loop, s)); }

bool Relay::start() {
  sockaddr_storage a;
  const socklen_t n = server_.at.to(a);
  fd_ = net::socket(server_.at.v6() ? AF_INET6 : AF_INET, SOCK_STREAM);
  if (fd_ < 0) return false;
  net::nonblock(fd_);
  net::set(fd_, IPPROTO_TCP, TCP_NODELAY);
  if (net::connect(fd_, reinterpret_cast<sockaddr *>(&a), n) != 0 && !net::pending(net::error())) return close(), false;
  loop_.watch(fd_, true, [me = weak_from_this()](bool r, bool w) {
    const auto p = me.lock();
    if (!p || p->fd_ < 0) return;
    if (p->connecting_) {
      if (net::failed(p->fd_)) return p->close();
      p->connecting_ = false;
    }
    if (w) p->flush();
    if (r && p->fd_ >= 0) p->read();
  });
  Bytes t;
  add(t, Transport, View("\x11\0\0\0", 4)); // UDP on its other side
  ask(Allocate, t);
  return true;
}

void Relay::close() {
  loop_.cancel(timer_), timer_ = 0;
  if (fd_ < 0) return;
  loop_.unwatch(fd_), net::close(fd_);
  fd_ = -1;
}

// A request, signed once we've been told how.
void Relay::ask(int type, const Bytes &attrs, const Address &about) {
  if (asked_.size() >= kAsked) return;
  const Bytes id = unhex(randomHex(12));
  Bytes o;
  put16(o, unsigned(type)), put16(o, 0), put32(o, kCookie), o += id, o += attrs;
  if (type == ChannelBind) add(o, Peer, address(about, id));
  if (!key_.empty()) {
    add(o, UserName, server_.user), add(o, Realm, realm_), add(o, Nonce, nonce_);
    set16(o, 2, unsigned(o.size() + 24 - 20));
    add(o, Integrity, sha1(key_, o));
  } else set16(o, 2, unsigned(o.size() - 20));
  asked_[id] = {type, attrs, about, !key_.empty()};
  out_ += o;
  if (!connecting_) flush();
}

void Relay::bind(const Address &peer, int number) {
  Bytes a;
  put16(a, unsigned(number)), put16(a, 0);
  Bytes o;
  add(o, Number, a);
  ask(ChannelBind, o, peer);
}

void Relay::send(const Address &to, View b) {
  if (!ready_ || fd_ < 0) return;
  auto x = channels_.find(to);
  if (x == channels_.end()) {
    if (channels_.size() >= kChannels) return;
    x = channels_.emplace(to, Channel{}).first;
    x->second.number = 0x4000 + int(channels_.size()) - 1;
    numbers_[x->second.number] = to;
    bind(to, x->second.number);
    if (fd_ < 0) return;
  }
  Channel &c = x->second;
  if (c.bound) data(c, b), flush();
  else if (!c.no && c.waits.size() < kWaits) c.waits.emplace_back(b);
}
void Relay::data(const Channel &c, View b) {
  if (b.size() > 0xfff0 || out_.size() - sent_ > kBehind) return;
  put16(out_, unsigned(c.number)), put16(out_, unsigned(b.size())), out_.append(b);
  out_.append(pad4(b.size()) - b.size(), '\0');
}

void Relay::flush() {
  while (fd_ >= 0 && !connecting_ && sent_ < out_.size()) {
    const ssize_t n = net::send(fd_, out_.data() + sent_, out_.size() - sent_);
    if (n < 0 && net::error() == EINTR) continue;
    if (n < 0 && net::again(net::error())) break;
    if (n <= 0) return close();
    sent_ += size_t(n);
  }
  if (fd_ < 0) return;
  if (sent_ == out_.size()) out_.clear(), sent_ = 0;
  else if (sent_ > out_.size() / 2) out_.erase(0, sent_), sent_ = 0;
  loop_.want(fd_, true, !out_.empty());
}

void Relay::read() {
  char b[65536];
  for (int k = 0; k < 16; k++) {
    const ssize_t n = net::recv(fd_, b, sizeof b);
    if (n < 0 && net::again(net::error())) break;
    if (n <= 0) return close();
    in_.append(b, size_t(n));
    if (size_t(n) < sizeof b) break;
  }
  // STUN messages (top bits 00) and channel data (01), each on a multiple of four.
  const Bytes in = std::move(in_);
  in_.clear();
  size_t at = 0;
  while (fd_ >= 0 && in.size() - at >= 4) {
    const View v = View(in).substr(at);
    const int kind = uint8_t(v[0]) >> 6, first = uint8_t(v[0]) << 8 | uint8_t(v[1]);
    const size_t len = size_t(uint8_t(v[2]) << 8 | uint8_t(v[3])), total = kind ? pad4(4 + len) : 20 + len;
    if (kind > 1) return close();
    if (v.size() < total) break;
    at += total;
    if (!kind) {
      if (!answer(v.substr(0, total))) return close();
    } else if (const auto x = numbers_.find(first); x != numbers_.end() && onPacket) onPacket(x->second, v.substr(4, len));
  }
  if (fd_ >= 0) in_ = in.substr(at);
}

bool Relay::answer(View b) {
  In in{b};
  const int type = in.u16();
  in.u16();
  if (in.u32() != kCookie) return false;
  const View id = in.take(12);
  std::map<int, View> a; // the first of each
  size_t signature = 0;
  while (in.left() >= 4) {
    const size_t at = in.at;
    const int t = in.u16();
    const size_t n = in.u16();
    const View v = in.take(n);
    in.take(std::min(in.left(), pad4(n) - n));
    if (!in.ok) return false;
    if (t == Integrity && !signature) signature = at;
    a.emplace(t, v);
  }
  const auto get = [&](int t) { const auto x = a.find(t); return x == a.end() ? View() : x->second; };
  if (type == Data) { // from one without a channel yet
    const Address from = address(get(Peer), id);
    if (!from.ip.empty() && a.count(DataAttr) && onPacket) onPacket(from, get(DataAttr));
    return true;
  }
  const auto x = asked_.find(Bytes(id));
  if (x == asked_.end()) return true;
  const Asked q = x->second;
  asked_.erase(x);
  if (type == (q.type | Error)) {
    const View e = get(ErrorCode);
    const int code = e.size() >= 4 ? (e[2] & 7) * 100 + uint8_t(e[3]) : 0;
    if ((code == 401 && !q.again) || code == 438) { // who are you; or the nonce is an old one
      nonce_ = Bytes(get(Nonce));
      if (!get(Realm).empty()) realm_ = Bytes(get(Realm));
      const std::string s = server_.user + ":" + realm_ + ":" + server_.password;
      unsigned char h[EVP_MAX_MD_SIZE];
      unsigned n = 0;
      if (!EVP_Digest(s.data(), s.size(), h, &n, EVP_md5(), nullptr)) return false;
      key_.assign(reinterpret_cast<char *>(h), n);
      ask(q.type, q.attrs, q.about);
      return true;
    }
    if (q.type == ChannelBind) {
      if (const auto c = channels_.find(q.about); c != channels_.end()) c->second.no = true, c->second.waits.clear(); // not there: another way
      return true;
    }
    return false;
  }
  if (type != (q.type | Success)) return true;
  if (!signature) return true; // anyone's
  Bytes head(b.substr(0, signature));
  set16(head, 2, unsigned(signature + 24 - 20));
  const Bytes want = sha1(key_, head);
  if (get(Integrity).size() != 20 || CRYPTO_memcmp(want.data(), get(Integrity).data(), 20) != 0) return true;
  if (q.type == Allocate && !ready_) {
    const Address at = address(get(Relayed), id);
    if (at.ip.empty() || !at.port) return false;
    ready_ = true;
    renew();
    if (onReady) onReady(at);
  } else if (q.type == ChannelBind) {
    const auto c = channels_.find(q.about);
    if (c == channels_.end()) return true;
    c->second.bound = true;
    for (const Bytes &w : c->second.waits) data(c->second, w);
    c->second.waits.clear();
    flush();
  }
  return true;
}

void Relay::renew() {
  timer_ = loop_.after(kRenew, [me = weak_from_this()] {
    const auto p = me.lock();
    if (!p || p->fd_ < 0) return;
    p->ask(Refresh, {});
    for (const auto &c : p->channels_) if (c.second.bound && p->fd_ >= 0) p->bind(c.first, c.second.number);
    if (p->fd_ >= 0) p->renew();
  });
}

} // namespace td::rtc
