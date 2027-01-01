// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonekey.h"
#include "crypto.h"
#include "jstext.h"
#include <cstring>
#include <openssl/ec.h>
#include <openssl/x509.h>

namespace td {
namespace {
constexpr const char *kPrefix = "twindesk-phone-unlock-v1";
constexpr int64_t kAsk = 60 * 1000, kQuiet = 60 * 1000;
using Key = std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)>;
using Group = std::unique_ptr<EC_GROUP, decltype(&EC_GROUP_free)>;
using Point = std::unique_ptr<EC_POINT, decltype(&EC_POINT_free)>;
using Number = std::unique_ptr<BIGNUM, decltype(&BN_clear_free)>;
const unsigned char *raw(const std::string &s) { return reinterpret_cast<const unsigned char *>(s.data()); }
unsigned char *raw(std::string &s) { return reinterpret_cast<unsigned char *>(s.data()); }

bool all(const std::string &s, size_t least, size_t most, const char *more) {
  return s.size() >= least && s.size() <= most && std::all_of(s.begin(), s.end(), [&](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c && strchr(more, c)); });
}
bool idOk(const std::string &s) { return all(s, 1, 64, "_.:-"); }
bool nonceOk(const std::string &s) { return all(s, 32, 64, "_-"); }
std::string str(const Json &v, size_t n) { return js::length(v.s()) <= n ? v.s() : ""; }
std::string b64(const Json &v, size_t n) { // what it is when it's base64, else ""
  std::string s = str(v, n), body = s;
  for (int k = 0; k < 2 && !body.empty() && body.back() == '='; k++) body.pop_back();
  return all(body, 1, n, "+/") ? s : "";
}

// What's signed, and what the encryption is bound to: a field a line. "": a field that can't be in it.
std::string transcript(std::initializer_list<std::string> fields) {
  std::string o = kPrefix;
  for (const std::string &f : fields) {
    if (f.empty() || f.find_first_of("\r\n") != f.npos) return "";
    o += "\n" + f;
  }
  return o;
}

bool signedBy(const std::string &pub, const std::string &data, const std::string &sig) {
  if (data.empty()) return false;
  const std::string der = js::unbase64(pub), s = js::unbase64(sig);
  const unsigned char *p = raw(der);
  const Key k(d2i_PUBKEY(nullptr, &p, long(der.size())), EVP_PKEY_free);
  if (!k || EVP_PKEY_base_id(k.get()) != EVP_PKEY_EC) return false;
  const std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> c(EVP_MD_CTX_new(), EVP_MD_CTX_free);
  return c && EVP_DigestVerifyInit(c.get(), nullptr, EVP_sha256(), nullptr, k.get()) == 1 && EVP_DigestVerify(c.get(), raw(s), s.size(), raw(data), data.size()) == 1;
}

std::string hmac(const std::string &key, const std::string &b) { return unhex(hmacHex(key, b)); }

// AES-256-GCM: 12 bytes of IV, the text, 16 of tag, as Android's Cipher writes them.
std::string seal(const std::string &key, const std::string &plain, const std::string &bound, const std::function<std::string(size_t)> &random) {
  const std::string iv = random(12);
  std::string out(plain.size(), 0), tag(16, 0);
  int n = 0, m = 0;
  const std::unique_ptr<EVP_CIPHER_CTX, decltype(&EVP_CIPHER_CTX_free)> c(EVP_CIPHER_CTX_new(), EVP_CIPHER_CTX_free);
  if (!c || key.size() != 32 || EVP_EncryptInit_ex(c.get(), EVP_aes_256_gcm(), nullptr, raw(key), raw(iv)) != 1 || EVP_EncryptUpdate(c.get(), nullptr, &n, raw(bound), int(bound.size())) != 1 ||
      EVP_EncryptUpdate(c.get(), raw(out), &n, raw(plain), int(plain.size())) != 1 || EVP_EncryptFinal_ex(c.get(), raw(out) + n, &m) != 1 || EVP_CIPHER_CTX_ctrl(c.get(), EVP_CTRL_GCM_GET_TAG, 16, tag.data()) != 1)
    throw std::runtime_error("failed");
  return js::base64(iv + out + tag);
}

// What both screens show once added: the two public keys in eight digits.
std::string codeOf(const std::string &phone, const std::string &ours) {
  std::string h = sha256Hex(phone + "\n" + ours).substr(0, 8);
  for (char &c : h) c = char(toupper(c));
  return h.substr(0, 4) + " " + h.substr(4);
}
void wipe(std::string &s) { OPENSSL_cleanse(s.data(), s.size()), s.clear(); }
} // namespace

