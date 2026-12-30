// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The RFCs' own examples: STUN (RFC 5769), SRTP keys (RFC 3711 B.3), and what they don't
// have: both ways, the number going round, a packet twice, a changed byte.
#include "../../engine/crypto.h"
#include "../srtp.h"
#include "../stun.h"
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <vector>

using namespace td::rtc;
static int bad = 0;
static void is(const char *what, bool ok) { printf("%s %s\n", ok ? "ok  " : "FAIL", what), bad += !ok; }
static Bytes hex(std::string s) {
  s.erase(std::remove_if(s.begin(), s.end(), [](char c) { return c == ' ' || c == '\n'; }), s.end());
  return td::unhex(s);
}
static Bytes rtp(unsigned seq, uint32_t ssrc, View body) {
  Bytes b;
  put8(b, 0x80), put8(b, 96), put16(b, seq & 0xffff), put32(b, 7), put32(b, ssrc), b.append(body);
  return b;
}

int main() {
  const std::string pwd = "VOkJxbRl1RmTxUk/WvJxBt";
  const Bytes ask = hex("000100582112a442b7e7a701bc34d686fa87dfae802200105354554e207465737420636c69656e74002400046e0001ff80290008932ff9b151263b36000600096576746a3a68367659202020000800149aeaa70cbfd8cb56781ef2b5b2d3f249c1b571a280280004e57a3bcf");
  stun::Message m;
  is("STUN: the RFC's request", stun::parse(ask, pwd, m) && m.type == stun::Request && m.username == "evtj:h6vY" && m.priority == 0x6e0001ff && m.controlled && *m.controlled == 0x932ff9b151263b36);
  const Bytes answer = hex("0101003c2112a442b7e7a701bc34d686fa87dfae8022000b7465737420766563746f7220002000080001a147e112a643000800142b91f599fd9e90c38c7489f92af9ba53f06be7d780280004c07d4c96");
  stun::Message r;
  is("STUN: the RFC's answer", stun::parse(answer, pwd, r) && r.mapped && r.mapped->text() == "192.0.2.1" && r.mapped->port == 32853);
  const Bytes six = hex("010100482112a442b7e7a701bc34d686fa87dfae8022000b7465737420766563746f7220002000140002a1470113a9faa5d3f179bc25f4b5bed2b9d900080014a382954e4be67bf11784c97c8292c275bfe3ed4180280004c8fb0b4c");
  is("STUN: over IPv6", stun::parse(six, pwd, r) && r.mapped->text() == "2001:db8:1234:5678:11:2233:4455:6677");
  int wrong = 0;
  for (size_t k = 0; k < ask.size(); k++) {
    Bytes b = ask;
    b[k] = char(b[k] ^ 1);
    wrong += stun::parse(b, pwd, r);
  }
  for (size_t k = 0; k < ask.size(); k++) wrong += stun::parse(ask.substr(0, k), pwd, r);
  is("STUN: a byte changed, or some missing", !wrong && !stun::parse(ask, "other", r));
  m = {stun::Request, "abcdefghijkl", "a:bcd", 77, true, 5, {}, Address::parse("10.1.2.3", 9), 0};
  is("STUN: ours read back", stun::parse(stun::build(m, "p"), "p", r = {}) && r.username == "a:bcd" && r.useCandidate && *r.controlling == 5 && r.mapped == m.mapped && r.priority == 77);

  {
    const Bytes key = hex("E1F97A0D3E018BE0D64FA32C06DE4139"), salt = hex("0EC675AD498AFEEBB6960B3AABE6");
    // RFC 3711 B.3, through what a packet of zeros becomes: the first keystream block uses the derived key and salt.
    Srtp s(Srtp::CmSha1, key, salt);
    Bytes b = rtp(0, 0, Bytes(16, 0));
    s.protect(b);
    // cipher key C61E7A93744F39EE10734AFE3FF7A087, salt 30CBBC08863D8C85D49DB34A9AE1
    const std::unique_ptr<EVP_CIPHER_CTX, decltype(&EVP_CIPHER_CTX_free)> c(EVP_CIPHER_CTX_new(), EVP_CIPHER_CTX_free);
    const Bytes k = hex("C61E7A93744F39EE10734AFE3FF7A087"), iv = hex("30CBBC08863D8C85D49DB34A9AE10000");
    Bytes block(16, 0);
    int n = 0;
    EVP_EncryptInit_ex(c.get(), EVP_aes_128_ctr(), nullptr, reinterpret_cast<const unsigned char *>(k.data()), reinterpret_cast<const unsigned char *>(iv.data()));
    EVP_EncryptUpdate(c.get(), reinterpret_cast<unsigned char *>(block.data()), &n, reinterpret_cast<unsigned char *>(block.data()), 16);
    is("SRTP: the RFC's session keys", b.substr(12, 16) == block && b.size() == 12 + 16 + 10);
  }

  for (const auto kind : {Srtp::CmSha1, Srtp::Gcm}) {
    const std::string n = kind == Srtp::Gcm ? "AES-GCM: " : "AES-CM: ";
    const Bytes key(16, 'k'), salt(Srtp::saltSize(kind), 's');
    Srtp a(kind, key, salt), b(kind, key, salt), other(kind, Bytes(16, 'x'), salt);
    bool ok = true;
    int twice = 0, changed = 0;
    for (unsigned k = 65000; k < 65536 * 2 + 300; k += 1 + (k % 50 == 0)) { // twice round, some lost
      const Bytes p = rtp(k, 5, "hello " + std::to_string(k));
      Bytes x = p;
      a.protect(x);
      ok = ok && x.find("hello") == Bytes::npos;
      if (k % 97 == 0) {
        Bytes y = x;
        y[y.size() / 2] = char(y[y.size() / 2] ^ 4);
        changed += b.unprotect(y);
      }
      Bytes y = x, z = x;
      ok = ok && b.unprotect(y) && y == p;
      if (k % 7 == 0) twice += b.unprotect(z);
    }
    is((n + "there and back, the number going round").c_str(), ok);
    is((n + "twice, or changed, is refused").c_str(), !twice && !changed);
    std::vector<Bytes> l;
    for (unsigned k = 65500; k < 65600; k++) l.push_back(rtp(k, 6, "x")), a.protect(l.back());
    ok = true;
    for (size_t k = 0; k < l.size(); k += 4) for (const size_t j : {k + 2, k, k + 3, k + 1}) ok = b.unprotect(l[j]) && ok;
    is((n + "out of order").c_str(), ok);
    Bytes again = rtp(65590, 6, "x");
    a.protect(again);
    is((n + "sent again is the same packet").c_str(), !b.unprotect(again));
    Bytes c = hex("80c900010000000a0102030405060708"), d = c;
    a.protectRtcp(d);
    Bytes e = d, f = d;
    is((n + "RTCP").c_str(), d != c && b.unprotectRtcp(e) && e == c && !b.unprotectRtcp(f) && !other.unprotectRtcp(d));
    for (int k = 0; k < 20000; k++) { // rubbish
      Bytes x(size_t(rand() % 60), 0);
      for (char &y : x) y = char(rand());
      if (!x.empty()) x[0] = char(0x80 | (x[0] & 0x3f));
      Bytes y = x;
      if (b.unprotect(x) || b.unprotectRtcp(y)) ok = false;
    }
    is((n + "rubbish").c_str(), ok);
  }
  puts(bad ? "some failed" : "all ok");
  return bad != 0;
}
