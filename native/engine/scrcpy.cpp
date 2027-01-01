// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "scrcpy.h"
#include "packets.h"
#include "crypto.h"
#include "js.h"
#include "net.h"
#include "web.h"
#include <algorithm>
#include <cmath>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <mutex>
#include <regex>

namespace td {

namespace {

constexpr const char *kJar = "/data/local/tmp/twindesk-scrcpy-server.jar", *kRelay = "/data/local/tmp/twindesk-relay.jar";
constexpr uint32_t kH264 = 0x68323634;
constexpr const char *kOwn = "com.twindesk.android";

Scrcpy::Why local(std::string key, Json vars = Json({})) {
  std::string s = key;
  for (const auto &[k, v] : vars.map()) {
    const std::string what = "{" + k + "}";
    if (const size_t at = s.find(what); at != std::string::npos) s.replace(at, what.size(), js::str(v));
  }
  return {std::move(s), std::move(key), std::move(vars)};
}
std::string trim(const std::string &s) {
  const size_t a = s.find_first_not_of(" \t\r\n\v\f"), b = s.find_last_not_of(" \t\r\n\v\f");
  return a == std::string::npos ? "" : s.substr(a, b - a + 1);
}
std::string words(const Adb::Result &r) {
  const std::string e = trim(r.err);
  return e.empty() ? trim(r.out) : e;
}
bool loud(const std::string &s) { return s.find("ERROR") != std::string::npos || s.find("Exception") != std::string::npos; }

// Each jar goes to a phone once, however many sessions want it, on whichever thread they are: one mustn't be replaced
// while another runs it.
struct Pushes {
  struct One {
    bool sent = false;
    std::vector<std::function<void(const Adb::Result &)>> waiting;
  };
  std::mutex lock;
  std::map<std::string, One> all;
  std::set<std::string> noOpus; // phones that couldn't make it
  std::set<std::string> noOwn;  // phones whose TwinDesk couldn't do it
};
Pushes &pushes() {
  static Pushes p;
  return p;
}
void push(Loop &loop, Adb &adb, const std::string &serial, const std::string &from, const char *to, std::weak_ptr<bool> alive, std::function<void(const Adb::Result &)> done) {
  const std::string name = serial + "\n" + to;
  // Told on the loop of who asked, wherever it was pushed from. The loops outlive everything on them.
  const auto told = [&loop, alive, done = std::move(done)](const Adb::Result &r) {
    loop.post([alive, done, r] { if (!alive.expired()) done(r); });
  };
  {
    std::lock_guard<std::mutex> l(pushes().lock);
    const auto [i, fresh] = pushes().all.try_emplace(name);
    if (i->second.sent) return told({0, "", ""});
    i->second.waiting.push_back(told);
    if (!fresh) return;
  }
  // Whoever pushes may end before the others: the last one to let go of this says it wasn't done.
  struct Told {
    std::string name;
    bool said = false;
    void tell(const Adb::Result &r) {
      if (std::exchange(said, true)) return;
      std::vector<std::function<void(const Adb::Result &)>> l;
      {
        std::lock_guard<std::mutex> g(pushes().lock);
        const auto i = pushes().all.find(name);
        l.swap(i->second.waiting);
        if (r.code == 0) i->second.sent = true;
        else pushes().all.erase(i);
      }
      for (const auto &fn : l) fn(r);
    }
    ~Told() { tell({-1, "", "stopped"}); }
  };
  const auto it = std::make_shared<Told>();
  it->name = name;
  adb.push(serial, from, to, [it](const Adb::Result &r) { it->tell(r); });
}

// AES-128-GCM with the relay's nonce: the direction, then a count.
std::string gcm(bool seal, const std::string &key, int dir, uint64_t n, std::string_view b) {
  unsigned char iv[12] = {};
  iv[0] = uint8_t(dir);
  for (int k = 0; k < 8; k++) iv[11 - k] = uint8_t(n >> (8 * k));
  const std::unique_ptr<EVP_CIPHER_CTX, decltype(&EVP_CIPHER_CTX_free)> c(EVP_CIPHER_CTX_new(), EVP_CIPHER_CTX_free);
  const size_t size = seal ? b.size() : b.size() - 16;
  std::string o(size + (seal ? 16 : 0), 0);
  auto *to = reinterpret_cast<unsigned char *>(o.data());
  const auto *from = reinterpret_cast<const unsigned char *>(b.data());
  int len = 0, end = 0;
  bool ok = c && EVP_CipherInit_ex(c.get(), EVP_aes_128_gcm(), nullptr, reinterpret_cast<const unsigned char *>(key.data()), iv, seal);
  if (ok && !seal) ok = EVP_CIPHER_CTX_ctrl(c.get(), EVP_CTRL_GCM_SET_TAG, 16, const_cast<unsigned char *>(from + size));
  ok = ok && (!size || EVP_CipherUpdate(c.get(), to, &len, from, int(size)));
  unsigned char none[16];
  ok = ok && EVP_CipherFinal_ex(c.get(), size ? to + len : none, &end);
  if (ok && seal) ok = EVP_CIPHER_CTX_ctrl(c.get(), EVP_CTRL_GCM_GET_TAG, 16, to + size);
  if (!ok) throw std::runtime_error("seal");
  return o;
}

void u16(std::string &b, int v) { b += char(v >> 8), b += char(v); }
void u32(std::string &b, uint32_t v) { b += char(v >> 24), b += char(v >> 16), b += char(v >> 8), b += char(v); }
void u64(std::string &b, uint64_t v) { u32(b, uint32_t(v >> 32)), u32(b, uint32_t(v)); }
uint32_t get32(std::string_view b) { return uint32_t(uint8_t(b[0])) << 24 | uint32_t(uint8_t(b[1])) << 16 | uint32_t(uint8_t(b[2])) << 8 | uint8_t(b[3]); }
int32_t whole(double v) { return std::isfinite(v) ? int32_t(std::max(-2147483648.0, std::min(2147483647.0, std::floor(v + 0.5)))) : 0; }
int low(double v) { return std::isfinite(v) ? int(int64_t(std::fmod(std::trunc(v), 65536)) & 0xffff) : 0; } // v & 0xffff

} // namespace

// ---- a connection to the phone ----

// Everything it hears is kept until it's taken. Sealed: the relay's salt first, then frames each way.
class Scrcpy::Wire {
public:
  struct Told {
    std::function<void()> open;
    std::function<void(const std::string &why)> failed; // it never came up
    std::function<void()> heard;
    std::function<void()> closed;
  };
  Wire(Loop &loop, const std::string &host, int port, std::string key, Told t) : loop_(loop), key_(std::move(key)), sealed_(!key_.empty()), t_(std::move(t)), where_(host + ":" + std::to_string(port)) {
    fd_ = net::socket(AF_INET, SOCK_STREAM);
    sockaddr_in a{};
    a.sin_family = AF_INET, a.sin_port = htons(uint16_t(port));
    if (fd_ >= 0 && inet_pton(AF_INET, host.c_str(), &a.sin_addr) == 1) {
      nonblock(fd_);
#ifdef SO_NOSIGPIPE
      net::set(fd_, SOL_SOCKET, SO_NOSIGPIPE);
#endif
      if (net::connect(fd_, reinterpret_cast<sockaddr *>(&a), sizeof a) == 0 || net::pending(net::error())) {
        loop_.watch(fd_, true, [this](bool r, bool w) { ready(r, w); });
        if (sealed_) timer_ = loop_.after(3000, [this] { timer_ = 0, fail("timed out"); });
        return;
      }
    }
    const std::string why = netError(net::error());
    timer_ = loop_.after(0, [this, why] { timer_ = 0, fail("connect " + why + " " + where_); });
  }
  ~Wire() { shut(); }

