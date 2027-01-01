// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "unlockkeys.h"
#include "crypto.h"
#include "js.h"
#include "jstext.h"
#include <algorithm>
#include <openssl/ec.h>
#include <openssl/evp.h>
#include <openssl/obj_mac.h>
#include <openssl/rsa.h>
#include <openssl/x509.h>

namespace td::unlock {
namespace {

using Pub = std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)>;
const char *const kPrefix = "twindesk-unlock-v1";

bool all(std::string_view s, size_t least, size_t most, const char *more) {
  return s.size() >= least && s.size() <= most && std::all_of(s.begin(), s.end(), [&](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c && strchr(more, c)); });
}

Pub publicKey(const std::string &b64) {
  Pub none(nullptr, EVP_PKEY_free);
  if (js::length(b64) > 1000) return none;
  std::string der = js::unbase64(b64);
  if (der.size() == 65 && der[0] == 4) der = unhex("3059301306072a8648ce3d020106082a8648ce3d030107034200") + der; // the bare point: what iOS gives
  const auto *p = reinterpret_cast<const unsigned char *>(der.data());
  Pub k(d2i_PUBKEY(nullptr, &p, long(der.size())), EVP_PKEY_free);
  if (!k) return none;
  if (EVP_PKEY_base_id(k.get()) == EVP_PKEY_RSA) return EVP_PKEY_bits(k.get()) >= 2048 && EVP_PKEY_bits(k.get()) <= 4096 ? std::move(k) : std::move(none);
  if (EVP_PKEY_base_id(k.get()) != EVP_PKEY_EC) return none;
  char curve[64] = "";
  size_t n = 0;
  if (EVP_PKEY_get_group_name(k.get(), curve, sizeof curve, &n) != 1 || std::string(curve, n) != SN_X9_62_prime256v1) return none;
  return k;
}

} // namespace

bool keyId(std::string_view s) { return all(s, 8, 64, "_-"); }
bool account(std::string_view s) { return all(s, 1, 64, "._@\\-"); }
bool known(const Json &kind) { return kind.is("fingerprint") || kind.is("face") || kind.is("touch") || kind.is("mac") || kind.is("hello"); }
const char *classOf(const Json &kind) { return kind.is("mac") || kind.is("hello") ? "computer" : "phone"; }

std::string message(const std::string &user, const std::string &nonce) { return std::string(kPrefix) + "\n" + user + "\n" + nonce; }

std::string normalKey(const std::string &b64) {
  const Pub k = publicKey(b64);
  unsigned char *der = nullptr;
  const int n = k ? i2d_PUBKEY(k.get(), &der) : 0;
  const std::string o = n > 0 ? js::base64({reinterpret_cast<char *>(der), size_t(n)}) : "";
  OPENSSL_free(der);
  return o;
}

bool verify(const std::string &pub, const std::string &user, const std::string &nonce, const std::string &sig) {
  const Pub k = publicKey(pub);
  if (!k || js::length(sig) > 800) return false;
  const std::string m = message(user, nonce), s = js::unbase64(sig);
  const std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> c(EVP_MD_CTX_new(), EVP_MD_CTX_free);
  // RSA's padding is PKCS#1 v1.5 unless it's told another.
  return c && EVP_DigestVerifyInit(c.get(), nullptr, EVP_sha256(), nullptr, k.get()) == 1 &&
         EVP_DigestVerify(c.get(), reinterpret_cast<const unsigned char *>(s.data()), s.size(), reinterpret_cast<const unsigned char *>(m.data()), m.size()) == 1;
}

std::string fingerprint(const std::string &pub) {
  const std::string n = normalKey(pub);
  if (n.empty()) return "";
  std::string o;
  const std::string h = sha256Hex(js::unbase64(n)).substr(0, 16);
  for (size_t k = 0; k < h.size(); k++) o += (k && k % 4 == 0 ? " " : ""), o += char(toupper(h[k]));
  return o;
}

