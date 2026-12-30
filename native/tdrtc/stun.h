// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// STUN as ICE uses it (RFC 8489, RFC 8445): a question and its answer, signed with the session's password.
#pragma once
#include "bytes.h"
#include <netinet/in.h>
#include <optional>
#include <sys/socket.h>

namespace td::rtc {

struct Address {
  Bytes ip; // 4 or 16 bytes
  uint16_t port = 0;
  bool operator==(const Address &o) const { return ip == o.ip && port == o.port; }
  bool operator<(const Address &o) const { return ip != o.ip ? ip < o.ip : port < o.port; }
  static Address of(const sockaddr_storage &s);
  static Address parse(const std::string &ip, int port); // an empty ip: not an address
  socklen_t to(sockaddr_storage &s) const;
  std::string text() const;
  bool v6() const { return ip.size() == 16; }
};

namespace stun {

enum { Request = 0x0001, Success = 0x0101, Error = 0x0111, Indication = 0x0011 };

struct Message {
  int type = 0;
  Bytes id; // 12 bytes
  std::string username;
  uint32_t priority = 0;
  bool useCandidate = false;
  std::optional<uint64_t> controlling, controlled;
  std::optional<Address> mapped;
  int error = 0;
};

bool is(View b); // could this be STUN?
// Read only when its signature is `password`'s and its fingerprint is right.
bool parse(View b, const std::string &password, Message &m);
Bytes build(const Message &m, const std::string &password);
uint32_t crc32(View b);

} // namespace stun
} // namespace td::rtc