// A one-time P-256 key for one exchange.
struct PhoneKey::Ephemeral {
  Group g{EC_GROUP_new_by_curve_name(NID_X9_62_prime256v1), EC_GROUP_free};
  Number d{BN_new(), BN_clear_free};
  std::string pub;
  Ephemeral() {
    const Point p(g ? EC_POINT_new(g.get()) : nullptr, EC_POINT_free);
    std::string b(65, 0);
    do {
      if (!p || !d || BN_priv_rand_range(d.get(), EC_GROUP_get0_order(g.get())) != 1) throw std::runtime_error("no random numbers");
    } while (BN_is_zero(d.get()));
    if (EC_POINT_mul(g.get(), p.get(), d.get(), nullptr, nullptr, nullptr) != 1 || EC_POINT_point2oct(g.get(), p.get(), POINT_CONVERSION_UNCOMPRESSED, raw(b), b.size(), nullptr) != b.size()) throw std::runtime_error("no key");
    pub = js::base64(b);
  }
  std::string shared(const std::string &peer, const std::string &bound) const { // the AES key both sides get, for this transcript only
    const std::string at = js::unbase64(peer);
    const Point p(EC_POINT_new(g.get()), EC_POINT_free), q(EC_POINT_new(g.get()), EC_POINT_free);
    const Number x(BN_new(), BN_clear_free);
    std::string secret(32, 0);
    if (!p || !q || !x || EC_POINT_oct2point(g.get(), p.get(), raw(at), at.size(), nullptr) != 1 || EC_POINT_is_at_infinity(g.get(), p.get()) || EC_POINT_mul(g.get(), q.get(), nullptr, p.get(), d.get(), nullptr) != 1 ||
        EC_POINT_get_affine_coordinates(g.get(), q.get(), x.get(), nullptr, nullptr) != 1 || BN_bn2binpad(x.get(), raw(secret), 32) != 32)
      throw std::runtime_error("failed");
    std::string first = hmac(sha256(bound), secret); // HKDF, one block of it
    wipe(secret);
    std::string key = hmac(first, std::string(kPrefix) + " key" + '\1');
    return wipe(first), key;
  }
};

PhoneKey::PhoneKey(Clock &clock, UnlockClient::Signer signer, Hooks h) : clock_(clock), signer_(std::move(signer)), h_(std::move(h)) { look(); }
PhoneKey::~PhoneKey() {
  alive_ = nullptr;
  if (want_) clock_.cancel(want_->timer);
}
void PhoneKey::look() {
  signer_.can(safe([this](bool can) { can_ = can, hi(), push(); }));
}

std::string PhoneKey::phoneId() const {
  const auto p = h_.phone();
  return p && p->android && idOk(p->id) ? p->id : "";
}
std::string PhoneKey::name() const {
  const auto p = h_.phone();
  const std::string n = p ? str(p->name, 64) : "";
  return n.empty() ? "the phone" : n;
}
Json PhoneKey::kept() const {
  const std::string id = phoneId();
  const Json &all = h_.settings()["phoneKeys"];
  return !id.empty() && all.has(id) && js::truthy(all[id]) ? all[id] : Json();
}
bool PhoneKey::local() const {
  const auto p = h_.phone();
  return p && (p->ble || unlock::local(p->address));
}
bool PhoneKey::ready() const {
  const Json k = kept();
  return can_ && on() && k.kind() != Json::Null && phone_["on"].yes() && phone_["set"].yes() && phone_["ready"].yes() && phone_["key"].is(k["key"].s()) && local();
}
Json PhoneKey::state() const {
  if (phoneId().empty()) return Json();
  const Json k = kept();
  const bool there = k.kind() != Json::Null;
  return Json{{"kind", signer_.kind}, {"can", can_}, {"on", on()}, {"phoneKnows", phone_.kind() != Json::Null}, {"phoneOn", phone_["on"].yes()}, {"set", there && phone_["set"].yes() && phone_["key"].is(k["key"].s())},
              {"access", phone_["ready"].yes()}, {"ready", ready()}, {"local", local()}, {"busy", busy_}, {"code", there ? k["code"] : Json("")}, {"note", ""}};
}

