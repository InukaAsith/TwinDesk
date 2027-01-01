// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "srtp.h"
#include <cstring>
#include <openssl/crypto.h>
#include <openssl/hmac.h>

namespace td::rtc {
namespace {

constexpr size_t kTag = 10, kGcmTag = 16, kStreams = 64; // streams: a peer can't make us remember more
const unsigned char *u(const char *b) { return reinterpret_cast<const unsigned char *>(b); }
unsigned char *u(char *b) { return reinterpret_cast<unsigned char *>(b); }

} // namespace

bool Srtp::Seen::old(uint64_t n) const {
  if (!any || n > top) return false;
  return top - n >= 1024 || (bits[n / 64 % 16] >> (n % 64) & 1);
}
void Srtp::Seen::add(uint64_t n) {
  if (!any || n > top) {
    if (!any || n - top >= 1024) memset(bits, 0, sizeof bits);
    else for (uint64_t k = top + 1; k < n; k++) bits[k / 64 % 16] &= ~(1ull << k % 64);
    top = n, any = true;
  }
  bits[n / 64 % 16] |= 1ull << n % 64;
}

Srtp::Srtp(Kind kind, View key, View salt) : kind_(kind), key_(key), salt_(salt) {
  const EVP_CIPHER *const how = kind == Gcm ? EVP_aes_128_gcm() : EVP_aes_128_ctr();
  const auto cipher = [&](int label) {
    Cipher c(EVP_CIPHER_CTX_new());
    const Bytes k = derive(label, 16);
    EVP_EncryptInit_ex(c.get(), how, nullptr, u(k.data()), nullptr);
    return c;
  };
  rtp_ = cipher(0), rtcp_ = cipher(3);
  rtpSalt_ = derive(2, saltSize(kind)), rtcpSalt_ = derive(5, saltSize(kind));
  if (kind == CmSha1) rtpAuth_ = derive(1, 20), rtcpAuth_ = derive(4, 20);
}

// RFC 3711 4.3: the keys of this session, out of the one DTLS gave.
Bytes Srtp::derive(int label, size_t n) const {
  Bytes iv = salt_;
  iv.resize(16);
  iv[7] = char(iv[7] ^ label);
  const Cipher c(EVP_CIPHER_CTX_new());
  Bytes o(n, 0);
  int len = 0;
  EVP_EncryptInit_ex(c.get(), EVP_aes_128_ctr(), nullptr, u(key_.data()), u(iv.data()));
  EVP_EncryptUpdate(c.get(), u(o.data()), &len, u(o.data()), int(n));
  return o;
}

bool Srtp::ctr(const Cipher &c, View salt, uint32_t ssrc, uint64_t index, char *b, size_t n) {
  Bytes iv(salt);
  iv.resize(16);
  for (int k = 0; k < 4; k++) iv[size_t(4 + k)] = char(iv[size_t(4 + k)] ^ char(ssrc >> (24 - 8 * k)));
  for (int k = 0; k < 6; k++) iv[size_t(8 + k)] = char(iv[size_t(8 + k)] ^ char(index >> (40 - 8 * k)));
  int len = 0;
  return EVP_EncryptInit_ex(c.get(), nullptr, nullptr, nullptr, u(iv.data())) == 1 && EVP_EncryptUpdate(c.get(), u(b), &len, u(b), int(n)) == 1;
}
bool Srtp::gcm(const Cipher &c, View iv, View aad, char *b, size_t n, char *tag, bool seal) {
  int len = 0;
  char end[16];
  if (EVP_CipherInit_ex(c.get(), nullptr, nullptr, nullptr, u(iv.data()), seal) != 1) return false;
  if (!seal && EVP_CIPHER_CTX_ctrl(c.get(), EVP_CTRL_AEAD_SET_TAG, int(kGcmTag), tag) != 1) return false;
  if (EVP_CipherUpdate(c.get(), nullptr, &len, u(aad.data()), int(aad.size())) != 1) return false;
  if (n && EVP_CipherUpdate(c.get(), u(b), &len, u(b), int(n)) != 1) return false;
  if (EVP_CipherFinal_ex(c.get(), u(end), &len) != 1) return false;
  return !seal || EVP_CIPHER_CTX_ctrl(c.get(), EVP_CTRL_AEAD_GET_TAG, int(kGcmTag), tag) == 1;
}
Bytes Srtp::sha1(View key, View a, View b) const {
  const std::unique_ptr<EVP_MAC, decltype(&EVP_MAC_free)> mac(EVP_MAC_fetch(nullptr, "HMAC", nullptr), EVP_MAC_free);
  const std::unique_ptr<EVP_MAC_CTX, decltype(&EVP_MAC_CTX_free)> c(EVP_MAC_CTX_new(mac.get()), EVP_MAC_CTX_free);
  char name[] = "SHA1";
  const OSSL_PARAM p[] = {OSSL_PARAM_construct_utf8_string("digest", name, 0), OSSL_PARAM_construct_end()};
  Bytes h(20, 0);
  size_t n = 0;
  EVP_MAC_init(c.get(), u(key.data()), key.size(), p);
  EVP_MAC_update(c.get(), u(a.data()), a.size()), EVP_MAC_update(c.get(), u(b.data()), b.size());
  EVP_MAC_final(c.get(), u(h.data()), &n, h.size());
  h.resize(kTag);
  return h;
}

size_t Srtp::header(View b) {
  if (b.size() < 12 || uint8_t(b[0]) >> 6 != 2) return 0;
  size_t n = 12 + 4 * size_t(b[0] & 15);
  if (b[0] & 0x10) {
    if (b.size() < n + 4) return 0;
    n += 4 + 4 * size_t(uint8_t(b[n + 2]) << 8 | uint8_t(b[n + 3]));
  }
  return b.size() < n ? 0 : n;
}

namespace {

Bytes gcmIv(View salt, uint32_t ssrc, uint64_t index, bool rtcp) {
  Bytes o;
  put16(o, 0), put32(o, ssrc);
  if (rtcp) put16(o, 0), put32(o, uint32_t(index));
  else put16(o, unsigned(index >> 32)), put32(o, uint32_t(index));
  for (size_t k = 0; k < 12; k++) o[k] = char(o[k] ^ salt[k]);
  return o;
}

} // namespace

bool Srtp::protect(Bytes &b) {
  const size_t h = header(b);
  if (!h) return false;
  In in{b};
  in.u16();
  const uint16_t seq = in.u16();
  in.u32();
  const uint32_t ssrc = in.u32();
  Stream &s = out_[ssrc];
  uint32_t roc = s.roc;
  if (s.any) { // one sent again keeps its number
    if (int16_t(uint16_t(seq - s.last)) >= 0) {
      if (seq < s.last) roc = ++s.roc;
      s.last = seq;
    } else if (seq > s.last) roc = s.roc - 1;
  } else s.any = true, s.last = seq;
  const uint64_t index = uint64_t(roc) << 16 | seq;
  if (kind_ == Gcm) {
    char tag[kGcmTag];
    if (!gcm(rtp_, gcmIv(rtpSalt_, ssrc, index, false), View(b).substr(0, h), b.data() + h, b.size() - h, tag, true)) return false;
    b.append(tag, kGcmTag);
    return true;
  }
  if (!ctr(rtp_, rtpSalt_, ssrc, index, b.data() + h, b.size() - h)) return false;
  Bytes r;
  put32(r, roc);
  b += sha1(rtpAuth_, b, r);
  return true;
}

bool Srtp::unprotect(Bytes &b) {
  const size_t h = header(b), tag = kind_ == Gcm ? kGcmTag : kTag;
  if (!h || b.size() < h + tag) return false;
  In in{b};
  in.u16();
  const uint16_t seq = in.u16();
  in.u32();
  const uint32_t ssrc = in.u32();
  const auto x = in_.find(ssrc);
  if (x == in_.end() && in_.size() >= kStreams) return false;
  Stream s = x == in_.end() ? Stream() : x->second;
  uint32_t roc = s.roc;
  if (s.any) { // RFC 3711 3.3.1: which time round this number is
    if (s.last < 0x8000) {
      if (seq > s.last && seq - s.last > 0x8000) {
        if (!roc) return false;
        roc--;
      }
    } else if (seq < s.last - 0x8000) roc++;
  }
  const uint64_t index = uint64_t(roc) << 16 | seq;
  if (s.seen.old(index)) return false;
  const size_t n = b.size() - tag;
  if (kind_ == Gcm) {
    if (!gcm(rtp_, gcmIv(rtpSalt_, ssrc, index, false), View(b).substr(0, h), b.data() + h, n - h, b.data() + n, false)) return false;
  } else {
    Bytes r;
    put32(r, roc);
    if (CRYPTO_memcmp(sha1(rtpAuth_, View(b).substr(0, n), r).data(), b.data() + n, tag) != 0) return false;
    if (!ctr(rtp_, rtpSalt_, ssrc, index, b.data() + h, n - h)) return false;
  }
  b.resize(n);
  s.seen.add(index);
  if (!s.any || roc > s.roc || (roc == s.roc && seq > s.last)) s.any = true, s.roc = roc, s.last = seq;
  in_[ssrc] = s;
  return true;
}

bool Srtp::protectRtcp(Bytes &b) {
  if (b.size() < 8) return false;
  const uint32_t ssrc = In{View(b).substr(4)}.u32(), index = outRtcp_++ & 0x7fffffff;
  Bytes e;
  put32(e, index | 0x80000000);
  if (kind_ == Gcm) {
    char tag[kGcmTag];
    if (!gcm(rtcp_, gcmIv(rtcpSalt_, ssrc, index, true), b.substr(0, 8) + e, b.data() + 8, b.size() - 8, tag, true)) return false;
    b.append(tag, kGcmTag), b += e;
    return true;
  }
  if (!ctr(rtcp_, rtcpSalt_, ssrc, index, b.data() + 8, b.size() - 8)) return false;
  b += e;
  b += sha1(rtcpAuth_, b, {});
  return true;
}

bool Srtp::unprotectRtcp(Bytes &b) {
  const size_t tag = kind_ == Gcm ? kGcmTag : kTag;
  if (b.size() < 8 + 4 + tag) return false;
  const uint32_t ssrc = In{View(b).substr(4)}.u32();
  const size_t n = b.size() - 4 - tag, at = kind_ == Gcm ? b.size() - 4 : n; // where the index is
  const uint32_t e = In{View(b).substr(at)}.u32(), index = e & 0x7fffffff;
  const auto x = inRtcp_.find(ssrc);
  if (x == inRtcp_.end() ? inRtcp_.size() >= kStreams : x->second.old(index)) return false;
  if (kind_ == Gcm) {
    if (!(e >> 31)) return false;
    if (!gcm(rtcp_, gcmIv(rtcpSalt_, ssrc, index, true), b.substr(0, 8) + b.substr(at, 4), b.data() + 8, n - 8, b.data() + n, false)) return false;
  } else {
    if (CRYPTO_memcmp(sha1(rtcpAuth_, View(b).substr(0, n + 4), {}).data(), b.data() + n + 4, tag) != 0) return false;
    if (e >> 31 && !ctr(rtcp_, rtcpSalt_, ssrc, index, b.data() + 8, n - 8)) return false;
  }
  b.resize(n);
  inRtcp_[ssrc].add(index);
  return true;
}

} // namespace td::rtc
