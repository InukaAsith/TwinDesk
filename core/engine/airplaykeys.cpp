// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "airplaykeys.h"
#include "crypto.h"
#include "js.h"
#include "json.h"
#include <cmath>
#include <cstring>
#include <fstream>
#include <map>
#include <openssl/pem.h>
#ifndef _WIN32
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace td::airplay {

// ---- binary property lists ----

namespace {
constexpr double kEpoch = 978307200; // 2001-01-01, the plist epoch, in Unix seconds
[[noreturn]] void bad(const char *why) { throw std::runtime_error(why); }

class Reader {
public:
  explicit Reader(std::string_view b) : b_(b) {
    if (b.size() < 40 || b.substr(0, 8) != "bplist00") bad("not a binary plist");
    end_ = b.size() - 32;
    off_ = byte(end_ + 6), ref_ = byte(end_ + 7);
    const uint64_t count = big(end_ + 8), top = big(end_ + 16), table = big(end_ + 24);
    if (!off_ || !ref_ || off_ > 8 || ref_ > 8 || count > 1000000 || table > end_ || table + count * off_ > end_) bad("bad plist trailer");
    count_ = size_t(count), table_ = size_t(table), top_ = double(top);
  }
  PlistPtr read() { return obj(top_); }

private:
  uint8_t byte(size_t at) const { return uint8_t(b_[at]); }
  uint64_t big(size_t at) const {
    uint64_t v = 0;
    for (int k = 0; k < 8; k++) v = v << 8 | byte(at + size_t(k));
    return v;
  }
  double uint(double at, size_t n) const { // NaN: past the end
    double v = 0;
    for (size_t k = 0; k < n; k++) {
      if (!(at + double(k) < double(b_.size()))) return NAN;
      v = v * 256 + byte(size_t(at) + k);
    }
    return v;
  }
  PlistPtr obj(double i) {
    if (!(i >= 0 && i < double(count_))) bad("bad plist ref");
    const size_t n = size_t(i);
    if (const auto x = seen_.find(n); x != seen_.end()) return x->second;
    if (++depth_ > 64) bad("plist too deep");
    auto v = one(uint(double(table_ + n * off_), off_));
    depth_--;
    return seen_[n] = std::move(v);
  }
  // A length: in the marker's low half, or a whole number after it when that's 0xF. n: 0 where it runs past the end.
  std::pair<double, double> len(size_t at) const {
    const int n = byte(at) & 15;
    if (n != 15) return {n, double(at) + 1};
    if ((byte(at + 1) & 0xf0) != 0x10) bad("bad plist length");
    const size_t size = size_t(1) << (byte(at + 1) & 15);
    const double v = uint(double(at) + 2, size);
    return {std::isnan(v) ? 0 : v, double(at + 2 + size)};
  }
  std::string_view piece(double at, double n) const {
    const double all = double(b_.size());
    return at >= all ? std::string_view() : b_.substr(size_t(at), size_t(std::min(n, all - at)));
  }
  double f64(size_t at) const {
    const uint64_t v = big(at);
    double d;
    return memcpy(&d, &v, 8), d;
  }
  PlistPtr one(double where) {
    if (!(where < double(end_))) bad("bad plist offset");
    const size_t at = size_t(where);
    const int m = byte(at);
    auto p = std::make_shared<Plist>();
    switch (m >> 4) {
    case 0x0:
      if (m == 0x08 || m == 0x09) *p = Plist(m == 0x09);
      break;
    case 0x1: {
      const size_t size = size_t(1) << (m & 15);
      if (size == 8 || size == 16) {
        const int64_t v = int64_t(big(at + (size == 8 ? 1 : 9)));
        *p = Plist(v);
        if (size == 16 || v > 9007199254740991 || v < -9007199254740991) p->kind = Plist::Big;
      } else if (size < 8) *p = Plist(int64_t(uint(double(at) + 1, size)));
      else *p = Plist(uint(double(at) + 1, size));
      break;
    }
    case 0x2:
      if ((m & 15) == 2) {
        const uint32_t v = uint32_t(big(at + 1) >> 32);
        float f;
        memcpy(&f, &v, 4), *p = Plist(double(f));
      } else *p = Plist(f64(at + 1));
      break;
    case 0x3: { // no more than a Date holds
      const double d = f64(at + 1) + kEpoch;
      *p = Plist(std::abs(d * 1000) <= 8.64e15 ? d : std::nan("")), p->kind = Plist::Date;
      break;
    }
    case 0x4: { const auto [n, s] = len(at); *p = Plist::data(std::string(piece(s, n))); break; }
    case 0x5: {
      const auto [n, s] = len(at);
      std::string o;
      for (const char c : piece(s, n)) uint8_t(c) < 128 ? void(o += c) : void((o += char(0xc0 | uint8_t(c) >> 6)) += char(0x80 | (c & 63)));
      *p = Plist(std::move(o));
      break;
    }
    case 0x6: {
      const auto [n, s] = len(at);
      const std::string_view u = piece(s, n * 2);
      if (u.size() % 2) bad("half a letter");
      std::string o;
      const auto unit = [&](size_t k) { return uint32_t(uint8_t(u[k])) << 8 | uint8_t(u[k + 1]); };
      for (size_t k = 0; k < u.size(); k += 2) {
        uint32_t c = unit(k);
        if (c >= 0xd800 && c < 0xdc00 && k + 3 < u.size() && (unit(k + 2) & 0xfc00) == 0xdc00) c = 0x10000 + ((c & 0x3ff) << 10) + (unit(k + 2) & 0x3ff), k += 2;
        else if (c >= 0xd800 && c < 0xe000) c = 0xfffd;
        if (c < 0x80) o += char(c);
        else if (c < 0x800) (o += char(0xc0 | c >> 6)) += char(0x80 | (c & 63));
        else if (c < 0x10000) ((o += char(0xe0 | c >> 12)) += char(0x80 | (c >> 6 & 63))) += char(0x80 | (c & 63));
        else (((o += char(0xf0 | c >> 18)) += char(0x80 | (c >> 12 & 63))) += char(0x80 | (c >> 6 & 63))) += char(0x80 | (c & 63));
      }
      *p = Plist(std::move(o));
      break;
    }
    case 0x8: *p = Plist(uint(double(at) + 1, size_t(m & 15) + 1)); break; // UID
    case 0xa: {
      const auto [n, s] = len(at);
      p->kind = Plist::Array;
      for (double k = 0; k < n; k++) p->list.push_back(obj(uint(s + k * double(ref_), ref_)));
      break;
    }
    case 0xd: {
      const auto [n, s] = len(at);
      p->kind = Plist::Dict;
      std::map<std::string, size_t> had;
      for (double k = 0; k < n; k++) {
        const PlistPtr key = obj(uint(s + k * double(ref_), ref_));
        // A name that isn't a text is no name of ours; today's writes such a thing out as one, which a list of lists makes endless.
        if (key->kind != Plist::String && key->kind != Plist::Int) bad("a name that isn't one");
        const std::string name = key->kind == Plist::Int ? std::to_string(key->whole) : key->text;
        PlistPtr v = obj(uint(s + (n + k) * double(ref_), ref_));
        const auto [x, fresh] = had.emplace(name, p->map.size());
        if (fresh) p->map.emplace_back(name, std::move(v));
        else p->map[x->second].second = std::move(v);
      }
      break;
    }
    default: bad("plist type");
    }
    return p;
  }

  std::string_view b_;
  size_t end_ = 0, off_ = 0, ref_ = 0, count_ = 0, table_ = 0;
  double top_ = 0;
  int depth_ = 0;
  std::map<size_t, PlistPtr> seen_;
};

std::string be(uint64_t v, size_t n) {
  std::string o(n, 0);
  for (; n--; v >>= 8) o[n] = char(v);
  return o;
}
std::string wholeOf(int64_t v) {
  if (v < 0 || v > 0xffffffffLL) return "\x13" + be(uint64_t(v), 8);
  return v < 256 ? "\x10" + be(uint64_t(v), 1) : v < 65536 ? "\x11" + be(uint64_t(v), 2) : "\x12" + be(uint64_t(v), 4);
}
std::string marker(int type, size_t n) { return n < 15 ? std::string(1, char(type << 4 | int(n))) : std::string(1, char(type << 4 | 15)) + wholeOf(int64_t(n)); }
std::string f64Of(char mark, double d) {
  uint64_t v;
  memcpy(&v, &d, 8);
  return mark + be(v, 8);
}
} // namespace

const Plist &Plist::operator[](std::string_view k) const {
  static const Plist none;
  for (const auto &[name, v] : map) if (name == k) return *v;
  return none;
}
double Plist::num() const {
  const double d = kind == Bool || kind == Int || kind == Big ? double(whole) : kind == Real ? real : kind == Date ? real * 1000 : 0;
  return std::isnan(d) ? 0 : d;
}

PlistPtr parsePlist(std::string_view b) { return Reader(b).read(); }

std::string buildPlist(const Plist &root) {
  struct Node {
    std::string raw;
    int type = 0;
    size_t n = 0;
    std::vector<size_t> refs;
  };
  std::vector<Node> nodes;
  const std::function<size_t(const Plist &)> add = [&](const Plist &v) {
    const size_t i = nodes.size();
    nodes.emplace_back();
    Node n;
    switch (v.kind) {
    case Plist::Null: n.raw = std::string(1, 0); break;
    case Plist::Bool: n.raw = v.whole ? "\x09" : "\x08"; break;
    case Plist::Int: case Plist::Big: n.raw = wholeOf(v.whole); break;
    case Plist::Real: n.raw = f64Of('\x23', v.real); break;
    case Plist::Date: n.raw = f64Of('\x33', v.real - kEpoch); break;
    case Plist::Data: n.raw = marker(4, v.text.size()) + v.text; break;
    case Plist::String: {
      if (std::all_of(v.text.begin(), v.text.end(), [](char c) { return uint8_t(c) < 128; })) {
        n.raw = marker(5, v.text.size()) + v.text;
        break;
      }
      std::string u; // UTF-16
      const std::string t = js::utf8(v.text);
      for (size_t k = 0; k < t.size();) {
        const uint8_t c = uint8_t(t[k]);
        const int more = c < 0x80 ? 0 : c < 0xe0 ? 1 : c < 0xf0 ? 2 : 3;
        uint32_t x = more == 0 ? c : more == 1 ? c & 31 : more == 2 ? c & 15 : c & 7;
        for (int j = 1; j <= more && k + size_t(j) < t.size(); j++) x = x << 6 | (uint8_t(t[k + size_t(j)]) & 63);
        k += size_t(more) + 1;
        x < 0x10000 ? void(u += be(x, 2)) : void((u += be(0xd800 | (x - 0x10000) >> 10, 2)) += be(0xdc00 | ((x - 0x10000) & 0x3ff), 2));
      }
      n.raw = marker(6, u.size() / 2) + u;
      break;
    }
    case Plist::Array:
      n.type = 0xa, n.n = v.list.size();
      for (const auto &x : v.list) n.refs.push_back(add(*x));
      break;
    case Plist::Dict:
      n.type = 0xd, n.n = v.map.size();
      for (const auto &x : v.map) n.refs.push_back(add(Plist(x.first)));
      for (const auto &x : v.map) n.refs.push_back(add(*x.second));
      break;
    }
    nodes[i] = std::move(n);
    return i;
  };
  add(root);
  const auto sizeFor = [](uint64_t n) { return size_t(n < 256 ? 1 : n < 65536 ? 2 : n < (uint64_t(1) << 32) ? 4 : 8); };
  const size_t ref = sizeFor(nodes.size());
  std::string o = "bplist00";
  std::vector<size_t> at;
  for (const Node &n : nodes) {
    at.push_back(o.size());
    if (!n.type) { o += n.raw; continue; }
    o += marker(n.type, n.n);
    for (const size_t r : n.refs) o += be(r, ref);
  }
  const size_t table = o.size(), off = sizeFor(table);
  for (const size_t a : at) o += be(a, off);
  o += std::string(6, 0), o += char(off), o += char(ref);
  return o += be(nodes.size(), 8) + be(0, 8) + be(table, 8);
}

// ---- keys ----

namespace {
using Key = std::shared_ptr<EVP_PKEY>;
Key held(EVP_PKEY *k) { return Key(k, EVP_PKEY_free); }
Key made(int type) {
  const std::unique_ptr<EVP_PKEY_CTX, void (*)(EVP_PKEY_CTX *)> c(EVP_PKEY_CTX_new_id(type, nullptr), EVP_PKEY_CTX_free);
  EVP_PKEY *k = nullptr;
  if (!c || EVP_PKEY_keygen_init(c.get()) != 1 || EVP_PKEY_keygen(c.get(), &k) != 1) bad("no key");
  return held(k);
}
const unsigned char *u(std::string_view b) { return reinterpret_cast<const unsigned char *>(b.data()); }
unsigned char *u(std::string &b) { return reinterpret_cast<unsigned char *>(b.data()); }
Key pub(int type, std::string_view raw) { return held(EVP_PKEY_new_raw_public_key(type, nullptr, u(raw), raw.size())); }
std::string rawPub(const Key &k) {
  std::string o(32, 0);
  size_t n = o.size();
  if (!k || EVP_PKEY_get_raw_public_key(k.get(), u(o), &n) != 1 || n != 32) bad("no key");
  return o;
}
using Digest = std::unique_ptr<EVP_MD_CTX, void (*)(EVP_MD_CTX *)>;
std::string sign(const Key &k, const std::string &b) {
  const Digest c(EVP_MD_CTX_new(), EVP_MD_CTX_free);
  std::string o(64, 0);
  size_t n = o.size();
  if (!c || EVP_DigestSignInit(c.get(), nullptr, nullptr, nullptr, k.get()) != 1 || EVP_DigestSign(c.get(), u(o), &n, u(b), b.size()) != 1 || n != 64) bad("can't sign");
  return o;
}
bool signedBy(const Key &k, const std::string &b, const std::string &sig) {
  const Digest c(EVP_MD_CTX_new(), EVP_MD_CTX_free);
  return k && c && EVP_DigestVerifyInit(c.get(), nullptr, nullptr, nullptr, k.get()) == 1 && EVP_DigestVerify(c.get(), u(sig), sig.size(), u(b), b.size()) == 1;
}
std::string pem(const Key &k) {
  const std::unique_ptr<BIO, int (*)(BIO *)> b(BIO_new(BIO_s_mem()), BIO_free);
  char *p = nullptr;
  if (!b || PEM_write_bio_PKCS8PrivateKey(b.get(), k.get(), nullptr, nullptr, 0, nullptr, nullptr) != 1) return "";
  const long n = BIO_get_mem_data(b.get(), &p);
  return std::string(p, size_t(n));
}
Key unpem(const std::string &s) {
  const std::unique_ptr<BIO, int (*)(BIO *)> b(BIO_new_mem_buf(s.data(), int(s.size())), BIO_free);
  Key k = held(b ? PEM_read_bio_PrivateKey(b.get(), nullptr, nullptr, nullptr) : nullptr);
  return k && EVP_PKEY_id(k.get()) == EVP_PKEY_ED25519 ? k : nullptr;
}
std::string uuid() {
  std::string b = unhex(randomHex(16));
  b[6] = char((b[6] & 15) | 0x40), b[8] = char((b[8] & 63) | 0x80);
  const std::string h = toHex(b);
  return h.substr(0, 8) + "-" + h.substr(8, 4) + "-" + h.substr(12, 4) + "-" + h.substr(16, 4) + "-" + h.substr(20);
}
bool isId(const std::string &s) { // AA:BB:CC:DD:EE:FF
  if (s.size() != 17) return false;
  for (size_t k = 0; k < 17; k++) if (k % 3 == 2 ? s[k] != ':' : !((s[k] >= '0' && s[k] <= '9') || (s[k] >= 'A' && s[k] <= 'F'))) return false;
  return true;
}
} // namespace

std::string sha512(std::string_view a, std::string_view b) {
  std::string all(a), o(SHA512_DIGEST_LENGTH, 0);
  all += b;
  SHA512(u(all), all.size(), u(o));
  return o;
}

Ctr::Ctr(const std::string &key, const std::string &iv) : c_(EVP_CIPHER_CTX_new(), EVP_CIPHER_CTX_free) {
  if (!c_ || key.size() != 16 || iv.size() != 16 || EVP_EncryptInit_ex(c_.get(), EVP_aes_128_ctr(), nullptr, u(key), u(iv)) != 1) bad("bad key");
}
std::string Ctr::update(std::string_view b) {
  std::string o(b.size(), 0);
  int n = 0;
  if (!b.empty() && EVP_EncryptUpdate(c_.get(), u(o), &n, u(b), int(b.size())) != 1) bad("can't decrypt");
  return o;
}
std::string uncbc(const std::string &key, const std::string &iv, std::string_view b) {
  if (key.size() != 16 || iv.size() != 16 || b.size() % 16) bad("bad key");
  if (b.empty()) return "";
  const std::unique_ptr<EVP_CIPHER_CTX, void (*)(EVP_CIPHER_CTX *)> c(EVP_CIPHER_CTX_new(), EVP_CIPHER_CTX_free);
  std::string o(b.size() + 16, 0);
  int n = 0;
  if (!c || EVP_DecryptInit_ex(c.get(), EVP_aes_128_cbc(), nullptr, u(key), u(iv)) != 1 || EVP_CIPHER_CTX_set_padding(c.get(), 0) != 1 || EVP_DecryptUpdate(c.get(), u(o), &n, u(b), int(b.size())) != 1) bad("can't decrypt");
  return o.resize(size_t(n)), o;
}

Identity loadIdentity(const std::filesystem::path &file, const std::function<void(const std::string &)> &log) {
  Json saved;
  {
    std::ifstream f(file, std::ios::binary);
    if (f) Json::parse(std::string(std::istreambuf_iterator<char>(f), {}), saved);
  }
  Identity me;
  if (saved["key"].kind() == Json::String && isId(saved["id"].s())) me.key = unpem(saved["key"].s());
  if (!me.key) { // a file that holds no key any more is made again: today's stops there
    me.key = made(EVP_PKEY_ED25519);
    std::string mac = unhex(randomHex(6)); // one made here: senders remember receivers by it
    mac[0] = char((mac[0] & 0xfc) | 0x02);
    std::string id;
    for (const char c : mac) {
      const std::string h = toHex({&c, 1});
      if (!id.empty()) id += ':';
      for (const char x : h) id += char(toupper(x));
    }
    saved = Json{{"key", pem(me.key)}, {"id", id}, {"pi", uuid()}};
    const std::string text = saved.text();
#ifdef _WIN32
    std::ofstream f(file, std::ios::binary | std::ios::trunc);
    f << text, f.close();
    const bool ok = bool(f);
#else
    const int fd = ::open(file.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
    const bool ok = fd >= 0 && ::write(fd, text.data(), text.size()) == ssize_t(text.size());
    if (fd >= 0) ::close(fd);
#endif
    if (!ok) log("[airplay] identity not saved");
  }
  me.pk = rawPub(me.key), me.id = saved["id"].s(), me.pi = saved["pi"].s().empty() ? uuid() : saved["pi"].s();
  return me;
}

std::optional<std::string> Pairing::verify(const std::string &body) {
  if (body.size() < 68) return std::nullopt;
  if (body[0] == 1) {
    const std::string theirs = body.substr(4, 32);
    const Key mine = made(EVP_PKEY_X25519), them = pub(EVP_PKEY_X25519, theirs);
    const std::unique_ptr<EVP_PKEY_CTX, void (*)(EVP_PKEY_CTX *)> c(EVP_PKEY_CTX_new(mine.get(), nullptr), EVP_PKEY_CTX_free);
    std::string secret(32, 0);
    size_t n = secret.size();
    if (!them || !c || EVP_PKEY_derive_init(c.get()) != 1 || EVP_PKEY_derive_set_peer(c.get(), them.get()) != 1 || EVP_PKEY_derive(c.get(), u(secret), &n) != 1 || n != 32) bad("no shared key");
    const std::string ours = rawPub(mine);
    Ctr ctr(sha512("Pair-Verify-AES-Key", secret).substr(0, 16), sha512("Pair-Verify-AES-IV", secret).substr(0, 16));
    const std::string enc = ctr.update(sign(me_.key, ours + theirs));
    pending_.reset(), pending_.emplace(Pending{theirs, body.substr(36, 32), ours, secret, std::move(ctr)});
    return ours + enc;
  }
  if (!pending_) return std::nullopt;
  Pending p = std::move(*pending_);
  pending_.reset();
  // The same counter, past our signature: theirs comes next in the stream.
  const std::string sig = p.ctr.update(std::string_view(body).substr(4, 64));
  if (!signedBy(pub(EVP_PKEY_ED25519, p.theirEd), p.theirEcdh + p.ourEcdh, sig)) return std::nullopt;
  secret = p.secret;
  return "";
}

std::optional<std::string> FairPlay::setup(const std::string &b) {
  // UxPlay lib/fairplay_playfair.c, reply_message: one answer per mode.
  static const char *const replies[] = {
    "RlBMWQMBAgAAAACCAgAPnz+eCiUh298xKrK/sp6NIytjdqjIGHAdIq6T2Cc3/q+dtP30HC26nR9Jyqq/ZZGsH3vG9+BmPSGv4BVllT6rgfQYzu0JWtt8PQ4lSQmnmDHUnDmClzQ0+stCxjoc2RGm/pQaim1KdDtGw6dknkTHiVXknYFVAJVJxOL3o/bVug==",
    "RlBMWQMBAgAAAACCAgHPMqJXFLJST4qgrXrxZON7z0Qk4gAEfvwK1nr82V3tHCcwu1kbli7WOpxN7Yi6j8eN5k2RzP1ce1baiOMfXM6vx0MZlaAWZaVOGTnSW5TbZLnkXY0GPh5q8H6WVhYrDvpAQnXqWkTZWRxyVrn75lE4mLgCJ3IZiFcWUJQq2UZoig==",
    "RlBMWQMBAgAAAACCAgLBaaNS7u01sYzdnFjWTxbBUZqJ61MXvQ1DNs1o9jj/nQFqW1K3+pIWsrZUgseERBGBIaLH/tg9txGekYKq19GMcGPipFdVWRCvng78djR9FkBDgH9YHuT75Cyp3twbXrKjqj0uzVnn7ucLNinyKv0WHYdzU925mtyOBwBuVvhQzg==",
    "RlBMWQMBAgAAAACCAgOQAeFyfg9X+fWIDbEEpiV6I/XP/xq74ekwRSUa+5frn8ABHr4POoHfW2kddqyy96XHCOPTKPVrs5295fKcihf0gUh+OuhjxngyVCLm944WbRiqf9Y2JYvOKHJvZh9ziJPORDEeS+bAU1GT5e9y6GhiM3KcIn2CDJmURdiSRsjDWQ=="};
  if (b.size() < 16 || b[4] != 3) return std::nullopt;
  if (b.size() == 16) return uint8_t(b[14]) < 4 ? std::optional(js::unbase64(replies[uint8_t(b[14])])) : std::nullopt;
  if (b.size() != 164 || uint8_t(b[12]) > 3) return std::nullopt; // [12]: the mode playfair's tables are picked by
  keyMsg_ = b;
  return std::string("FPLY\x03\x01\x04\0\0\0\0\x14", 12) + b.substr(144);
}
std::string FairPlay::decrypt(const std::string &ekey) const {
  if (keyMsg_.empty()) bad("FairPlay setup not done");
  if (ekey.size() != 72) bad("bad ekey");
  return unwrap(keyMsg_, ekey);
}

} // namespace td::airplay