void PhoneKey::send(const char *what, Json m) {
  Json o{{"t", std::string("punlock.") + what}};
  for (const auto &[k, v] : m.map()) o.set(k, v);
  h_.send(o);
}
void PhoneKey::reset() { phone_ = Json(), staged_.reset(), end(false, "closed"); }
void PhoneKey::client() {
  reset();
  clock_.after(300, safe([this] { hi(); }));
}
void PhoneKey::closed() { reset(); }
void PhoneKey::drop() {
  const Json k = kept();
  if (k.kind() == Json::Null) return;
  Json all = h_.settings()["phoneKeys"];
  all.erase(phoneId()), h_.keep(all);
  removes(k["key"].s());
  hi(), push();
}
void PhoneKey::hi() {
  if (phoneId().empty()) return;
  const Json k = kept();
  send("hi", Json{{"on", on()}, {"can", can_}, {"kind", signer_.kind}, {"key", k.kind() == Json::Null ? Json("") : k["key"]}});
}
void PhoneKey::changed() { hi(); }

bool PhoneKey::message(const Json &m) {
  const std::string &t = m["t"].s();
  if (t.rfind("punlock.", 0)) return false;
  if (phoneId().empty()) return true;
  const std::string what = t.substr(8);
  if (what == "state") phone_ = Json{{"on", m["on"].yes()}, {"set", m["set"].yes()}, {"ready", m["ready"].yes()}, {"key", str(m["key"], 64)}}, push();
  else if (what == "enroll") enroll(m);
  else if (what == "saved") saved(m);
  else if (what == "ask") asked(m);
  else if (what == "done") end(m["ok"].yes(), str(m["why"], 40));
  else if (what == "forget") {
    if (const Json k = kept(); k.kind() != Json::Null && k["key"].is(m["key"].s()) && m["key"].kind() == Json::String) drop();
  }
  return true;
}

// The phone adds this computer: a key of ours made for it, behind the fingerprint, and K for its PIN.
void PhoneKey::enroll(const Json &m) {
  const std::string rid = str(m["rid"], 40), phone = phoneId(), nonce = m["nonce"].s(), pub = b64(m["pub"], 400), eph = b64(m["eph"], 200), sig = b64(m["sig"], 400);
  const auto no = [this, rid](const std::string &why) { send("no", Json{{"rid", rid}, {"why", why}}); };
  if (!unlock::keyId(rid) || !nonceOk(nonce) || pub.empty() || eph.empty() || sig.empty()) return no("failed");
  if (!on()) return no("off");
  if (!can_) return no("none");
  if (!local()) return no("net");
  if (busy_ || clock_.now() < enrollQuiet_) return no("busy");
  if (!signedBy(pub, transcript({"enroll", phone, h_.self, nonce, pub, eph}), sig)) return no("failed");
  const std::string key = "p" + toHex(h_.random(12));
  const auto k = std::shared_ptr<std::string>(new std::string(h_.random(32)), [](std::string *s) { wipe(*s), delete s; });
  busy_ = true, push();
  if (h_.prompt) h_.prompt();
  const auto bad = [this, key, no](const std::string &why) {
    enrollQuiet_ = clock_.now() + 5000; // a phone can't bring one prompt up after another
    removes(key);
    no(why == "cancelled" ? "cancelled" : "failed");
    busy_ = false, push();
  };
  signer_.create(key, safe([=](const std::string &why, const std::string &made) {
    if (!why.empty()) return bad(why);
    const std::string ours = unlock::normalKey(made);
    if (ours.empty()) return bad("no key");
    signer_.wrap(key, js::base64(*k), safe([=](const std::string &unwrapped, const std::string &wrapped) {
      if (!unwrapped.empty()) return bad(unwrapped);
      std::shared_ptr<Ephemeral> e;
      try {
        e = std::make_shared<Ephemeral>();
      } catch (const std::exception &) {
        return bad("failed");
      }
      const std::string bound = transcript({"add", phone, h_.self, key, nonce, pub, eph, ours, e->pub, sha256Hex(wrapped)});
      signer_.sign(key, bound, "unlock " + name(), "", safe([=](const std::string &unsigned_, const Json &r) {
        if (!unsigned_.empty() || phoneId() != phone) return bad(unsigned_.empty() ? "gone" : unsigned_);
        staged_ = Staged{phone, rid, key, pub, codeOf(pub, ours)};
        std::string box;
        try {
          std::string s = e->shared(eph, bound);
          box = seal(s, *k, bound, h_.random), wipe(s);
        } catch (const std::exception &) {
          return bad("failed");
        }
        send("key", Json{{"rid", rid}, {"key", key}, {"pub", ours}, {"eph", e->pub}, {"sig", r["sig"]}, {"kind", signer_.kind}, {"wrapped", wrapped}, {"box", box}});
        busy_ = false, push();
      }));
    }));
  }));
}