  std::string in; // heard, and not taken yet
  size_t at = 0;
  bool up() const { return up_; }
  bool over() const { return over_; }
  void tell(Told t) { t_ = std::move(t); }

  void write(std::string_view b) {
    if (fd_ < 0 || !up_) return;
    if (!sealed_) out_ += b;
    else for (size_t k = 0; k < b.size(); k += 256 * 1024) seal(b.substr(k, 256 * 1024));
    flush();
  }

private:
  void seal(std::string_view b) {
    const std::string c = gcm(true, key_, 0, tx_++, b);
    u32(out_, uint32_t(c.size()));
    out_ += c;
  }
  void flush() {
    while (sent_ < out_.size()) {
      const ssize_t n = net::send(fd_, out_.data() + sent_, out_.size() - sent_);
      if (n <= 0) {
        if (n < 0 && net::again(net::error())) break;
        // Its end comes by reading: what it said before is still to be heard.
        out_.clear(), sent_ = 0;
        break;
      }
      sent_ += size_t(n);
    }
    if (sent_ == out_.size()) out_.clear(), sent_ = 0;
    else if (sent_ > 1 << 20) out_.erase(0, sent_), sent_ = 0;
    loop_.want(fd_, true, !out_.empty());
  }
  void ready(bool r, bool) {
    if (!connected_) {
      if (const int e = net::failed(fd_)) return fail("connect " + netError(e) + " " + where_);
      connected_ = true;
      loop_.want(fd_, true, false);
      if (!sealed_) return opened();
      return;
    }
    const std::weak_ptr<bool> alive = alive_;
    if (!out_.empty()) flush();
    if (!r) return;
    char b[65536];
    bool some = false, ended = false;
    for (int k = 0; k < 16; k++) { // the rest at the next turn: a big picture doesn't hold everything else
      const ssize_t n = net::recv(fd_, b, sizeof b);
      if (n < 0 && net::again(net::error())) break;
      if (n <= 0) { ended = true; break; }
      if (!sealed_) in.append(b, size_t(n)), some = true;
      else {
        raw_.append(b, size_t(n));
        const size_t before = in.size();
        if (!unseal()) ended = true;
        if (alive.expired()) return;
        some |= in.size() > before;
        if (ended) break;
      }
    }
    if (some) if (const auto fn = t_.heard) fn(); // told by a copy: it may put another in its place
    if (alive.expired() || !ended) return;
    if (!up_) return fail("closed");
    end();
  }
  bool unseal() { // false: it isn't as it should be
    size_t k = 0;
    const std::weak_ptr<bool> alive = alive_;
    if (!up_) {
      if (raw_.size() < 16) return true;
      unsigned char h[32];
      unsigned n = 0;
      HMAC(EVP_sha256(), key_.data(), int(key_.size()), reinterpret_cast<const unsigned char *>(raw_.data()), 16, h, &n);
      key_.assign(reinterpret_cast<char *>(h), 16);
      raw_.erase(0, 16);
      seal("TDR1"), flush();
      opened();
      if (alive.expired()) return true;
    }
    bool ok = true;
    while (raw_.size() - k >= 4) {
      const size_t n = get32(std::string_view(raw_).substr(k));
      if (n < 16 || n > 4u << 20) { ok = false; break; } // the relay's own are at most 64 KB
      if (raw_.size() - k < 4 + n) break;
      try { in += gcm(false, key_, 1, rx_++, std::string_view(raw_).substr(k + 4, n)); } catch (const std::exception &) { ok = false; break; }
      k += 4 + n;
    }
    raw_.erase(0, k);
    return ok;
  }
  void opened() {
    up_ = true;
    if (timer_) loop_.cancel(timer_);
    timer_ = 0;
    if (const auto fn = t_.open) fn();
  }
  void fail(const std::string &why) {
    shut(), over_ = true;
    if (const auto fn = t_.failed) fn(why);
  }
  void end() {
    shut(), over_ = true;
    if (const auto fn = t_.closed) fn();
  }
  void shut() {
    if (timer_) loop_.cancel(timer_);
    timer_ = 0;
    if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
    fd_ = -1;
  }

