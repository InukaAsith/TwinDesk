// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/protocol.js's crypto, by OpenSSL.
#pragma once
#include <cstdint>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/rand.h>
#include <openssl/sha.h>
#include <stdexcept>
#include <string>
#include <string_view>

namespace td {

inline std::string toHex(std::string_view b) {
  std::string o;
  for (const char c : b) o += "0123456789abcdef"[uint8_t(c) >> 4], o += "0123456789abcdef"[uint8_t(c) & 15];
  return o;
}
inline bool isHex(std::string_view s, size_t n) { // /^[0-9a-f]{n}$/
  return s.size() == n && s.find_first_not_of("0123456789abcdef") == std::string_view::npos;
}
// Buffer.from(s, 'hex'): up to the first pair that isn't.
inline std::string unhex(std::string_view s) {
  const auto digit = [](char c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1; };
  std::string o;
  for (size_t k = 0; k + 1 < s.size(); k += 2) {
    const int a = digit(s[k]), b = digit(s[k + 1]);
    if (a < 0 || b < 0) break;
    o += char(a << 4 | b);
  }
  return o;
}
inline std::string sha256(std::string_view b) {
  unsigned char h[SHA256_DIGEST_LENGTH];
  SHA256(reinterpret_cast<const unsigned char *>(b.data()), b.size(), h);
  return std::string(reinterpret_cast<char *>(h), sizeof h);
}
inline std::string sha256Hex(std::string_view b) { return toHex(sha256(b)); }
inline std::string hmacHex(std::string_view key, std::string_view b) { // HMAC-SHA256
  unsigned char h[EVP_MAX_MD_SIZE];
  unsigned n = 0;
  HMAC(EVP_sha256(), key.data(), int(key.size()), reinterpret_cast<const unsigned char *>(b.data()), b.size(), h, &n);
  return toHex({reinterpret_cast<char *>(h), n});
}
inline std::string randomBytes(int bytes) {
  std::string b(size_t(bytes), 0);
  if (RAND_bytes(reinterpret_cast<unsigned char *>(b.data()), bytes) != 1) throw std::runtime_error("no random numbers"); // never a guessable token
  return b;
}
inline std::string randomHex(int bytes) {
  return toHex(randomBytes(bytes));
}

// Pairing commit for a nonce: sha256(nonce bytes), hex.
inline std::string commitOf(std::string_view nonceHex) { return sha256Hex(unhex(nonceHex)); }

// 6-digit code both sides show: sha256(label || fp bytes || nw bytes || nm bytes), first 4 bytes as uint32 BE, mod 1e6.
inline std::string sasCode(std::string_view fpHex, std::string_view nwHex, std::string_view nmHex) {
  const std::string h = sha256("macshare-sas-v1" + unhex(fpHex) + unhex(nwHex) + unhex(nmHex));
  const uint32_t n = (uint32_t(uint8_t(h[0])) << 24 | uint32_t(uint8_t(h[1])) << 16 | uint32_t(uint8_t(h[2])) << 8 | uint8_t(h[3])) % 1000000;
  const std::string s = std::to_string(n);
  return std::string(6 - s.size(), '0') + s;
}

// Constant-time check of a token against a stored sha256 hex hash.
inline bool tokenMatches(std::string_view token, std::string_view hashHex) {
  const std::string a = sha256(token), b = unhex(hashHex);
  return a.size() == b.size() && CRYPTO_memcmp(a.data(), b.data(), a.size()) == 0;
}

} // namespace td