void PhoneKey::saved(const Json &m) {
  if (!staged_ || !m["rid"].is(staged_->rid) || !m["key"].is(staged_->key) || staged_->phone != phoneId()) return;
  const Staged s = *std::exchange(staged_, std::nullopt);
  if (!m["ok"].yes()) return removes(s.key);
  const Json old = kept();
  Json all = h_.settings()["phoneKeys"];
  if (all.kind() != Json::Object) all = Json{std::initializer_list<std::pair<std::string, Json>>{}};
  all.set(s.phone, Json{{"key", s.key}, {"pub", s.pub}, {"code", s.code}}), h_.keep(all);
  if (old.kind() != Json::Null) removes(old["key"].s());
  hi(), push();
}

void PhoneKey::open(bool automatic, Done done) {
  const auto no = [&](const char *why) { clock_.after(0, safe([done, why] { done(false, why); })); };
  if (!ready()) return no("off");
  if (busy_ || want_) return no("busy");
  if (automatic && clock_.now() < quietUntil_) return no("quiet");
  want_ = std::make_shared<Want>();
  want_->done = std::move(done), want_->key = kept()["key"].s(), want_->until = clock_.now() + kAsk;
  want_->timer = clock_.after(10000, [this] { end(false, "silent"); });
  send("want", Json{{"key", want_->key}});
}
void PhoneKey::end(bool ok, const std::string &why) {
  const auto w = std::exchange(want_, nullptr);
  if (!w) return;
  clock_.cancel(w->timer);
  if (why == "cancelled") quietUntil_ = clock_.now() + kQuiet;
  else if (ok) quietUntil_ = 0;
  push();
  clock_.after(0, safe([w, ok, why] { w->done(ok, why); }));
}

void PhoneKey::asked(const Json &m) {
  const auto w = want_;
  const Json k = kept();
  const std::string key = k["key"].s();
  if (!w || w->asked || clock_.now() > w->until || k.kind() == Json::Null || w->key != key || !ready()) return;
  const std::string nonce = str(m["nonce"], 64), wrapped = b64(m["wrapped"], 2000), eph = b64(m["eph"], 200), sig = b64(m["sig"], 400), phone = phoneId();
  const auto no = [this, nonce](const std::string &why) { send("no", Json{{"nonce", nonce}, {"why", why}}), end(false, why); };
  if (!nonceOk(nonce) || wrapped.empty() || eph.empty() || sig.empty()) return;
  // The phone itself, not something that only speaks on its connection.
  if (!signedBy(k["pub"].s(), transcript({"ask", phone, h_.self, key, nonce, eph, sha256Hex(wrapped)}), sig)) return no("phone");
  w->asked = true;
  clock_.cancel(w->timer);
  busy_ = true, push();
  if (h_.prompt) h_.prompt();
  const auto bad = [=](const std::string &why) {
    if (want_ == w) {
      if (why == "gone") send("forget", Json{{"key", key}}), drop(); // new fingerprints: add it again
      no(why == "cancelled" || why == "gone" ? why : "failed");
    }
    busy_ = false, push();
  };
  std::shared_ptr<Ephemeral> e;
  try {
    e = std::make_shared<Ephemeral>();
  } catch (const std::exception &) {
    return bad("failed");
  }
  const std::string bound = transcript({"open", phone, h_.self, key, nonce, eph, e->pub});
  signer_.sign(key, bound, "unlock " + name(), wrapped, safe([=](const std::string &why, const Json &r) {
    if (!why.empty()) return bad(why);
    if (want_ != w) return void((busy_ = false, push()));
    std::string secret = js::unbase64(r["k"].s()), box;
    if (secret.size() != 32) return bad("failed");
    try {
      std::string s = e->shared(eph, bound);
      box = seal(s, secret, bound, h_.random), wipe(s);
    } catch (const std::exception &) {
      return wipe(secret), bad("failed");
    }
    wipe(secret);
    send("sign", Json{{"nonce", nonce}, {"eph", e->pub}, {"sig", r["sig"]}, {"box", box}});
    w->timer = clock_.after(35000, [this] { end(false, "silent"); });
    busy_ = false, push();
  }));
}

} // namespace td