std::vector<Key> clean(std::vector<Key> keys) {
  std::vector<Key> o;
  for (Key &k : keys) {
    if (!keyId(k.id) || normalKey(k.pub).empty() || std::any_of(o.begin(), o.end(), [&](const Key &x) { return x.id == k.id; })) continue;
    k.name = js::cut(k.name, 64);
    if (!known(k.kind)) k.kind = "fingerprint";
    o.push_back(std::move(k));
    if (o.size() >= kMaxKeys) break;
  }
  return o;
}

std::vector<Key> parse(const std::string &text) {
  std::vector<Key> keys;
  for (size_t at = 0; at <= text.size();) {
    const size_t end = std::min(text.find('\n', at), text.size());
    const std::string line = js::flat(std::string_view(text).substr(at, end - at));
    at = end + 1;
    std::vector<std::string> f;
    size_t from = 0;
    for (size_t sp; f.size() < 4 && (sp = line.find(' ', from)) != line.npos; from = sp + 1) f.push_back(line.substr(from, sp - from));
    if (f.size() < 4) f.push_back(line.substr(from)), from = line.size();
    if (f.size() < 4) continue;
    keys.push_back({f[0], line.substr(from), f[1], f[3], js::number(f[2]) * 1000});
  }
  return clean(std::move(keys));
}

bool local(const std::string &address, const std::function<bool(const std::string &)> &relay) {
  std::string a = js::lower(address);
  if (a.rfind("::ffff:", 0) == 0) a = a.substr(7);
  a = a.substr(0, a.find('%'));
  if (a.empty() || (relay && relay(a))) return false;
  int part[4], n = 0;
  size_t k = 0;
  for (; n < 4; n++) {
    size_t e = k;
    double v = 0;
    while (e < a.size() && isdigit(uint8_t(a[e]))) v = std::min(v * 10 + (a[e++] - '0'), 1e6);
    if (e == k) break;
    part[n] = int(v), k = e;
    if (n < 3 && (k >= a.size() || a[k++] != '.')) break;
  }
  if (n == 4 && k == a.size()) {
    const int x = part[0], y = part[1];
    if (x == 100 && y >= 64 && y < 128) return false;
    return x == 10 || x == 127 || (x == 172 && y >= 16 && y < 32) || (x == 192 && y == 168) || (x == 169 && y == 254);
  }
  if (a == "::1") return true;
  if (a.rfind("fd7a:115c:a1e0:", 0) == 0) return false;
  const auto hex = [&](size_t at) { return at < a.size() && isxdigit(uint8_t(a[at])); };
  if (a.size() < 5 || a[4] != ':' || a[0] != 'f') return false;
  return (a[1] == 'e' && strchr("89ab", a[2]) && hex(3)) || ((a[1] == 'c' || a[1] == 'd') && hex(2) && hex(3));
}

std::string randomBytes(size_t n) {
  std::string b(n, 0);
  if (RAND_bytes(reinterpret_cast<unsigned char *>(b.data()), int(n)) != 1) throw std::runtime_error("no random numbers");
  return b;
}
std::string base64url(std::string_view b) {
  std::string o = js::base64(b);
  o.erase(o.find_last_not_of('=') + 1);
  for (char &c : o) c = c == '+' ? '-' : c == '/' ? '_' : c;
  return o;
}

bool Limiter::locked(const std::string &who) const {
  const auto u = until_.find(who);
  return u != until_.end() && u->second > clock_.now();
}
void Limiter::fail(const std::string &who) {
  const int64_t t = clock_.now();
  auto &l = fails_[who];
  l.erase(std::remove_if(l.begin(), l.end(), [&](int64_t x) { return x <= t - kFailMs; }), l.end());
  l.push_back(t);
  if (l.size() >= size_t(kFailMax)) until_[who] = t + kFailMs, fails_.erase(who);
}

std::string Challenges::make(const std::string &user) {
  peek("");
  const std::string nonce = base64url(random_(32));
  open_[nonce] = {user, clock_.now() + kChallengeMs};
  return nonce;
}
const std::string *Challenges::peek(const std::string &nonce) {
  const int64_t t = clock_.now();
  for (auto k = open_.begin(); k != open_.end();) k = k->second.until <= t ? open_.erase(k) : std::next(k);
  const auto f = open_.find(nonce);
  return f == open_.end() ? nullptr : &f->second.user;
}

} // namespace td::unlock
