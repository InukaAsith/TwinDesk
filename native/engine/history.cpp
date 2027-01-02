// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "history.h"
#include "crypto.h"
#include "disk.h"
#include "jstext.h"
#include "safe.h"
#include "store.h"
#include <cerrno>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/x509.h>
#ifndef _WIN32
#include <fcntl.h>
#include <unistd.h>
#endif

namespace td {

namespace {

constexpr int64_t kDay = 86400000;
constexpr size_t kNonce = 12, kTag = 16, kSeen = 5000;
constexpr int kNotifs = 50;
const Json kObject{std::initializer_list<std::pair<std::string, Json>>{}};

const unsigned char *raw(const std::string &s) { return reinterpret_cast<const unsigned char *>(s.data()); }
unsigned char *raw(std::string &s) { return reinterpret_cast<unsigned char *>(s.data()); }

int daysOf(const Json &v) { // 0: not one of them
  const double d = js::number(v);
  return d == 1 || d == 7 || d == 30 || d == 365 ? int(d) : 0;
}

// Newest first, the same item (its id, else its time and text) once.
template <class T, class At, class Key> std::vector<T> merge(std::vector<T> a, std::vector<T> b, double max, At at, Key key) {
  a.insert(a.end(), std::make_move_iterator(b.begin()), std::make_move_iterator(b.end()));
  std::stable_sort(a.begin(), a.end(), [&](const T &p, const T &q) { return at(p) > at(q); });
  std::set<std::string> seen;
  std::vector<T> out;
  for (T &x : a) {
    if (!seen.insert(key(x)).second) continue;
    out.push_back(std::move(x));
    if (double(out.size()) >= max) break;
  }
  return out;
}
double atOf(const Json &x) { return js::number(x["at"]); }
std::string keyOf(const Json &x) {
  if (js::truthy(x["id"])) return "i" + js::str(x["id"]);
  const Json &t = x["text"];
  return "t" + js::str(x["at"]) + ":" + (js::truthy(t) ? js::str(t) : js::orNone(x["title"]));
}
// What a removed one leaves in the log while it's sealed: {at, gone: {id} | {text, dir}}.
bool same(const Json &x, const Json &gone) { return js::truthy(gone["id"]) ? js::str(x["id"]) == js::str(gone["id"]) : !js::truthy(x["id"]) && x["text"].s() == gone["text"].s() && x["dir"].s() == gone["dir"].s(); }
Json goneOf(const Json &x) { return js::truthy(x["id"]) ? Json{{"id", x["id"]}} : Json{{"text", x["text"]}, {"dir", x["dir"]}}; }
Json merge(const Json &a, const Json &b, double max) { return merge(a.list(), b.list(), max, atOf, keyOf); }

// What's kept of each.
Json pick(const clip::Item &i) { // null: a picture isn't
  if (i.picture) return {};
  Json o{{"dir", i.dir}, {"at", i.at}, {"text", js::cut(i.text, 20000)}, {"size", i.size}};
  if (i.pinned) o.set("pinned", true);
  return o;
}
Json pick(const Json &n) {
  if (!js::truthy(n["at"])) return {};
  Json o = kObject;
  for (const char *k : {"id", "app", "appName", "title", "subtitle", "body", "at"}) if (n.has(k)) o.set(k, n[k]);
  return o;
}

// ---- the sealing: an X25519 agreement with a key made for the line, HKDF-SHA256, AES-256-GCM ----

struct Pkey {
  EVP_PKEY *k;
  explicit Pkey(EVP_PKEY *x) : k(x) {}
  ~Pkey() { EVP_PKEY_free(k); }
  Pkey(const Pkey &) = delete;
  Pkey &operator=(const Pkey &) = delete;
};
const std::string kPubHead = unhex("302a300506032b656e032100"), kPrivHead = unhex("302e020100300506032b656e04220420"); // X25519's, in DER

[[noreturn]] void fail(const char *what) { throw std::runtime_error(what); }
std::string spki(EVP_PKEY *k) {
  std::string b(32, 0);
  size_t n = b.size();
  if (EVP_PKEY_get_raw_public_key(k, raw(b), &n) != 1 || n != 32) fail("no key");
  return kPubHead + b;
}
EVP_PKEY *fresh() {
  EVP_PKEY *k = nullptr;
  EVP_PKEY_CTX *c = EVP_PKEY_CTX_new_id(EVP_PKEY_X25519, nullptr);
  const bool ok = c && EVP_PKEY_keygen_init(c) == 1 && EVP_PKEY_keygen(c, &k) == 1;
  EVP_PKEY_CTX_free(c);
  return ok ? k : nullptr;
}
EVP_PKEY *publicOf(const std::string &der) { // null: not an X25519 one
  return der.size() == 44 && der.compare(0, 12, kPubHead) == 0 ? EVP_PKEY_new_raw_public_key(EVP_PKEY_X25519, nullptr, raw(der) + 12, 32) : nullptr;
}
std::string hmac(const std::string &key, const std::string &m) {
  unsigned char o[32];
  unsigned n = 0;
  if (!HMAC(EVP_sha256(), key.data(), int(key.size()), raw(m), m.size(), o, &n)) fail("no hash");
  return {reinterpret_cast<char *>(o), n};
}
std::string agree(EVP_PKEY *mine, EVP_PKEY *theirs) { // the line's key
  std::string s(32, 0);
  size_t n = s.size();
  EVP_PKEY_CTX *c = EVP_PKEY_CTX_new(mine, nullptr);
  const bool ok = c && EVP_PKEY_derive_init(c) == 1 && EVP_PKEY_derive_set_peer(c, theirs) == 1 && EVP_PKEY_derive(c, raw(s), &n) == 1 && n == 32;
  EVP_PKEY_CTX_free(c);
  if (!ok) fail("no key");
  return hmac(hmac(std::string(32, 0), s), std::string("twindesk history") + '\x01'); // HKDF: 32 bytes are its first block
}
struct Cipher {
  EVP_CIPHER_CTX *c = EVP_CIPHER_CTX_new();
  ~Cipher() { EVP_CIPHER_CTX_free(c); }
};
std::string encrypt(const std::string &key, const std::string &iv, const std::string &s) { // with its tag after it
  Cipher x;
  std::string o(s.size() + kTag, 0);
  int n = 0, m = 0;
  if (EVP_EncryptInit_ex(x.c, EVP_aes_256_gcm(), nullptr, raw(key), raw(iv)) != 1 || EVP_EncryptUpdate(x.c, raw(o), &n, raw(s), int(s.size())) != 1 ||
      EVP_EncryptFinal_ex(x.c, raw(o) + n, &m) != 1 || EVP_CIPHER_CTX_ctrl(x.c, EVP_CTRL_GCM_GET_TAG, int(kTag), raw(o) + s.size()) != 1) fail("not sealed");
  return o;
}
std::string decrypt(const std::string &key, const std::string &iv, std::string b) {
  if (b.size() < kTag || iv.size() != kNonce) fail("not one of ours");
  std::string tag = b.substr(b.size() - kTag);
  b.resize(b.size() - kTag);
  Cipher x;
  std::string o(b.size() + 1, 0);
  int n = 0, m = 0;
  if (EVP_DecryptInit_ex(x.c, EVP_aes_256_gcm(), nullptr, raw(key), raw(iv)) != 1 || EVP_DecryptUpdate(x.c, raw(o), &n, raw(b), int(b.size())) != 1 ||
      EVP_CIPHER_CTX_ctrl(x.c, EVP_CTRL_GCM_SET_TAG, int(kTag), raw(tag)) != 1 || EVP_DecryptFinal_ex(x.c, raw(o) + n, &m) != 1) fail("another key's");
  o.resize(b.size());
  return o;
}

// Only this user's to read from the moment it's there.
void write(const std::filesystem::path &p, const std::string &s, bool after = false) {
#ifdef _WIN32
  std::ofstream f(p, std::ios::binary | (after ? std::ios::app : std::ios::trunc));
  f << s;
  f.flush();
  if (!f) throw std::runtime_error(fileError(errno, "open", p.u8string()));
#else
  const int f = open(p.c_str(), O_WRONLY | O_CREAT | O_CLOEXEC | (after ? O_APPEND : O_TRUNC), 0600);
  if (f < 0) throw std::runtime_error(fileError(errno, "open", p.string()));
  int e = 0;
  for (size_t k = 0; k < s.size() && !e;) {
    const ssize_t n = ::write(f, s.data() + k, s.size() - k);
    if (n > 0) k += size_t(n);
    else if (errno != EINTR) e = errno;
  }
  close(f);
  if (e) throw std::runtime_error(fileError(e, "write"));
#endif
}
void drop(const std::filesystem::path &p) {
  std::error_code e;
  std::filesystem::remove(p, e);
}

} // namespace

HistKeep::Wrap HistKeep::wrap(Safe &s) { // as Electron's safeStorage was given it: base64, as text
  return {[&s](const std::string &b) {
            const auto o = s.seal(js::base64(b));
            if (!o) fail("Error while encrypting the text provided to safeStorage.encryptString. Encryption is not available.");
            return *o;
          },
          [&s](const std::string &b) {
            const auto o = s.open(b);
            if (!o) fail("Error while decrypting the ciphertext provided to safeStorage.decryptString.");
            return js::unbase64(*o);
          }};
}
HistKeep::HistKeep(const std::filesystem::path &dir, const std::string &name, Wrap w, size_t max)
    : file_(dir / (name + ".hist")), keyFile_(dir / (name + ".key")), wrap_(std::move(w)), max_(max) {}

void HistKeep::setOn(bool on, int days) {
  days_ = days;
  if (on && !on_) {
    if (pub().empty()) makeKeys(); // first: if this throws, the next time has to try again, not see itself on
    on_ = true;
  } else if (!on && on_) on_ = false, forget();
}
std::string HistKeep::pub() const {
  const std::string der = js::unbase64(Store(keyFile_.parent_path()).read(keyFile_.filename().u8string(), {})["pub"].s());
  const Pkey k(publicOf(der));
  return k.k ? der : "";
}
void HistKeep::makeKeys() {
  const Pkey k(fresh());
  std::string priv(32, 0);
  size_t n = priv.size();
  if (!k.k || EVP_PKEY_get_raw_private_key(k.k, raw(priv), &n) != 1) fail("no key");
  const std::string pub = js::base64(spki(k.k)), wrapped = js::base64(wrap_.encrypt(kPrivHead + priv));
  std::error_code e;
  std::filesystem::create_directories(keyFile_.parent_path(), e);
  write(keyFile_, Json{{"v", 1}, {"pub", pub}, {"priv", wrapped}}.text());
}
Json HistKeep::seal(const Json &items) const {
  const std::string der = pub();
  if (der.empty()) fail("no key");
  const Pkey theirs(publicOf(der)), once(fresh());
  if (!theirs.k || !once.k) fail("no key");
  const std::string iv = unhex(randomHex(int(kNonce)));
  double t = -INFINITY;
  for (const Json &x : items.list()) t = std::max(t, atOf(x));
  return Json{{"t", t}, {"k", js::base64(spki(once.k))}, {"n", js::base64(iv)}, {"c", js::base64(encrypt(agree(once.k, theirs.k), iv, items.text()))}};
}
Json HistKeep::open(const Json &rec, const std::string &priv) const {
  const Pkey mine(EVP_PKEY_new_raw_private_key(EVP_PKEY_X25519, nullptr, raw(priv), 32)), theirs(publicOf(js::unbase64(rec["k"].s())));
  if (!mine.k || !theirs.k) fail("no key");
  Json o;
  if (!Json::parse(decrypt(agree(mine.k, theirs.k), js::unbase64(rec["n"].s()), js::unbase64(rec["c"].s())), o) || o.kind() != Json::Array) fail("not a list");
  return o;
}
std::vector<std::string> HistKeep::lines() const {
  std::ifstream f(file_, std::ios::binary);
  std::vector<std::string> o;
  for (std::string l; std::getline(f, l);) if (!l.empty()) o.push_back(std::move(l));
  return o;
}
bool HistKeep::old(const Json &x, int64_t now) const { return js::number(x) < double(now - days_ * kDay); }

void HistKeep::add(const Json &items) {
  if (!on_) return;
  Json l = Json::List{};
  for (const Json &x : items.list()) if (atOf(x) != 0) l.push(x);
  if (l.list().empty()) return;
  try {
    write(file_, seal(l).text() + "\n", true);
    if (unlocked_) unlocked_ = merge(l, *unlocked_, double(max_));
  } catch (const std::exception &) { // not kept this time
  }
}
Json HistKeep::unlock(int64_t now) {
  Json kept = Json::List{};
  if (!on_) return kept;
  if (unlocked_) {
    for (const Json &x : unlocked_->list()) if (!old(x["at"], now)) kept.push(x);
    return kept;
  }
  if (const auto sealed = lines(); !sealed.empty()) {
    const Json k = Store(keyFile_.parent_path()).read(keyFile_.filename().u8string(), {});
    std::string priv = wrap_.decrypt(js::unbase64(k["priv"].s()));
    if (priv.size() != 48 || priv.compare(0, 16, kPrivHead) != 0) fail("the key is broken");
    priv.erase(0, 16);
    std::vector<Json> all, gone;
    for (size_t n = sealed.size(); n--;) { // the newest line's first, as each was merged before what was there
      try {
        Json rec;
        if (!Json::parse(sealed[n], rec) || rec.kind() != Json::Object || (rec.has("t") && old(rec["t"], now))) continue;
        Json l = open(rec, priv);
        for (Json &x : l.items()) {
          if (x.has("gone")) gone.push_back(x["gone"]);
          else if (std::none_of(gone.begin(), gone.end(), [&](const Json &g) { return same(x, g); })) all.push_back(std::move(x));
        }
      } catch (const std::exception &) { // a broken line: skipped
      }
    }
    OPENSSL_cleanse(priv.data(), priv.size());
    all = merge(std::move(all), {}, INFINITY, atOf, keyOf);
    for (Json &x : all) if (kept.list().size() < max_ && !old(x["at"], now)) kept.push(std::move(x));
  }
  unlocked_ = kept;
  compact(); // one line again, without the old ones
  return kept;
}
void HistKeep::prune(int64_t now) {
  if (!on_) return;
  const auto l = lines();
  std::string keep;
  size_t n = 0;
  for (const std::string &x : l) {
    Json rec;
    if (Json::parse(x, rec) && rec.has("t") && !old(rec["t"], now)) keep += x + "\n", n++;
  }
  try {
    if (n != l.size()) write(file_, keep);
  } catch (const std::exception &) {
  }
}
void HistKeep::compact() {
  if (unlocked_->list().empty()) return drop(file_);
  auto tmp = file_;
  tmp += ".tmp";
  try {
    write(tmp, seal(*unlocked_).text() + "\n");
    std::filesystem::rename(tmp, file_);
  } catch (const std::exception &) { // the log stays as it was
  }
}
void HistKeep::clear() {
  if (on_) unlocked_ = Json(Json::List{});
  else unlocked_.reset();
  drop(file_);
}
void HistKeep::remove(const Json &items) {
  if (!on_ || items.list().empty()) return;
  if (unlocked_) {
    auto &l = unlocked_->items();
    l.erase(std::remove_if(l.begin(), l.end(), [&](const Json &x) { return std::any_of(items.list().begin(), items.list().end(), [&](const Json &i) { return same(x, goneOf(i)); }); }), l.end());
    return compact();
  }
  Json l = Json::List{}; // still sealed: the log says it, and the next opening leaves them out
  for (const Json &x : items.list()) if (atOf(x) != 0) l.push(Json{{"at", x["at"]}, {"gone", goneOf(x)}});
  try {
    if (!l.list().empty()) write(file_, seal(l).text() + "\n", true);
  } catch (const std::exception &) {
  }
}
void HistKeep::forget() { unlocked_.reset(), drop(file_), drop(keyFile_); }

// ---- both, and the page ----

HistoryKeeper::HistoryKeeper(const std::filesystem::path &dir, HistKeep::Wrap w, Hooks h)
    : dir_(dir), h_(std::move(h)), parts_{{HistKeep(dir, "clipboard", w)}, {HistKeep(dir, "notifications", w)}} {
  const Json was = Store(dir_).read("history.json", {}), list = h_.notifs();
  for (const auto &[k, v] : was.map()) cfg_.set(k, v);
  for (const Json &n : list.list()) seen_.insert(js::str(n["id"]));
  if (!js::truthy(cfg_["save"])) return;
  later([this, days = daysOf(cfg_["days"]), now = h_.now()] {
    std::string bad;
    for (Part &p : parts_) {
      try {
        p.keep.setOn(true, days ? days : 7), p.keep.prune(now);
      } catch (const std::exception &e) { bad = e.what(); }
    }
    if (!bad.empty()) back([this, bad] { error_ = "History can’t be kept: " + bad, cfg_.set("save", false), h_.change(); });
  });
}
HistoryKeeper::~HistoryKeeper() {
  alive_.reset();
  {
    std::lock_guard<std::mutex> g(lock_);
    over_ = true;
  }
  wake_.notify_one();
  if (thread_.joinable()) thread_.join();
}
void HistoryKeeper::later(std::function<void()> job) {
  std::lock_guard<std::mutex> g(lock_);
  jobs_.push_back(std::move(job));
  if (!thread_.joinable()) thread_ = std::thread([this] { work(); }); // most never turn it on
  wake_.notify_one();
}
void HistoryKeeper::work() {
  std::unique_lock<std::mutex> g(lock_);
  for (;;) {
    wake_.wait(g, [this] { return over_ || !jobs_.empty(); });
    if (jobs_.empty()) return;
    const auto job = std::move(jobs_.front());
    jobs_.pop_front();
    g.unlock();
    job();
    g.lock();
  }
}
void HistoryKeeper::back(std::function<void()> fn) {
  h_.post([w = std::weak_ptr<int>(alive_), fn = std::move(fn)] { if (w.lock()) fn(); });
}
void HistoryKeeper::save() { // small, and only when the person changes it
  auto tmp = dir_ / ("history.json." + randomHex(4) + ".tmp");
  std::error_code e;
  std::filesystem::create_directories(dir_, e);
  try {
    write(tmp, cfg_.text());
    std::filesystem::rename(tmp, dir_ / "history.json");
  } catch (const std::exception &) { // this session's only
    drop(tmp);
  }
}

void HistoryKeeper::remembered(const clip::Item &top) {
  if (!js::truthy(cfg_["save"])) return;
  if (Json x = pick(top); js::truthy(x)) later([this, l = Json(Json::List{std::move(x)})] { parts_[Clip].keep.add(l); });
}
void HistoryKeeper::fresh(const Json &items) {
  std::vector<const Json *> l;
  for (const Json &n : items.list()) if (js::truthy(n["id"]) && !seen_.count(js::str(n["id"]))) l.push_back(&n);
  if (l.empty()) return;
  Json kept = Json::List{};
  for (const Json *n : l) {
    seen_.insert(js::str((*n)["id"]));
    if (Json x = pick(*n); js::truthy(x)) kept.push(std::move(x));
  }
  if (seen_.size() > kSeen) {
    seen_.clear();
    for (const Json &n : items.list()) seen_.insert(js::str(n["id"]));
  }
  if (js::truthy(cfg_["save"]) && !kept.list().empty()) later([this, kept = std::move(kept)] { parts_[Notifs].keep.add(kept); });
}
void HistoryKeeper::cleared(What w) {
  parts_[w].gone++;
  if (js::truthy(cfg_["save"])) later([this, w] { parts_[w].keep.clear(); });
}
void HistoryKeeper::removed(const clip::Item &i) {
  if (!js::truthy(cfg_["save"])) return;
  if (Json x = pick(i); js::truthy(x)) later([this, l = Json(Json::List{std::move(x)})] { parts_[Clip].keep.remove(l); });
}
void HistoryKeeper::removed(const Json &notifs) {
  Json l = Json::List{};
  for (const Json &n : notifs.list()) if (Json x = pick(n); js::truthy(x)) l.push(std::move(x));
  if (js::truthy(cfg_["save"]) && !l.list().empty()) later([this, l = std::move(l)] { parts_[Notifs].keep.remove(l); });
}

Json HistoryKeeper::now(What w) const {
  Json o = Json::List{};
  const Json l = w == Notifs ? h_.notifs() : Json();
  if (w == Clip) for (const clip::Item &i : h_.clips()) { if (Json x = pick(i); js::truthy(x)) o.push(std::move(x)); }
  else for (const Json &n : l.list()) if (Json x = pick(n); js::truthy(x)) o.push(std::move(x));
  return o;
}
void HistoryKeeper::set(const Json &r, std::function<void()> done) {
  if (r.has("save")) cfg_.set("save", r["save"].yes());
  if (r.has("days") && daysOf(r["days"])) cfg_.set("days", daysOf(r["days"]));
  save();
  const bool on = js::truthy(cfg_["save"]);
  if (!on) for (Part &p : parts_) p.open = false, p.gone++;
  if (!on && !thread_.joinable()) return done(); // it never was
  struct Way {
    Json now[2];
    bool open[2];
  };
  auto w = std::make_shared<Way>();
  if (on) for (const What k : {Clip, Notifs}) w->now[k] = now(k), w->open[k] = parts_[k].open; // what's in the lists now is kept from here on
  const int days = daysOf(cfg_["days"]);
  later([this, w, on, days = days ? days : 7, at = h_.now(), done = std::move(done)] {
    bool keeps = on;
    std::string bad;
    for (int k = 0; k < 2; k++) {
      HistKeep &keep = parts_[k].keep;
      try {
        keep.setOn(keeps, days);
      } catch (const std::exception &e) { bad = e.what(), keeps = false; }
      if (!keeps) continue;
      if (!w->open[k]) keep.add(w->now[k]);
      keep.prune(at);
    }
    back([this, bad, done] {
      if (!bad.empty()) {
        error_ = "History can’t be kept: " + bad, cfg_.set("save", false);
        save();
        for (Part &p : parts_) p.open = false;
      }
      done();
    });
  });
}
std::vector<clip::Item> HistoryKeeper::joined(std::vector<clip::Item> cur, const Json &kept, double max) {
  std::vector<clip::Item> old;
  for (const Json &x : kept.list()) {
    clip::Item i;
    i.dir = x["dir"].s(), i.at = atOf(x), i.text = x["text"].s(), i.size = size_t(std::max(0.0, x["size"].num())), i.pinned = js::truthy(x["pinned"]);
    old.push_back(std::move(i));
  }
  return merge(std::move(cur), std::move(old), max, [](const clip::Item &i) { return i.at; }, [](const clip::Item &i) { return "t" + Json::number(i.at) + ":" + i.text; });
}
// The kept ones back into the page's list, once a session for each.
void HistoryKeeper::unlock(What w, std::function<void()> done) {
  if (!js::truthy(cfg_["save"]) || parts_[w].open) return done();
  later([this, w, gone = parts_[w].gone, now = h_.now(), done = std::move(done)] {
    Json kept;
    std::string bad;
    try {
      kept = parts_[w].keep.unlock(now);
    } catch (const std::exception &e) { bad = e.what(); }
    back([this, w, gone, kept, bad, done] {
      Part &p = parts_[w];
      if (!bad.empty()) return error_ = "The saved history couldn’t be opened: " + bad, done();
      if (p.open || !js::truthy(cfg_["save"])) return done();
      p.open = true, error_.clear();
      if (p.gone != gone) return done(); // cleared meanwhile
      if (w == Notifs) return h_.putNotifs(merge(h_.notifs(), kept, kNotifs)), done();
      const double size = h_.size();
      h_.putClips([kept, max = size > 0 || size < 0 ? size : 20](std::vector<clip::Item> cur) { return joined(std::move(cur), kept, max); });
      done();
    });
  });
}
void HistoryKeeper::act(const Json &r, std::function<void(const Json &)> done) {
  const auto end = [this, done = std::move(done)] {
    h_.change();
    if (done) done(view());
  };
  if (r["do"].is("set")) return set(r, end);
  if (r["do"].is("unlock")) return unlock(r["what"].is("notifs") ? Notifs : Clip, end);
  if (r["do"].is("clear")) for (const What w : {Clip, Notifs}) cleared(w);
  if (thread_.joinable()) after(end);
  else end();
}
void HistoryKeeper::after(std::function<void()> done) {
  later([this, done = std::move(done)] { back(done); });
}
Json HistoryKeeper::view() const {
  return Json{{"save", js::truthy(cfg_["save"])}, {"days", cfg_["days"]}, {"error", error_}, {"open", Json{{"clip", parts_[Clip].open}, {"notifs", parts_[Notifs].open}}}};
}

} // namespace td