  Loop &loop_;
  std::string key_;
  const bool sealed_;
  Told t_;
  const std::string where_;
  int fd_ = -1, timer_ = 0;
  bool connected_ = false, up_ = false, over_ = false;
  std::string out_, raw_;
  size_t sent_ = 0;
  uint64_t tx_ = 0, rx_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// ---- starting ----

namespace {
std::string newId() {
  std::string s = randomHex(4);
  s[0] = "01234567"[s[0] <= '9' ? (s[0] - '0') & 7 : (s[0] - 'a' + 10) & 7];
  return s;
}
// Only a phone on wireless debugging ("1.2.3.4:5555") has an address to reach directly.
std::string directHost(const std::string &serial) {
  const size_t e = serial.find(':');
  if (e == std::string::npos || serial.size() == e + 1 || serial.find_first_not_of("0123456789", e + 1) != std::string::npos) return "";
  const std::string h = serial.substr(0, e);
  in_addr a;
  return inet_pton(AF_INET, h.c_str(), &a) == 1 ? h : "";
}
// What goes into the phone's shell: a word, never more than one.
bool plain(const std::string &s) { return s.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_./:-+,=") == std::string::npos; }
} // namespace

Scrcpy::Options Scrcpy::options(const Json &m) {
  Scrcpy::Options o;
  const auto text = [&](const char *k) { return m.has(k) ? std::optional<std::string>(m[k].s()) : std::nullopt; };
  if (m.has("video")) o.video = m["video"].yes();
  if (m.has("control")) o.control = m["control"].yes();
  o.audio = m["audio"].yes(), o.opus = m["opus"].yes(), o.flex = m["flex"].yes(), o.clipboardAutosync = m["clipboardAutosync"].yes();
  o.stayAwake = m["stayAwake"].yes(), o.keepActive = m["keepActive"].yes(), o.direct = m["direct"].yes(), o.lowLatency = m["lowLatency"].yes();
  o.cameraHighSpeed = m["cameraHighSpeed"].yes(), o.cameraTorch = m["cameraTorch"].yes(), o.powerOn = !m.has("powerOn") || m["powerOn"].yes();
  o.maxSize = m["maxSize"].i(), o.videoBitRate = m["videoBitRate"].i(), o.cameraFps = m["cameraFps"].i(), o.maxFps = m["maxFps"].num();
  o.newDisplay = text("newDisplay"), o.cameraId = text("cameraId");
  if (m.has("displayId")) o.displayId = m["displayId"].i();
  o.audioSource = m["audioSource"].s(), o.videoSource = m["videoSource"].s(), o.cameraFacing = m["cameraFacing"].s();
  o.own = m["own"].yes();
  o.cameraSize = m["cameraSize"].s(), o.cameraAspectRatio = m["cameraAspectRatio"].s();
  return o;
}

Scrcpy::Scrcpy(Loop &loop, Adb &adb, std::string serial, Options o, Hooks h) : loop_(loop), adb_(adb), serial_(std::move(serial)), scid_(newId()), o_(std::move(o)), h_(std::move(h)) {}
Scrcpy::~Scrcpy() {
  alive_.reset();
  if (!closed_ && starting_) close({}); // nobody hears of it
}

void Scrcpy::fail(const Why &w) {
  const auto done = std::exchange(done_, nullptr);
  const Why its = w;
  if (done) done(&its);
}

bool Scrcpy::gone() {
  if (closed_) fail(local("closed"));
  return closed_;
}

void Scrcpy::start(std::function<void(const Why *)> done) {
  done_ = std::move(done), starting_ = true;
  if (closed_) return loop_.post(safe([this] { gone(); }));
  bool can = o_.own && o_.videoSource != "camera";
  if (can) {
    std::lock_guard<std::mutex> g(pushes().lock);
    can = !pushes().noOwn.count(serial_);
  }
  can ? ours() : theirs();
}

// ---- the phone's TwinDesk instead of scrcpy's server ----

// It's in the app that's on the phone, and runs from there: nothing to copy.
void Scrcpy::ours() {
  own_ = true;
  adb_.shell(serial_, std::string("pm path ") + kOwn + " || pm path " + kOwn + ".preview", safe([this](const Adb::Result &r) {
    if (gone()) return;
    for (size_t at = 0; at < r.out.size() && apk_.empty();) { // package:/data/app/…/base.apk, and more of them if it's split
      const size_t e = std::min(r.out.find('\n', at), r.out.size());
      const std::string l = trim(r.out.substr(at, e - at));
      at = e + 1;
      if (l.rfind("package:/", 0) == 0 && l.size() > 17 && l.compare(l.size() - 9, 9, "/base.apk") == 0 && l.find_first_of(" '\"`$;&|<>()\\*?") == std::string::npos) apk_ = l.substr(8);
    }
    if (apk_.empty()) return void(retreat("TwinDesk isn’t on the phone"));
    host_ = directHost(serial_);
    if (host_.empty() && serial_.find("._adb") != std::string::npos) host_ = h_.host; // on the cable it stays on the cable
    if (h_.take && !host_.empty()) secret_ = randomHex(32);
    forward();
  }), 8000);
}

// Not up yet, and it won't be: scrcpy's. false: that's what is running already.
bool Scrcpy::retreat(const std::string &why) {
  if (closed_ || up_ || !own_) return false;
  log("the phone’s own TwinDesk can’t do it (" + why + "); scrcpy’s server");
  {
    std::lock_guard<std::mutex> g(pushes().lock);
    pushes().noOwn.insert(serial_);
  }
  own_ = false, secret_.clear(), host_.clear(), said_.clear();
  hear_.reset();
  endTake();
  if (timer_) loop_.cancel(std::exchange(timer_, 0));
  // Not here: this may be one of their own calls.
  struct Rest {
    std::vector<Stream> streams;
    std::unique_ptr<Wire> trying;
    std::unique_ptr<Program> server;
  };
  const auto rest = std::make_shared<Rest>();
  rest->streams = std::move(streams_), rest->trying = std::move(trying_), rest->server = std::move(server_);
  streams_.clear();
  for (auto &s : rest->streams) if (s.wire) s.wire->tell({});
  if (rest->trying) rest->trying->tell({});
  loop_.post(safe([this, rest] { theirs(); }));
  if (port_) adb_.unforward(serial_, std::exchange(port_, 0));
  return true;
}

// Its picture comes over TdStream from here on, and through adb whenever that carries nothing.
void Scrcpy::taken(int port) {
  if (tds_ || secret_.empty() || closed_ || port < 1 || port > 65535) return;
  in_ = std::make_unique<Packets>();
  const auto over = safe([this] { endTake(); });
  tds_ = h_.take(host_, port, secret_, safe([this](std::string_view b) {
    if (closed_ || !in_) return;
    const std::weak_ptr<bool> alive = alive_;
    const auto on = [&] { return !alive.expired() && !closed_ && in_; };
    if (in_->feed(b, [&](uint32_t w, uint32_t h) { return pictured(w, h), on(); }, [&](Frame &&f) { return pictured(std::move(f)), on(); }) == Packets::Rubbish) endTake();
  }), over);
}
void Scrcpy::endTake() {
  if (tds_) loop_.post([gone = std::move(tds_)] {}); // it may be what's calling
  tds_ = nullptr;
}

// The picture comes two ways, now this, now that, and starts anew on each with its size and setup. One that was still on its way when
// the other took over is left out, with what came before it.
void Scrcpy::pictured(uint32_t w, uint32_t h) {
  if (own_) return void(size_.emplace(w, h));
  width_ = w, height_ = h;
  if (h_.size) h_.size(w, h);
}
void Scrcpy::pictured(Frame &&f) {
  if (own_) {
    if (f.config) return void(setup_ = std::move(f));
    const bool sized = size_ && (size_->first != width_ || size_->second != height_);
    if (size_ && f.pts > newest_) width_ = size_->first, height_ = size_->second;
    size_.reset();
    auto setup = std::move(setup_);
    setup_.reset();
    if (f.pts <= newest_) return;
    newest_ = f.pts;
    const std::weak_ptr<bool> alive = alive_;
    if (sized && h_.size) h_.size(width_, height_);
    if (alive.expired() || closed_) return;
    if (setup && h_.video) h_.video(std::move(*setup));
    if (alive.expired() || closed_) return;
  }
  if (!f.config && !std::exchange(videoStarted_, true) && resize_) {
    const std::pair<int, int> r = *resize_;
    resize_.reset();
    resizeDisplay(r.first, r.second);
  }
  if (h_.video) h_.video(std::move(f));
}

// ---- scrcpy's ----

void Scrcpy::theirs() {
  if (gone()) return;
  push(loop_, adb_, serial_, adb_.server(), kJar, alive_, [this](const Adb::Result &r) {
    if (gone()) return;
    if (r.code != 0) return fail(local("Couldn’t copy the screen helper to the phone ({error})", Json{{"error", words(r)}}));
    // Each session runs its own copy: a second app_process on a jar another one is running aborts.
    jar_ = "/data/local/tmp/twindesk-scrcpy-" + scid_ + ".jar";
    adb_.shell(serial_, std::string("cp ") + kJar + " " + jar_, safe([this](const Adb::Result &r) {
      if (closed_) { // it was copied after all
        adb_.shell(serial_, "rm -f " + jar_, {}, 5000);
        return void(gone());
      }
      if (r.code != 0) return fail(local("Couldn’t prepare the screen helper ({error})", Json{{"error", words(r)}}));
      host_ = o_.direct ? directHost(serial_) : "";
      host_.empty() ? forward() : relay();
    }), 8000);
  });
}

// The relay on the phone, started with the session's key on its stdin, which stays open: when it closes the relay ends.
void Scrcpy::relay() {
  std::string from;
  for (const auto &p : h_.relays) if (from.empty() && adb_.exists(p)) from = p;
  if (from.empty()) return relayFailed("no relay in this build");
  push(loop_, adb_, serial_, from, kRelay, alive_, [this](const Adb::Result &r) {
    if (gone()) return;
    if (r.code != 0) return relayFailed("push: " + trim(r.err.empty() ? r.out : r.err));
    key_ = unhex(randomHex(16));
    const auto out = std::make_shared<std::string>();
    const auto told = std::make_shared<bool>(false); // it listens, or it doesn't
    Program::Options o;
    o.input = toHex(key_) + "\n", o.hold = true;
    o.out = safe([this, out, told](const std::string &s) {
      if (*told || out->size() > 65536) return;
      *out += s;
      const size_t at = out->find("TDRELAY ");
      if (at == std::string::npos) return;
      const int port = std::atoi(out->substr(at + 8, 5).c_str());
      if (port < 1 || port > 65535 || out->find_first_not_of("0123456789", at + 8) == std::string::npos) return; // more of it may come
      *told = true, relayPort_ = port;
      loop_.cancel(std::exchange(timer_, 0));
      server();
    });
    o.err = safe([this](const std::string &s) { if (loud(s)) log("relay: " + trim(s)); });
    const auto no = [this, told](const char *why) {
      if (std::exchange(*told, true)) return;
      loop_.cancel(std::exchange(timer_, 0));
      relayFailed(why);
    };
    timer_ = loop_.after(6000, [no] { no("it didn’t start"); });
    relay_ = adb_.spawn({"-s", serial_, "shell", std::string("CLASSPATH=") + kRelay + " app_process / com.twindesk.relay.Relay scrcpy_" + scid_ + " " + std::to_string(int(o_.video) + int(o_.audio) + int(o_.control))}, std::move(o),
                        safe([no](const Adb::Result &) { no("it stopped"); }));
  });
}
void Scrcpy::relayFailed(const std::string &why) {
  if (gone()) return;
  log("relay: " + why + "; through adb's forward");
  stopRelay();
  forward();
}
void Scrcpy::stopRelay() {
  key_.clear(), relayPort_ = 0;
  // Not here: this may be one of its own calls.
  if (relay_) loop_.post([p = std::shared_ptr<Program>(std::move(relay_))] {});
}

void Scrcpy::forward() {
  adb_.forward(serial_, "scrcpy_" + scid_, safe([this](const std::string &error, int port) {
    port_ = port;
    if (closed_) {
      if (port_) adb_.unforward(serial_, port_);
      return void(gone());
    }
    if (!port) return fail({error, "", {}});
    server();
  }));
}

void Scrcpy::server() {
  // Only what differs from the server's defaults: some Samsung phones (Galaxy A05, Android 15) abort in the video encoder's setup
  // when the process's command line passes 256 bytes, so it has to stay short.
  std::string l = "scid=" + scid_ + " tunnel_forward=true";
  const auto add = [&](const std::string &s) { if (plain(s)) l += " " + s; };
  const auto num = [](double v) { return js::str(Json(v)); };
  if (!o_.video) add("video=false");
  if (!o_.audio) add("audio=false");
  else {
    {
      std::lock_guard<std::mutex> g(pushes().lock);
      opus_ = o_.opus && !pushes().noOpus.count(serial_);
    }
    if (!opus_) add("audio_codec=raw");
  }
  if (!o_.control) add("control=false");
  else if (!o_.clipboardAutosync) add("clipboard_autosync=false");
  if (o_.video && o_.maxSize) add("max_size=" + num(o_.maxSize));
  if (o_.video && o_.maxFps) add("max_fps=" + num(o_.maxFps));
  if (o_.video && o_.videoBitRate) add("video_bit_rate=" + num(o_.videoBitRate));
  // KEY_LATENCY 1: the encoder hands each frame out before taking the next; KEY_PRIORITY 0: realtime.
  if (o_.video && o_.lowLatency) add("video_codec_options=latency=1,priority=0");
  if (o_.audio && !o_.audioSource.empty() && o_.audioSource != "output") add("audio_source=" + o_.audioSource);
  // An app's own display: no taskbar or status bar on it, only the app (the window has Back).
  if (o_.newDisplay) add("new_display=" + *o_.newDisplay), add("vd_system_decorations=false");
  if (o_.flex) add("flex_display=true");
  if (o_.displayId) add("display_id=" + num(*o_.displayId));
  if (!o_.powerOn) add("power_on=false");
  if (o_.stayAwake) add("stay_awake=true");
  if (o_.keepActive) add("keep_active=true");
  if (!o_.videoSource.empty() && o_.videoSource != "display") add("video_source=" + o_.videoSource);
  if (!o_.cameraFacing.empty()) add("camera_facing=" + o_.cameraFacing);
  if (o_.cameraId) add("camera_id=" + *o_.cameraId);
  if (!o_.cameraSize.empty()) add("camera_size=" + o_.cameraSize);
  if (o_.cameraFps) add("camera_fps=" + num(o_.cameraFps));
  if (o_.cameraHighSpeed) add("camera_high_speed=true");
  if (!o_.cameraAspectRatio.empty()) add("camera_ar=" + o_.cameraAspectRatio);
  if (o_.cameraTorch) add("camera_torch=true");
  Program::Options o;
  o.out = o.err = safe([this](const std::string &s) { said(s); });
  if (own_) o.input = secret_ + "\n", o.hold = true;
  server_ = adb_.spawn({"-s", serial_, "shell", "CLASSPATH=" + (own_ ? apk_ : jar_) + " app_process / " + (own_ ? std::string(kOwn) + ".PhoneServer " : "com.genymobile.scrcpy.Server ") + kVersion + " " + l}, std::move(o),
                       safe([this, own = own_](const Adb::Result &) {
                         if (own != own_) return; // it was left already
                         if (own_ && retreat(said_.empty() ? "it stopped" : said_.back())) return;
                         if (own_ && o_.video && !videoStarted_) { // up, and never a picture: not again
                           std::lock_guard<std::mutex> g(pushes().lock);
                           pushes().noOwn.insert(serial_);
                         }
                         close(local("the screen helper stopped"));
                       }));
  for (int k = 0; k < 3; k++) if (k == 0 ? o_.video : k == 1 ? o_.audio : o_.control) streams_.push_back({}), streams_.back().kind = k;
  streams_.empty() ? up() : first(0);
}

void Scrcpy::said(const std::string &piece) {
  for (size_t at = 0; at <= piece.size();) {
    const size_t e = std::min(piece.find('\n', at), piece.size());
    const std::string l = js::utf8(trim(piece.substr(at, e - at)));
    at = e + 1;
    if (l.empty()) continue;
    said_.push_back(l);
    if (said_.size() > 50) said_.erase(said_.begin());
    if (h_.line) h_.line(l);
    if (own_ && l.rfind("TDSTREAM ", 0) == 0) hands_ = l.find(" hands") != std::string::npos, taken(std::atoi(l.c_str() + 9));
    int port = 0, ms = 0;
    if (own_ && h_.sound && o_.audio && !hear_ && !secret_.empty() && !closed_ && sscanf(l.c_str(), "SOUND %d %d", &port, &ms) == 2 && port > 0 && port < 65536)
      hear_ = h_.sound(host_, port, ms, sha256Hex("twindesk phone sound " + secret_)); // never the picture's own key
    if (loud(l)) log(l);
  }
}

// adb accepts the forward before the server listens: tried again until the first byte, which means nothing, arrives.
void Scrcpy::first(int tries) {
  if (closed_) return fail(why_);
  if (tries >= 100 && own_ && retreat("it didn’t start")) return;
  if (tries >= 100) return fail(said_.empty() ? local("The phone’s screen helper didn’t start") : local("The phone’s screen helper didn’t start ({error})", Json{{"error", said_.back()}}));
  const auto again = [this, tries] {
    loop_.post([w = std::shared_ptr<Wire>(std::move(trying_))] {}); // not inside its own call
    timer_ = loop_.after(100, [this, tries] { timer_ = 0, first(tries + 1); });
  };
  Wire::Told t;
  t.failed = [this, again](const std::string &why) {
    // The relay can't be reached at all (not just the server not listening yet): adb's forward.
    if (key_.empty() || ++missed_ < 2) return again();
    log("relay unreachable (" + why + "); through adb's forward");
    stopRelay();
    adb_.forward(serial_, "scrcpy_" + scid_, safe([this, again](const std::string &, int port) {
      port_ = port;
      if (closed_ && port_) adb_.unforward(serial_, port_);
      again();
    }));
  };
  t.heard = [this] {
    if (trying_->in.empty()) return;
    trying_->in.erase(0, 1);
    trying_->tell({});
    streams_[0].wire = std::move(trying_);
    next();
  };
  t.closed = again;
  const bool direct = !key_.empty();
  if (!direct && !port_) return again();
  trying_ = std::make_unique<Wire>(loop_, direct ? host_ : "127.0.0.1", direct ? relayPort_ : port_, key_, std::move(t));
}

void Scrcpy::next() {
  if (closed_) return fail(why_);
  const auto s = std::find_if(streams_.begin(), streams_.end(), [](const Stream &s) { return !s.wire; });
  if (s == streams_.end()) return up();
  const bool direct = !key_.empty();
  Wire::Told t;
  t.failed = [this](const std::string &why) { if (!retreat(why)) fail({why, "", {}}); };
  t.open = [this] { loop_.post(safe([this] { next(); })); };
  s->wire = std::make_unique<Wire>(loop_, direct ? host_ : "127.0.0.1", direct ? relayPort_ : port_, key_, std::move(t));
}

void Scrcpy::up() {
  up_ = true;
  if (!streams_.empty()) streams_[0].first = true;
  const std::weak_ptr<bool> alive = alive_;
  if (h_.ready) h_.ready();
  if (alive.expired()) return;
  if (const auto done = std::exchange(done_, nullptr)) done(nullptr);
  if (alive.expired() || closed_) return;
  for (size_t k = 0; k < streams_.size(); k++) {
    Wire::Told t;
    t.heard = [this, k] { read(k); };
    t.closed = [this, k] { // what it said before is heard first
      const std::weak_ptr<bool> alive = alive_;
      read(k);
      if (!alive.expired() && !closed_) close(local("the connection closed"));
    };
    streams_[k].wire->tell(std::move(t));
  }
  loop_.post(safe([this] { // what came before
    for (size_t k = 0; k < streams_.size() && !closed_; k++) {
      const std::weak_ptr<bool> alive = alive_;
      read(k);
      if (alive.expired() || closed_) return;
      if (streams_[k].wire->over()) return close(local("the connection closed"));
    }
  }));
}

// ---- what the phone says ----

void Scrcpy::read(size_t k) {
  const std::weak_ptr<bool> alive = alive_;
  Stream &s = streams_[k];
  while (!closed_) {
    const bool more = step(s, std::string_view(s.wire->in).substr(s.wire->at), s.wire->at);
    if (alive.expired() || closed_) return;
    if (!more) break;
  }
  if (s.wire->at) s.wire->in.erase(0, s.wire->at), s.wire->at = 0;
}

// One thing, if all of it is there. at: past it, before anybody's told.
bool Scrcpy::step(Stream &s, std::string_view b, size_t &at) {
  const auto take = [&](size_t n) {
    at += n;
    return b.substr(0, n);
  };
  if (s.first) {
    if (b.size() < 64) return false;
    s.first = false;
    std::string name = js::utf8(take(64));
    name.resize(std::min(name.find('\0'), name.size()));
    if (h_.name) h_.name(name);
    return true;
  }
  if (s.kind == 2) {
    if (b.empty()) return false;
    const int type = uint8_t(b[0]);
    if (type == 0) {
      if (b.size() < 5) return false;
      const size_t n = get32(b.substr(1));
      if (n > kMost) return close(local("the connection closed")), false;
      if (b.size() < 5 + n) return false;
      const std::string text = js::utf8(take(5 + n).substr(5));
      if (h_.clipboard) h_.clipboard(text);
    } else if (type == 1) { // a clipboard's number, which it has now
      if (b.size() < 9) return false;
      take(9);
    } else if (type == 2) { // a keyboard's lights
      if (b.size() < 5) return false;
      const size_t n = size_t(uint8_t(b[3])) << 8 | uint8_t(b[4]);
      if (b.size() < 5 + n) return false;
      take(5 + n);
    } else return close(local("Unknown device message {type}", Json{{"type", type}})), false;
    return true;
  }
  if (s.step == 0) {
    if (b.size() < 4) return false;
    s.step = 1;
    const uint32_t codec = get32(take(4));
    if (s.kind == 0) {
      if (codec == kH264) return true;
      char hex[9];
      snprintf(hex, sizeof hex, "%x", codec);
      return close(codec <= 1 ? local("The phone can’t share its screen") : local("Unexpected video codec {codec}", Json{{"codec", hex}})), false;
    }
    if (codec <= 1 && opus_) { // no Opus there: raw from the next session on
      std::lock_guard<std::mutex> g(pushes().lock);
      pushes().noOpus.insert(serial_);
    }
    if (codec <= 1) s.step = 3; // it can't capture its sound (Android 11 and later only)
    if (h_.audioCodec) h_.audioCodec(codec);
    return true;
  }
  if (s.step == 3) return false;
  if (s.step == 1) {
    if (b.size() < 12) return false;
    const auto h = take(12);
    if (s.kind == 0 && uint8_t(h[0]) & 0x80) {
      const uint32_t w = get32(h.substr(4));
      return pictured(w, get32(h.substr(8))), true;
    }
    s.flags = uint64_t(get32(h)) << 32 | get32(h.substr(4)), s.want = get32(h.substr(8));
    if (s.want > kMost) return close(local("the connection closed")), false;
    s.step = 2;
    return true;
  }
  if (b.size() < s.want) return false;
  Frame f;
  f.config = s.flags >> 62 & 1, f.pts = int64_t(s.flags & ((uint64_t(1) << 61) - 1));
  f.data = std::string(take(s.want));
  s.step = 1;
  if (s.kind == 1) {
    if (h_.audio) h_.audio(std::move(f));
    return true;
  }
  f.key = s.flags >> 61 & 1;
  return pictured(std::move(f)), true;
}

void Scrcpy::close(const Why &w) {
  if (std::exchange(closed_, true)) return;
  why_ = w;
  const bool connecting = !streams_.empty(); // else what it waits for looks itself, and only the relay is ended here
  resize_.reset(), hear_.reset();
  endTake();
  if (timer_) loop_.cancel(std::exchange(timer_, 0));
  // Not here: this may be one of their own calls.
  struct Rest {
    std::vector<Stream> streams;
    std::unique_ptr<Wire> trying;
    std::unique_ptr<Program> server;
  };
  const auto rest = std::make_shared<Rest>();
  rest->streams = std::move(streams_), rest->trying = std::move(trying_), rest->server = std::move(server_);
  streams_.clear();
  for (auto &s : rest->streams) if (s.wire) s.wire->tell({});
  if (rest->trying) rest->trying->tell({});
  loop_.post([rest] {});
  stopRelay();
  if (port_) adb_.unforward(serial_, port_);
  if (!jar_.empty()) adb_.shell(serial_, "rm -f " + jar_, {}, 5000);
  if (alive_ && done_) loop_.post(safe([this, connecting] { fail(connecting ? why_ : local("closed")); })); // it was still starting
  if (alive_ && h_.closed) h_.closed(Why(w));
}
void Scrcpy::stop() { close(local("stopped")); }

// ---- what it's told ----

// One word. The phone's own TwinDesk gets it over TdStream as well (phoneinput.h, PhoneLine): its number is how many there were on the
// connection, which has them all.
void Scrcpy::send(std::string b) {
  if (closed_) return;
  for (auto &s : streams_) {
    if (s.kind != 2 || !s.wire || !s.wire->up()) continue;
    told_++;
    if (own_ && hands_ && tds_ && b.size() + 5 <= PhoneLine::kMost) {
      std::string n{'W'};
      u32(n, told_);
      tds_->tell(n + b);
    }
    s.wire->write(b);
  }
}

void Scrcpy::touch(int action, int64_t pointer, double x, double y, double w, double h, double pressure, int actionButton, int buttons) {
  std::string b{char(2), char(action)};
  u64(b, uint64_t(pointer)), u32(b, uint32_t(whole(x))), u32(b, uint32_t(whole(y))), u16(b, low(w)), u16(b, low(h));
  u16(b, pressure >= 1 ? 0xffff : std::max(0, std::min(0xffff, whole(pressure * 0x10000))));
  u32(b, uint32_t(actionButton)), u32(b, uint32_t(buttons));
  send(std::move(b));
}
void Scrcpy::scroll(double x, double y, double w, double h, double hs, double vs, int buttons) {
  const auto fixed = [](double v) { return std::max(-0x8000, std::min(0x7fff, whole(std::max(-1.0, std::min(1.0, v / 16)) * 0x8000))); };
  std::string b{char(3)};
  u32(b, uint32_t(whole(x))), u32(b, uint32_t(whole(y))), u16(b, low(w)), u16(b, low(h)), u16(b, fixed(hs)), u16(b, fixed(vs)), u32(b, uint32_t(buttons));
  send(std::move(b));
}
void Scrcpy::press(int action, double keycode, double meta, int repeat) {
  std::string b{char(0), char(action)};
  u32(b, uint32_t(whole(keycode))), u32(b, uint32_t(repeat)), u32(b, uint32_t(whole(meta)));
  send(std::move(b));
}
void Scrcpy::text(const std::string &s) {
  const std::string t = js::cut(s, 300);
  std::string b{char(1)};
  u32(b, uint32_t(t.size()));
  send(b + t);
}
void Scrcpy::uhidCreate(int id, int vendor, int product, const std::string &name, const std::string &descriptor) {
  const std::string n = name.substr(0, 127);
  std::string b{char(12)};
  u16(b, id), u16(b, vendor), u16(b, product), b += char(n.size()), b += n;
  if (descriptor.size() > 0xffff) return;
  u16(b, int(descriptor.size()));
  send(b + descriptor);
}
void Scrcpy::uhidInput(int id, const std::string &report) {
  if (report.size() > 0xffff) return;
  std::string b{char(13)};
  u16(b, id), u16(b, int(report.size()));
  send(b + report);
}
void Scrcpy::uhidDestroy(int id) {
  std::string b{char(14)};
  u16(b, id);
  send(std::move(b));
}
void Scrcpy::backOrScreenOn(int action) { send({char(4), char(action)}); }
void Scrcpy::setClipboard(const std::string &s, bool paste) {
  if (s.size() > (1 << 18) - 14) return;
  std::string b{char(9)};
  u64(b, uint64_t(seq_++)), b += char(paste), u32(b, uint32_t(s.size()));
  send(b + s);
}
void Scrcpy::getClipboard() { send({char(8), char(0)}); }
void Scrcpy::startApp(const std::string &name) {
  const std::string n = name.substr(0, 255);
  send(std::string{char(16), char(n.size())} + n);
}
void Scrcpy::resizeDisplay(int w, int h) {
  if (closed_) return;
  if (o_.newDisplay && !o_.newDisplay->empty() && !videoStarted_) return void(resize_ = {w, h}); // before its encoder is there
  std::string b{char(21)};
  u16(b, std::max(1, std::min(0xffff, w))), u16(b, std::max(1, std::min(0xffff, h)));
  send(std::move(b));
}
void Scrcpy::setDisplayPower(bool on) { send({char(10), char(on)}); }
void Scrcpy::scanFile(const std::string &path) {
  std::string b{char(22)};
  u32(b, uint32_t(path.size()));
  send(b + path);
}
void Scrcpy::setTorch(bool on) { send({char(18), char(on)}); }
void Scrcpy::simple(Simple what) { send({char(what)}); }

// ---- its cameras ----

// A line each: "--camera-id=0    (back, 4000x3000, fps=[15, 30])".
std::vector<Scrcpy::Camera> Scrcpy::cameras(const std::string &text) {
  static const std::regex id("--camera-id=(\\S+)"), facing("\\((back|front|external)\\b", std::regex::icase), size("\\b\\d{2,5}x\\d{2,5}\\b");
  std::vector<Camera> l;
  for (size_t at = 0; at < text.size() && l.size() < 64;) {
    const size_t e = std::min(text.find('\n', at), text.size());
    const std::string s = text.substr(at, std::min<size_t>(e - at, 4000));
    at = e + 1;
    std::smatch m;
    if (!std::regex_search(s, m, id)) continue;
    Camera c{m[1].str(), "back", {}};
    if (std::regex_search(s, m, facing)) {
      c.facing = m[1].str();
      for (char &x : c.facing) if (x >= 'A' && x <= 'Z') x = char(x + 32);
    }
    for (std::sregex_iterator i(s.begin(), s.end(), size), end; i != end; ++i) c.sizes.push_back(i->str());
    l.push_back(std::move(c));
  }
  return l;
}
void Scrcpy::listCameras(Loop &loop, Adb &adb, const std::string &serial, std::function<void(std::vector<Camera>)> done) {
  const auto alive = adb.alive();
  push(loop, adb, serial, adb.server(), kJar, alive, [&adb, serial, done = std::move(done)](const Adb::Result &) {
    adb.shell(serial, std::string("CLASSPATH=") + kJar + " app_process / com.genymobile.scrcpy.Server " + kVersion + " list_cameras=true",
              [done](const Adb::Result &r) { done(cameras(r.out + "\n" + r.err)); }, 10000);
  });
}

} // namespace td
