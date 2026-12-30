// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// SRTP and SRTCP (RFC 3711, RFC 7714): one way's encryption. AES-128-GCM, or AES-CM with HMAC-SHA1-80 for those without it.
#pragma once
#include "bytes.h"
#include <map>
#include <memory>
#include <openssl/evp.h>

namespace td::rtc {

class Srtp {
public:
  enum Kind { CmSha1 = 1, Gcm = 7 }; // as DTLS numbers them (use_srtp)
  static size_t keySize() { return 16; }
  static size_t saltSize(Kind k) { return k == Gcm ? 12 : 14; }

  Srtp(Kind kind, View key, View salt);
  // Over the packet itself. false: not from who it should be, or seen before.
  bool protect(Bytes &rtp);
  bool unprotect(Bytes &rtp);
  bool protectRtcp(Bytes &rtcp);
  bool unprotectRtcp(Bytes &rtcp);

private:
  struct Free { void operator()(EVP_CIPHER_CTX *c) const { EVP_CIPHER_CTX_free(c); } };
  using Cipher = std::unique_ptr<EVP_CIPHER_CTX, Free>;
  struct Seen { // the packets already taken: the newest and the 1023 before it
    uint64_t top = 0;
    uint64_t bits[16] = {};
    bool any = false;
    bool old(uint64_t n) const;
    void add(uint64_t n);
  };
  struct Stream {
    uint32_t roc = 0;
    uint16_t last = 0;
    bool any = false;
    Seen seen;
  };
  Bytes derive(int label, size_t n) const;
  bool ctr(const Cipher &c, View salt, uint32_t ssrc, uint64_t index, char *b, size_t n);
  bool gcm(const Cipher &c, View iv, View aad, char *b, size_t n, char *tag, bool seal);
  Bytes sha1(View key, View a, View b) const;
  static size_t header(View rtp); // its length, 0: not RTP

  const Kind kind_;
  const Bytes key_, salt_;
  Cipher rtp_, rtcp_;
  Bytes rtpAuth_, rtpSalt_, rtcpAuth_, rtcpSalt_;
  std::map<uint32_t, Stream> in_, out_;
  std::map<uint32_t, Seen> inRtcp_;
  uint32_t outRtcp_ = 0;
};

} // namespace td::rtc
