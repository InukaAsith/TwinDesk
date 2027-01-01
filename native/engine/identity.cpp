// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "identity.h"
#include "crypto.h"
#include <fstream>
#include <iterator>
#include <memory>
#include <openssl/bio.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/pkcs12.h>
#include <openssl/provider.h>
#include <openssl/rsa.h>
#include <openssl/x509v3.h>

namespace td {

namespace fs = std::filesystem;
namespace {

template <class T, void (*F)(T *)> struct Free {
  void operator()(T *p) const { F(p); }
};
using Key = std::unique_ptr<EVP_PKEY, Free<EVP_PKEY, EVP_PKEY_free>>;
using Cert = std::unique_ptr<X509, Free<X509, X509_free>>;
using Pfx = std::unique_ptr<PKCS12, Free<PKCS12, PKCS12_free>>;
using Bio = std::unique_ptr<BIO, Free<BIO, BIO_free_all>>;

[[noreturn]] void fail(const std::string &what) {
  char b[256] = "";
  if (const unsigned long e = ERR_get_error()) ERR_error_string_n(e, b, sizeof b);
  ERR_clear_error();
  throw std::runtime_error(what + (*b ? std::string(": ") + b : ""));
}
std::string text(BIO *b) {
  char *p = nullptr;
  const long n = BIO_get_mem_data(b, &p);
  return std::string(p, size_t(n));
}
std::string read(const fs::path &file) {
  std::ifstream f(file, std::ios::binary);
  std::string s((std::istreambuf_iterator<char>(f)), {});
  if (!f) throw std::runtime_error("couldn’t read " + file.filename().string());
  return s;
}
// Whole or not at all, and only this user reads it.
void write(const fs::path &file, const std::string &what) {
  fs::path tmp = file;
  tmp += ".tmp";
  std::error_code e;
  fs::remove(tmp, e);
  {
    std::ofstream f(tmp, std::ios::binary | std::ios::trunc);
    fs::permissions(tmp, fs::perms::owner_read | fs::perms::owner_write, e); // before anything is in it
    f << what;
    f.flush();
    if (!f) throw std::runtime_error("couldn’t write " + file.filename().string());
  }
  fs::rename(tmp, file, e);
  if (e) throw std::runtime_error("couldn’t write " + file.filename().string() + ": " + e.message());
}

// As `openssl req -x509 -newkey rsa:2048 -sha256 -days 3650 -subj /CN=MacShare`.
std::pair<Key, Cert> make() {
  Key key(EVP_RSA_gen(2048));
  Cert c(X509_new());
  if (!key || !c) fail("couldn’t make a key");
  const std::unique_ptr<BIGNUM, Free<BIGNUM, BN_free>> serial(BN_new());
  X509_NAME *name = X509_get_subject_name(c.get());
  bool ok = X509_set_version(c.get(), 2) && serial && BN_rand(serial.get(), 159, BN_RAND_TOP_ANY, BN_RAND_BOTTOM_ANY) && BN_to_ASN1_INTEGER(serial.get(), X509_get_serialNumber(c.get()))
    && X509_gmtime_adj(X509_getm_notBefore(c.get()), 0) && X509_time_adj_ex(X509_getm_notAfter(c.get()), 3650, 0, nullptr) && X509_set_pubkey(c.get(), key.get())
    && X509_NAME_add_entry_by_txt(name, "CN", MBSTRING_ASC, reinterpret_cast<const unsigned char *>("MacShare"), -1, -1, 0) && X509_set_issuer_name(c.get(), name);
  X509V3_CTX x;
  X509V3_set_ctx_nodb(&x);
  X509V3_set_ctx(&x, c.get(), c.get(), nullptr, nullptr, 0);
  for (const auto &[id, value] : {std::pair<int, const char *>{NID_subject_key_identifier, "hash"}, {NID_authority_key_identifier, "keyid:always"}, {NID_basic_constraints, "critical,CA:TRUE"}}) {
    X509_EXTENSION *e = ok ? X509V3_EXT_conf_nid(nullptr, &x, id, value) : nullptr;
    ok = e && X509_add_ext(c.get(), e, -1);
    X509_EXTENSION_free(e);
  }
  if (!ok || !X509_sign(c.get(), key.get(), EVP_sha256())) fail("couldn’t make a certificate");
  return {std::move(key), std::move(c)};
}

Identity both(EVP_PKEY *key, X509 *cert) {
  Identity o;
  const Bio k(BIO_new(BIO_s_mem())), c(BIO_new(BIO_s_mem()));
  unsigned char h[EVP_MAX_MD_SIZE];
  unsigned n = 0;
  if (!PEM_write_bio_PrivateKey(k.get(), key, nullptr, nullptr, 0, nullptr, nullptr) || !PEM_write_bio_X509(c.get(), cert) || !X509_digest(cert, EVP_sha256(), h, &n)) fail("could not read the certificate");
  o.keyPem = text(k.get()), o.certPem = text(c.get()), o.fp = toHex({reinterpret_cast<char *>(h), n});
  return o;
}

std::string trim(const std::string &s) {
  const char *ws = " \t\r\n\v\f";
  const size_t a = s.find_first_not_of(ws);
  return a == std::string::npos ? "" : s.substr(a, s.find_last_not_of(ws) - a + 1);
}
void keepPass(const fs::path &file, const std::string &pass, Safe &safe) {
  write(file, safe.seal(pass).value_or(pass)); // plain only where sealing isn't possible
}
std::string passOf(const fs::path &file, Safe &safe) {
  const std::string b = read(file);
  if (!safe.available()) return trim(b);
  if (const Safe::Bytes p = safe.open(b)) return trim(*p);
  // Plain: an older version wrote it. Sealed from now on. Never one that was sealed and didn't open: that would lose it.
  const std::string pass = trim(b);
  if (isHex(pass, 48)) keepPass(file, pass, safe);
  return pass;
}

} // namespace

std::string Identity::passphrase(const fs::path &settings, Safe &safe) { return passOf(settings / "identity" / "identity.pass", safe); }

Identity Identity::load(const fs::path &settings) {
  const fs::path dir = settings / "identity", keyFile = dir / "key.pem", certFile = dir / "cert.pem";
  if (!fs::exists(keyFile) || !fs::exists(certFile)) {
    std::error_code e;
    fs::create_directories(dir, e);
    fs::permissions(dir, fs::perms::owner_all, e);
    const auto [key, cert] = make();
    const Identity o = both(key.get(), cert.get());
    fs::remove(certFile, e); // never the old one beside the new key
    write(keyFile, o.keyPem);
    write(certFile, o.certPem);
  }
  Identity o;
  o.keyPem = read(keyFile), o.certPem = read(certFile);
  const Bio b(BIO_new_mem_buf(o.certPem.data(), int(o.certPem.size())));
  const Cert cert(PEM_read_bio_X509(b.get(), nullptr, nullptr, nullptr));
  unsigned char h[EVP_MAX_MD_SIZE];
  unsigned n = 0;
  if (!cert || !X509_digest(cert.get(), EVP_sha256(), h, &n)) fail("could not read the certificate");
  o.fp = toHex({reinterpret_cast<char *>(h), n});
  return o;
}

Identity Identity::load(const fs::path &settings, Safe &safe) {
  const fs::path dir = settings / "identity", pfxFile = dir / "identity.pfx", passFile = dir / "identity.pass";
  std::string note;
  for (int turn = 0;; turn++) {
    std::error_code e;
    if (!fs::exists(pfxFile) || !fs::exists(passFile)) {
      fs::create_directories(dir, e);
      const std::string pass = randomHex(24);
      const auto [key, cert] = make();
      // As Windows exports one, for the versions before this one: they open it too.
      const Pfx p(PKCS12_create(pass.c_str(), "MacShare", key.get(), cert.get(), nullptr, NID_pbe_WithSHA1And3_Key_TripleDES_CBC, NID_pbe_WithSHA1And3_Key_TripleDES_CBC, 2048, -1, 0));
      const Bio b(BIO_new(BIO_s_mem()));
      if (!p || !PKCS12_set_mac(p.get(), pass.c_str(), -1, nullptr, 0, 2048, EVP_sha1()) || !i2d_PKCS12_bio(b.get(), p.get())) fail("couldn’t keep the certificate");
      fs::remove(passFile, e);
      write(pfxFile, text(b.get()));
      keepPass(passFile, pass, safe);
    }
    const std::string pfx = read(pfxFile), pass = passOf(passFile, safe);
    const auto *at = reinterpret_cast<const unsigned char *>(pfx.data());
    const Pfx p(d2i_PKCS12(nullptr, &at, long(pfx.size())));
    if (p && PKCS12_verify_mac(p.get(), pass.c_str(), -1)) {
      EVP_PKEY *k = nullptr;
      X509 *c = nullptr;
      if (!PKCS12_parse(p.get(), pass.c_str(), &k, &c, nullptr)) {
        // An old cipher around the certificate (RC2), which OpenSSL keeps apart: not a reason for a new one.
        ERR_clear_error();
        static OSSL_PROVIDER *const legacy = OSSL_PROVIDER_load(nullptr, "legacy"), *const usual = OSSL_PROVIDER_load(nullptr, "default");
        if (!legacy || !usual || !PKCS12_parse(p.get(), pass.c_str(), &k, &c, nullptr)) fail("couldn’t open the certificate");
      }
      const Key key(k);
      const Cert cert(c);
      if (!key || !cert) throw std::runtime_error("could not read the certificate");
      Identity o = both(key.get(), cert.get());
      o.note = note;
      return o;
    }
    // The passphrase doesn't open it (#409): its seal can't be opened any more, or one of the two files was replaced.
    // Nothing would ever open it, and without it no device connects. So a new one, the old one kept aside; paired devices
    // see a new one and pair again.
    ERR_clear_error();
    if (turn) throw std::runtime_error("the certificate’s passphrase doesn’t open it");
    note = "the certificate's passphrase doesn't open it: a new certificate; paired devices pair again";
    for (const auto &f : {pfxFile, passFile}) {
      fs::path old = f;
      old += ".old";
      fs::remove(old, e);
      fs::rename(f, old, e);
      if (e) fs::remove(f, e);
    }
  }
}

} // namespace td
