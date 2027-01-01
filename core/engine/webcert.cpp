// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "webcert.h"
#include "crypto.h"
#include "js.h"
#include "net.h"
#include <algorithm>
#include <ctime>
#include <fstream>
#include <iterator>
#include <memory>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/x509v3.h>

namespace td::webcert {
namespace fs = std::filesystem;
namespace {

constexpr int kRenewDays = 30;
template <class T, void (*F)(T *)> struct Free {
  void operator()(T *p) const { F(p); }
};
using Key = std::unique_ptr<EVP_PKEY, Free<EVP_PKEY, EVP_PKEY_free>>;
using Cert = std::unique_ptr<X509, Free<X509, X509_free>>;
using Bio = std::unique_ptr<BIO, Free<BIO, BIO_free_all>>;
using S = std::string;
[[noreturn]] void fail(const char *why) { throw std::runtime_error(why); }

Key keyOf(const S &pem) {
  const Bio b(BIO_new_mem_buf(pem.data(), int(pem.size())));
  return Key(PEM_read_bio_PrivateKey(b.get(), nullptr, nullptr, nullptr));
}
Cert certOf(const S &pem) {
  const Bio b(BIO_new_mem_buf(pem.data(), int(pem.size())));
  return Cert(PEM_read_bio_X509(b.get(), nullptr, nullptr, nullptr));
}

// ---- DER ----
S tlv(int tag, const S &body) {
  S o(1, char(tag));
  if (body.size() < 0x80) o += char(body.size());
  else {
    S n;
    for (size_t k = body.size(); k; k >>= 8) n.insert(n.begin(), char(k & 255));
    o += char(0x80 | n.size()), o += n;
  }
  return o + body;
}
S seq(const S &items) { return tlv(0x30, items); }
S ctx(int n, const S &body, bool constructed = true) { return tlv((constructed ? 0xa0 : 0x80) | n, body); }
S yes() { return tlv(1, S(1, char(0xff))); }
S octets(const S &b) { return tlv(4, b); }
S integer(S b) {
  b.erase(0, std::min(b.find_first_not_of('\0'), b.size() - 1));
  return tlv(2, uint8_t(b[0]) & 0x80 ? S(1, '\0') + b : b);
}
S oid(std::initializer_list<unsigned> p) { // its first two as one
  S o;
  for (const unsigned n : p) {
    S x(1, char(n & 127));
    for (unsigned v = n >> 7; v; v >>= 7) x.insert(x.begin(), char((v & 127) | 128));
    o += x;
  }
  return tlv(6, o);
}
S when(std::time_t t) { // UTCTime up to 2049, GeneralizedTime after
  std::tm g{};
#ifdef _WIN32
  gmtime_s(&g, &t);
#else
  gmtime_r(&t, &g);
#endif
  char b[32];
  const bool two = g.tm_year + 1900 < 2050;
  std::strftime(b, sizeof b, two ? "%y%m%d%H%M%SZ" : "%Y%m%d%H%M%SZ", &g);
  return tlv(two ? 0x17 : 0x18, b);
}
S name(const S &cn) {
  const auto part = [](unsigned id, const S &s) { return tlv(0x31, seq(oid({85, 4, id}) + tlv(0x0c, s))); };
  return seq(part(10, "TwinDesk") + part(3, cn));
}
S ext(unsigned id, bool critical, const S &value) { return seq(oid({85, 29, id}) + (critical ? yes() : "") + octets(value)); }
S usage(std::initializer_list<int> on) {
  int v = 0, unused = 0;
  for (const int b : on) v |= 0x80 >> b;
  while (unused < 7 && !(v & 1 << unused)) unused++;
  return tlv(3, S{char(unused), char(v)});
}
S bytes(const S &ip) { // "": not an IPv4 one
  in_addr a{};
  return inet_pton(AF_INET, ip.c_str(), &a) == 1 ? S(reinterpret_cast<const char *>(&a), 4) : "";
}
// What the authority may sign for: names under .local and private addresses. A copy of its key couldn't be used for any site on the internet.
S constraints() {
  S o = seq(ctx(2, "local", false));
  for (const auto &[a, m] : {std::pair<const char *, const char *>{"10.0.0.0", "255.0.0.0"}, {"172.16.0.0", "255.240.0.0"}, {"192.168.0.0", "255.255.0.0"}, {"169.254.0.0", "255.255.0.0"}, {"100.64.0.0", "255.192.0.0"} /* some hotspots */, {"127.0.0.0", "255.0.0.0"}})
    o += seq(ctx(7, bytes(a) + bytes(m), false));
  return seq(ctx(0, o));
}
S spki(EVP_PKEY *k) {
  unsigned char *p = nullptr;
  const int n = i2d_PUBKEY(k, &p);
  if (n <= 0) fail("no public key");
  const S o(reinterpret_cast<char *>(p), size_t(n));
  OPENSSL_free(p);
  return o;
}
S keyId(EVP_PKEY *k) { // the sha1 of its point, the last 65 bytes
  const S s = spki(k);
  unsigned char h[SHA_DIGEST_LENGTH];
  SHA1(reinterpret_cast<const unsigned char *>(s.data()) + s.size() - 65, 65, h);
  return S(reinterpret_cast<char *>(h), sizeof h);
}
S signedBy(EVP_PKEY *key, const S &tbs) {
  const std::unique_ptr<EVP_MD_CTX, Free<EVP_MD_CTX, EVP_MD_CTX_free>> c(EVP_MD_CTX_new());
  size_t n = 0;
  const auto *b = reinterpret_cast<const unsigned char *>(tbs.data());
  if (!c || EVP_DigestSignInit(c.get(), nullptr, EVP_sha256(), nullptr, key) != 1 || EVP_DigestSign(c.get(), nullptr, &n, b, tbs.size()) != 1) fail("couldn’t sign");
  S sig(n, 0);
  if (EVP_DigestSign(c.get(), reinterpret_cast<unsigned char *>(sig.data()), &n, b, tbs.size()) != 1) fail("couldn’t sign");
  sig.resize(n);
  const S text = js::base64(seq(tbs + seq(oid({42, 840, 10045, 4, 3, 2})) + tlv(3, S(1, '\0') + sig)));
  S o = "-----BEGIN CERTIFICATE-----\n";
  for (size_t k = 0; k < text.size(); k += 64) o += text.substr(k, 64) + "\n";
  return o + "-----END CERTIFICATE-----\n";
}
S body(const S &issuer, const S &subject, int days, EVP_PKEY *key, const S &extensions) {
  const std::time_t now = std::time(nullptr);
  return seq(ctx(0, integer(S(1, 2))) + integer(unhex(randomHex(16))) + seq(oid({42, 840, 10045, 4, 3, 2})) + issuer
    + seq(when(now - 86400) /* a phone's clock a little behind */ + when(now + std::time_t(days) * 86400)) + subject + spki(key) + ctx(3, seq(extensions)));
}
S subjectOf(X509 *c) { // as it stands in it
  unsigned char *p = nullptr;
  const int n = i2d_X509_NAME(X509_get_subject_name(c), &p);
  if (n <= 0) fail("no name in the certificate");
  const S o(reinterpret_cast<char *>(p), size_t(n));
  OPENSSL_free(p);
  return o;
}

struct Names {
  std::vector<S> dns, ips;
};
Names namesOf(X509 *c) {
  Names o;
  auto *l = static_cast<GENERAL_NAMES *>(X509_get_ext_d2i(c, NID_subject_alt_name, nullptr, nullptr));
  for (int k = 0; l && k < sk_GENERAL_NAME_num(l); k++) {
    const GENERAL_NAME *g = sk_GENERAL_NAME_value(l, k);
    if (g->type != GEN_DNS && g->type != GEN_IPADD) continue;
    const ASN1_STRING *s = g->type == GEN_DNS ? static_cast<const ASN1_STRING *>(g->d.dNSName) : g->d.iPAddress;
    const S b(reinterpret_cast<const char *>(ASN1_STRING_get0_data(s)), size_t(ASN1_STRING_length(s)));
    char t[INET_ADDRSTRLEN] = "";
    if (g->type == GEN_DNS) o.dns.push_back(b);
    else if (b.size() == 4 && inet_ntop(AF_INET, b.data(), t, sizeof t)) o.ips.push_back(t);
  }
  GENERAL_NAMES_free(l);
  return o;
}
bool all(const std::vector<S> &want, const std::vector<S> &have) {
  return std::all_of(want.begin(), want.end(), [&](const S &w) { return std::find(have.begin(), have.end(), w) != have.end(); });
}

} // namespace

std::string read(const fs::path &file) {
  std::ifstream f(file, std::ios::binary);
  return S((std::istreambuf_iterator<char>(f)), {});
}
void keep(const fs::path &file, const S &text, bool secret) {
  std::error_code e;
  std::ofstream f(file, std::ios::binary | std::ios::trunc);
  if (secret) fs::permissions(file, fs::perms::owner_read | fs::perms::owner_write, e); // before anything is in it
  f << text;
  f.flush();
  if (!f) throw std::runtime_error("couldn’t write " + file.filename().string());
}
std::string newKey() {
  const Key k(EVP_EC_gen("P-256"));
  const Bio b(BIO_new(BIO_s_mem()));
  char *p = nullptr;
  if (!k || !b || !PEM_write_bio_PrivateKey(b.get(), k.get(), nullptr, nullptr, 0, nullptr, nullptr)) fail("couldn’t make a key");
  const long n = BIO_get_mem_data(b.get(), &p);
  return S(p, size_t(n));
}

Pair makeCa(const S &cn, int days) {
  Pair o{newKey(), ""};
  const Key k = keyOf(o.keyPem);
  const S extensions = ext(19, true, seq(yes() + integer(S(1, '\0')))) + ext(15, true, usage({0, 5, 6})) + ext(14, false, octets(keyId(k.get()))) + ext(30, true, constraints());
  o.certPem = signedBy(k.get(), body(name(cn), name(cn), days, k.get(), extensions));
  return o;
}
// Apple's rules for a server's: its names in subjectAltName, serverAuth, at most 825 days.
Pair makeLeaf(const Pair &ca, const S &cn, const std::vector<S> &dns, const std::vector<S> &ips, int days) {
  const Key caKey = keyOf(ca.keyPem);
  const Cert caCert = certOf(ca.certPem);
  if (!caKey || !caCert) fail("the authority can’t be read");
  Pair o{newKey(), ""};
  const Key k = keyOf(o.keyPem);
  S sans;
  for (const S &d : dns) sans += ctx(2, d, false);
  for (const S &i : ips) if (const S b = bytes(i); !b.empty()) sans += ctx(7, b, false);
  const S extensions = ext(19, true, seq("")) + ext(15, true, usage({0})) + ext(37, false, seq(oid({43, 6, 1, 5, 5, 7, 3, 1}))) + ext(17, false, seq(sans)) + ext(14, false, octets(keyId(k.get())))
    + ext(35, false, seq(ctx(0, keyId(X509_get0_pubkey(caCert.get())), false)));
  o.certPem = signedBy(caKey.get(), body(subjectOf(caCert.get()), name(cn), days, k.get(), extensions));
  return o;
}

Certs load(const fs::path &dir, const S &host, const std::vector<S> &aliases, std::vector<S> ips) {
  fs::create_directories(dir);
  Certs o;
  o.ca = {read(dir / "ca.key"), read(dir / "ca.pem")};
  if (o.ca.keyPem.empty() || o.ca.certPem.empty()) {
    o.ca = makeCa("TwinDesk on " + (host.size() > 6 && host.compare(host.size() - 6, 6, ".local") == 0 ? host.substr(0, host.size() - 6) : host));
    keep(dir / "ca.key", o.ca.keyPem, true), keep(dir / "ca.pem", o.ca.certPem, false);
  }
  ips.insert(ips.begin(), "127.0.0.1");
  std::vector<S> dns = aliases; // only names the authority may sign for: no localhost
  dns.insert(dns.begin(), host);
  o.leaf = {read(dir / "server.key"), read(dir / "server.pem")};
  const Cert was = certOf(o.leaf.certPem), ca = certOf(o.ca.certPem);
  const Names named = was ? namesOf(was.get()) : Names();
  int days = 0, seconds = 0;
  if (!o.leaf.keyPem.empty() && was && ca && X509_check_issued(ca.get(), was.get()) == X509_V_OK && ASN1_TIME_diff(&days, &seconds, nullptr, X509_get0_notAfter(was.get())) && days >= kRenewDays && all(dns, named.dns) && all(ips, named.ips)) return o;
  // The addresses it named before as well: a phone may still come back on one of them.
  for (const S &i : named.ips) if (std::find(ips.begin(), ips.end(), i) == ips.end()) ips.push_back(i);
  if (ips.size() > 24) ips.erase(ips.begin(), ips.end() - 24);
  o.leaf = makeLeaf(o.ca, host, dns, ips);
  keep(dir / "server.key", o.leaf.keyPem, true), keep(dir / "server.pem", o.leaf.certPem, false);
  o.fresh = true;
  return o;
}

std::string der(const S &pem) {
  S b;
  for (size_t at = 0; at < pem.size();) { // the lines between the two with ----- in them
    const size_t e = std::min(pem.find('\n', at), pem.size());
    if (pem.compare(at, 5, "-----") != 0) b.append(pem, at, e - at);
    at = e + 1;
  }
  return js::unbase64(b);
}

std::string mobileconfig(const S &certPem, const S &who) {
  const S fp = sha256Hex(certPem), id = fp.substr(0, 12);
  S n;
  for (const char c : who) n += c == '&' ? "&amp;" : c == '<' ? "&lt;" : c == '>' ? "&gt;" : S(1, c);
  const auto uuid = [](const S &seed) {
    const S h = sha256Hex(seed);
    S o = h.substr(0, 8) + "-" + h.substr(8, 4) + "-4" + h.substr(13, 3) + "-a" + h.substr(17, 3) + "-" + h.substr(20, 12);
    for (char &c : o) if (c >= 'a' && c <= 'f') c = char(c - 32);
    return o;
  };
  return R"(<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadCertificateFileName</key><string>twindesk.cer</string>
      <key>PayloadContent</key><data>)" + js::base64(der(certPem)) + R"(</data>
      <key>PayloadDescription</key><string>Lets this device open TwinDesk on )" + n + R"( securely.</string>
      <key>PayloadDisplayName</key><string>TwinDesk on )" + n + R"(</string>
      <key>PayloadIdentifier</key><string>app.twindesk.web.ca.)" + id + R"(</string>
      <key>PayloadType</key><string>com.apple.security.root</string>
      <key>PayloadUUID</key><string>)" + uuid("cert" + fp) + R"(</string>
      <key>PayloadVersion</key><integer>1</integer>
    </dict>
  </array>
  <key>PayloadDescription</key><string>TwinDesk's certificate for )" + n + R"(. It is only good for names ending in .local and addresses on home networks.</string>
  <key>PayloadDisplayName</key><string>TwinDesk on )" + n + R"(</string>
  <key>PayloadIdentifier</key><string>app.twindesk.web.)" + id + R"(</string>
  <key>PayloadRemovalDisallowed</key><false/>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadUUID</key><string>)" + uuid("profile" + fp) + R"(</string>
  <key>PayloadVersion</key><integer>1</integer>
</dict>
</plist>
)";
}

} // namespace td::webcert
