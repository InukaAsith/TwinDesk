// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "stun.h"
#include <arpa/inet.h>
#include <cstring>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>

namespace td::rtc {

Address Address::of(const sockaddr_storage &s) {
  if (s.ss_family == AF_INET6) {
    const auto &x = reinterpret_cast<const sockaddr_in6 &>(s);
    const char *b = reinterpret_cast<const char *>(&x.sin6_addr);
    if (IN6_IS_ADDR_V4MAPPED(&x.sin6_addr)) return {Bytes(b + 12, 4), ntohs(x.sin6_port)};
    return {Bytes(b, 16), ntohs(x.sin6_port)};
  }
  const auto &x = reinterpret_cast<const sockaddr_in &>(s);
  return {Bytes(reinterpret_cast<const char *>(&x.sin_addr), 4), ntohs(x.sin_port)};
}
Address Address::parse(const std::string &ip, int port) {
  char b[16];
  if (port < 1 || port > 65535) return {};
  if (inet_pton(AF_INET, ip.c_str(), b) == 1) return {Bytes(b, 4), uint16_t(port)};
  if (inet_pton(AF_INET6, ip.c_str(), b) == 1) return {Bytes(b, 16), uint16_t(port)};
  return {};
}
socklen_t Address::to(sockaddr_storage &s) const {
  s = {};
  if (v6()) {
    auto &x = reinterpret_cast<sockaddr_in6 &>(s);
    x.sin6_family = AF_INET6, x.sin6_port = htons(port);
    memcpy(&x.sin6_addr, ip.data(), 16);
    return sizeof x;
  }
  auto &x = reinterpret_cast<sockaddr_in &>(s);
  x.sin_family = AF_INET, x.sin_port = htons(port);
  if (ip.size() == 4) memcpy(&x.sin_addr, ip.data(), 4);
  return sizeof x;
}
std::string Address::text() const {
  char b[INET6_ADDRSTRLEN] = "";
  if (!ip.empty()) inet_ntop(v6() ? AF_INET6 : AF_INET, ip.data(), b, sizeof b);
  return b;
}

namespace stun {
namespace {

constexpr uint32_t kCookie = 0x2112a442, kFinger = 0x5354554e;
enum { Username = 0x0006, Integrity = 0x0008, ErrorCode = 0x0009, XorMapped = 0x0020, Priority = 0x0024, UseCandidate = 0x0025, Fingerprint = 0x8028, Controlled = 0x8029, Controlling = 0x802a };

Bytes sign(View b, const std::string &password) {
  unsigned char h[EVP_MAX_MD_SIZE];
  unsigned n = 0;
  HMAC(EVP_sha1(), password.data(), int(password.size()), reinterpret_cast<const unsigned char *>(b.data()), b.size(), h, &n);
  return Bytes(reinterpret_cast<char *>(h), n);
}
void add(Bytes &o, int type, View v) {
  put16(o, unsigned(type)), put16(o, unsigned(v.size())), o.append(v);
  while (o.size() % 4) o += '\0';
}
void length(Bytes &o, size_t n) { set16(o, 2, unsigned(n - 20)); }
Bytes mask(const Address &a, View id) { // XOR-MAPPED-ADDRESS, the same both ways
  Bytes key, o;
  put32(key, kCookie), key.append(id);
  for (size_t k = 0; k < a.ip.size(); k++) o += char(a.ip[k] ^ key[k]);
  return o;
}

} // namespace

uint32_t crc32(View b) {
  uint32_t c = ~0u;
  for (const char x : b) {
    c ^= uint8_t(x);
    for (int k = 0; k < 8; k++) c = c >> 1 ^ (c & 1 ? 0xedb88320u : 0);
  }
  return ~c;
}

bool is(View b) { return b.size() >= 20 && uint8_t(b[0]) < 4 && In{b.substr(4)}.u32() == kCookie; }

bool parse(View b, const std::string &password, Message &m) {
  if (!is(b)) return false;
  In in{b};
  m.type = in.u16();
  if (in.u16() != b.size() - 20 || b.size() % 4) return false;
  in.u32();
  m.id = Bytes(in.take(12));
  bool proved = false;
  while (in.left() >= 4) {
    const size_t at = in.at;
    const int type = in.u16();
    const size_t n = in.u16();
    const View v = in.take(n);
    in.take((4 - n % 4) % 4);
    if (!in.ok) return false;
    if (type == Fingerprint) return proved && n == 4 && in.left() == 0 && In{v}.u32() == (crc32(b.substr(0, at)) ^ kFinger);
    if (proved) continue; // nothing after the signature counts
    In a{v};
    switch (type) {
    case Username: m.username = std::string(v); break;
    case Priority: m.priority = a.u32(); break;
    case UseCandidate: m.useCandidate = true; break;
    case Controlling: m.controlling = a.u64(); break;
    case Controlled: m.controlled = a.u64(); break;
    case ErrorCode: a.u16(), m.error = a.u8() * 100, m.error += a.u8(); break;
    case XorMapped: {
      a.u8();
      const int family = a.u8();
      Address x;
      x.port = uint16_t(a.u16() ^ (kCookie >> 16));
      x.ip = Bytes(a.take(family == 2 ? 16 : 4));
      if (a.ok) x.ip = mask(x, m.id), m.mapped = x;
      break;
    }
    case Integrity: {
      Bytes head(b.substr(0, at));
      length(head, at + 24);
      const Bytes want = sign(head, password);
      if (n != want.size() || CRYPTO_memcmp(want.data(), v.data(), n) != 0) return false;
      proved = true;
      break;
    }
    default:
      if (type < 0x8000) return false; // must be understood
    }
    if (!a.ok) return false;
  }
  return false; // ICE's always end with a fingerprint
}

Bytes build(const Message &m, const std::string &password) {
  Bytes o, v;
  put16(o, unsigned(m.type)), put16(o, 0), put32(o, kCookie), o.append(m.id);
  if (!m.username.empty()) add(o, Username, m.username);
  if (m.error) put16(v, 0), put8(v, unsigned(m.error / 100)), put8(v, unsigned(m.error % 100)), v += "Role Conflict", add(o, ErrorCode, v);
  if (m.mapped) {
    v.clear();
    put8(v, 0), put8(v, m.mapped->v6() ? 2 : 1), put16(v, m.mapped->port ^ (kCookie >> 16));
    add(o, XorMapped, v + mask(*m.mapped, m.id));
  }
  if (m.controlling || m.controlled) v.clear(), put64(v, m.controlling ? *m.controlling : *m.controlled), add(o, m.controlling ? Controlling : Controlled, v);
  if (m.useCandidate) add(o, UseCandidate, {});
  if (m.priority) v.clear(), put32(v, m.priority), add(o, Priority, v);
  length(o, o.size() + 24);
  add(o, Integrity, sign(o, password));
  length(o, o.size() + 8);
  const uint32_t c = crc32(o) ^ kFinger;
  v.clear(), put32(v, c), add(o, Fingerprint, v);
  return o;
}

} // namespace stun
} // namespace td::rtc
