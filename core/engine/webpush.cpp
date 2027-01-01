// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "webpush.h"
#include "crypto.h"
#include "https.h"
#include "js.h"
#include "webcert.h"
#include <memory>
#include <openssl/ec.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/pem.h>

namespace td {
namespace {

// Who the push services may write to about this sender (RFC 8292 asks for one; Apple insists).
const char *const kSubject = "https://github.com/InukaAsith/TwinDesk";
template <class T, void (*F)(T *)> struct Free {
  void operator()(T *p) const { F(p); }
};
using Key = std::unique_ptr<EVP_PKEY, Free<EVP_PKEY, EVP_PKEY_free>>;
const unsigned char *u(const std::string &s) { return reinterpret_cast<const unsigned char *>(s.data()); }
unsigned char *u(std::string &s) { return reinterpret_cast<unsigned char *>(s.data()); }

std::string url64(const std::string &b) { // base64url
  std::string o = js::base64(b);
  o.resize(std::min(o.find('='), o.size()));
  for (char &c : o) c = c == '+' ? '-' : c == '/' ? '_' : c;
  return o;
}
std::string hmac(const std::string &key, const std::string &b) {
  std::string o(32, 0);
  unsigned n = 32;
  if (!HMAC(EVP_sha256(), key.data(), int(key.size()), u(b), b.size(), u(o), &n)) throw std::runtime_error("no HMAC");
  return o;
}
Key keyOf(const std::string &pem) {
  const std::unique_ptr<BIO, Free<BIO, BIO_free_all>> b(BIO_new_mem_buf(pem.data(), int(pem.size())));
  return Key(PEM_read_bio_PrivateKey(b.get(), nullptr, nullptr, nullptr));
}
std::string point(EVP_PKEY *k) { // 04, x, y
  unsigned char *p = nullptr;
  const size_t n = EVP_PKEY_get1_encoded_public_key(k, &p);
  const std::string o(reinterpret_cast<char *>(p), n);
  OPENSSL_free(p);
  return o;
}
std::string shared(EVP_PKEY *mine, const std::string &theirs) {
  const Key peer(EVP_PKEY_new());
  const std::unique_ptr<EVP_PKEY_CTX, Free<EVP_PKEY_CTX, EVP_PKEY_CTX_free>> c(EVP_PKEY_CTX_new(mine, nullptr));
  std::string o(32, 0);
  size_t n = o.size();
  if (!peer || !c || EVP_PKEY_copy_parameters(peer.get(), mine) != 1 || EVP_PKEY_set1_encoded_public_key(peer.get(), u(theirs), theirs.size()) != 1 || EVP_PKEY_derive_init(c.get()) != 1
      || EVP_PKEY_derive_set_peer(c.get(), peer.get()) != 1 || EVP_PKEY_derive(c.get(), u(o), &n) != 1 || n != 32) return "";
  return o;
}

} // namespace

WebPush::WebPush(Loop &loop, const std::filesystem::path &dir) : loop_(loop), key_(webcert::read(dir / "vapid.pem")) {
  if (key_.empty()) {
    std::filesystem::create_directories(dir);
    key_ = webcert::newKey();
    webcert::keep(dir / "vapid.pem", key_, true);
  }
  const Key k = keyOf(key_);
  if (!k) throw std::runtime_error("its key can’t be read");
  public_ = url64(point(k.get()));
}

std::string WebPush::jwt(const std::string &aud) {
  const int64_t now = loop_.now() / 1000;
  auto &hit = jwts_[aud];
  if (hit.second - now > 3600) return hit.first;
  const int64_t exp = now + 12 * 3600;
  const std::string text = url64(Json{{"typ", "JWT"}, {"alg", "ES256"}}.text()) + "." + url64(Json{{"aud", aud}, {"exp", exp}, {"sub", kSubject}}.text());
  const Key k = keyOf(key_);
  const std::unique_ptr<EVP_MD_CTX, Free<EVP_MD_CTX, EVP_MD_CTX_free>> c(EVP_MD_CTX_new());
  std::string sig(128, 0), raw(64, 0);
  size_t n = sig.size();
  if (EVP_DigestSignInit(c.get(), nullptr, EVP_sha256(), nullptr, k.get()) != 1 || EVP_DigestSign(c.get(), u(sig), &n, u(text), text.size()) != 1) throw std::runtime_error("couldn’t sign");
  const unsigned char *p = u(sig);
  const std::unique_ptr<ECDSA_SIG, Free<ECDSA_SIG, ECDSA_SIG_free>> s(d2i_ECDSA_SIG(nullptr, &p, long(n))); // as two numbers of 32 bytes
  if (!s || BN_bn2binpad(ECDSA_SIG_get0_r(s.get()), u(raw), 32) != 32 || BN_bn2binpad(ECDSA_SIG_get0_s(s.get()), u(raw) + 32, 32) != 32) throw std::runtime_error("couldn’t sign");
  hit = {text + "." + url64(raw), exp};
  return hit.first;
}

std::string WebPush::encrypt(const std::string &plain, const std::string &p256dh, const std::string &auth) { // one record, the whole message
  const std::string ua = js::unbase64(p256dh), secret = js::unbase64(auth);
  if (ua.size() != 65 || secret.size() < 16) return "";
  const Key mine(EVP_EC_gen("P-256"));
  const std::string both = mine ? shared(mine.get(), ua) : "";
  if (both.empty()) return "";
  const std::string as = point(mine.get()), salt = unhex(randomHex(16)), one(1, 1);
  const std::string ikm = hmac(hmac(secret, both), std::string("WebPush: info\0", 14) + ua + as + one), prk = hmac(salt, ikm);
  const std::string cek = hmac(prk, std::string("Content-Encoding: aes128gcm\0", 28) + one).substr(0, 16), nonce = hmac(prk, std::string("Content-Encoding: nonce\0", 24) + one).substr(0, 12);
  const std::string in = plain + '\2';
  std::string out(in.size() + 16, 0);
  int n = 0, last = 0;
  const std::unique_ptr<EVP_CIPHER_CTX, Free<EVP_CIPHER_CTX, EVP_CIPHER_CTX_free>> c(EVP_CIPHER_CTX_new());
  if (EVP_EncryptInit_ex(c.get(), EVP_aes_128_gcm(), nullptr, u(cek), u(nonce)) != 1 || EVP_EncryptUpdate(c.get(), u(out), &n, u(in), int(in.size())) != 1 || EVP_EncryptFinal_ex(c.get(), u(out) + n, &last) != 1
      || EVP_CIPHER_CTX_ctrl(c.get(), EVP_CTRL_GCM_GET_TAG, 16, u(out) + in.size()) != 1) return "";
  return salt + std::string("\0\0\x10\0", 4) + char(as.size()) + as + out; // records of 4096
}

void WebPush::send(const Json &sub, const Json &message, int ttl, const std::string &urgency, const std::string &topic, std::function<void(const Sent &)> done) {
  const std::string &to = sub["endpoint"].s();
  if (js::cut(to, 8) != "https://") return done({false, true, 0, ""});
  const std::string body = encrypt(message.text(), sub["keys"]["p256dh"].s(), sub["keys"]["auth"].s());
  if (body.empty()) return done({false, true, 0, "bad subscription keys"});
  https::Headers h = {{"Content-Type", "application/octet-stream"}, {"Content-Encoding", "aes128gcm"}, {"TTL", std::to_string(ttl)}, {"Urgency", urgency},
    {"Authorization", "vapid t=" + jwt(to.substr(0, to.find_first_of("/?#", 8))) + ", k=" + public_}};
  std::string t;
  for (const char c : topic) if (isalnum(uint8_t(c)) || c == '_' || c == '-') t += c;
  if (!t.empty()) h.emplace_back("Topic", t.substr(0, 32));
  https::post(loop_, to, h, body, 15000, 1 << 20, [done = std::move(done)](const https::Answer &a) { done({a.status >= 200 && a.status < 300, a.status == 404 || a.status == 410, a.status, a.why}); });
}

} // namespace td
