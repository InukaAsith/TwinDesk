// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "svclink.h"
#include "crypto.h"
#include "js.h"
#include "jstext.h"
#include "places.h"
#include "unlockkeys.h"
#include <filesystem>
#include <openssl/hmac.h>
#include <set>
#ifndef _WIN32
#include "stream.h"
#include <cstring>
#endif

namespace td {
namespace {

constexpr int kRetryMs = 2000;
constexpr size_t kLine = 4 * 1024 * 1024; // a piece of its log is 175 KB
std::string env(const char *name) {
  const char *v = getenv(name);
  return v ? v : "";
}

} // namespace

bool SvcLink::allowed(const std::string &cmd) {
  static const std::set<std::string> kvm{"ping", "keepalive", "kvmConfig", "screens", "capture", "place", "armReturn", "inject", "pen", "touch", "releaseAll", "watchRelease", "moveTo", "info",
    "dragCross", "dragHold", "unswallow", // Windows: file drags our helper's strip catches (fullkvmhelper.h)
    "serviceLog",                         // Debug: a piece of the service's own log, which only it may read
    "crossAnim",                          // Windows: a plugin's crossing animation, drawn by the agent
    "caps",                               // Windows: Caps Lock and Num Lock by the agent
    "unlockInfo", "unlockReach", "unlockChallenge", "unlockSign", "unlockNo"}; // Biometric unlock (unlockhost.h)
  return kvm.count(cmd) > 0;
}

SvcLink::~SvcLink() {
  *alive_ = false;
  clock_.cancel(timer_);
  for (const auto &x : pending_) clock_.cancel(x.second.timer);
}
void SvcLink::start() {
  if (stopped_) stopped_ = false, connect();
}
void SvcLink::stop() {
  stopped_ = true;
  clock_.cancel(timer_), timer_ = 0;
  if (wire_) shut();
}
void SvcLink::later() {
  clock_.cancel(timer_), timer_ = 0;
  if (!stopped_) timer_ = clock_.after(kRetryMs, [this] { timer_ = 0, connect(); });
}
void SvcLink::connect() {
  if (stopped_ || wire_) return;
  if (!h_.exists()) return later();
  got_.clear(), proof_.clear(), first_ = Json(), early_ = false, proven_ = !h_.key;
  wire_ = h_.open([this] { if (h_.key) hello(); }, [this](const std::string &d) { took(d); }, [this](const std::string &why) {
    if (!why.empty()) error_ = why;
    shut();
  });
  if (!wire_) later();
}
void SvcLink::hello() {
  const std::string key = unhex(js::trim(h_.key()));
  if (key.size() < 32) return error_ = "the Full KVM service isn’t this account’s", shut();
  const std::string nonce = toHex(h_.random(32));
  unsigned char mac[32];
  unsigned size = sizeof mac;
  if (!HMAC(EVP_sha256(), key.data(), int(key.size()), reinterpret_cast<const unsigned char *>(nonce.data()), nonce.size(), mac, &size)) return shut();
  proof_.assign(reinterpret_cast<char *>(mac), size);
  wire_->write(Json{{"cmd", "hello"}, {"nonce", nonce}}.text() + "\n");
}
void SvcLink::shut() {
  const auto alive = alive_;
  wire_.reset();
  const bool was = std::exchange(ready_, false);
  backend_.clear(), version_.clear();
  const auto l = std::exchange(pending_, {});
  for (const auto &x : l) clock_.cancel(x.second.timer);
  if (was && onExit) onExit();
  if (*alive) later();
  for (const auto &x : l) { // told last, as today: our own helper has the mouse again by then
    if (!*alive) return;
    x.second.done("Full KVM service gone", Json());
  }
}

void SvcLink::took(const std::string &d) {
  const auto alive = alive_;
  got_ += d;
  for (size_t e; wire_ && (e = got_.find('\n')) != got_.npos;) {
    const std::string line = js::trim(got_.substr(0, e));
    got_.erase(0, e + 1);
    if (line.empty()) continue;
    Json m;
    if (!Json::parse(line, m)) {
      h_.log("[fullkvm] " + js::cut(line, 300)); // the service's helper's stderr: it shares the pipe
      continue;
    }
    if (m.kind() == Json::Object) said(m);
    if (!*alive) return;
  }
  if (got_.size() > kLine) error_ = "too long a line", shut();
}
void SvcLink::said(const Json &m) {
  const Json &event = m["event"];
  if (!proven_) { // its answer to our hello first: nothing else is believed till then
    if (event.is("ready")) first_ = m, early_ = true;
    if (!event.is("hello") || proof_.empty()) return;
    const std::string got = unhex(m["proof"].s());
    if (got.size() != proof_.size() || CRYPTO_memcmp(got.data(), proof_.data(), got.size()) != 0) {
      error_ = "not the Full KVM service";
      h_.log("[fullkvm] the pipe’s server isn’t the Full KVM service: not used");
      return shut();
    }
    proven_ = true;
    if (early_) early_ = false, said(std::exchange(first_, Json()));
    return;
  }
  if (event.is("ready")) {
    ready_ = true, backend_ = m["backend"].s(), error_.clear();
    if (onReady) onReady();
  } else if (event.is("serviceVersion")) {
    version_ = m["version"].s();
    if (onVersion) onVersion();
  } else if (js::truthy(event)) {
    if (onEvent && event.kind() == Json::String) onEvent(event.s(), m);
  } else if (m["id"].kind() == Json::Number) {
    const auto x = pending_.find(m["id"].i());
    if (x == pending_.end() || m["id"].num() != x->first) return;
    const Pending p = std::move(x->second);
    pending_.erase(x);
    clock_.cancel(p.timer);
    const std::string &why = m["error"].s();
    p.done(js::truthy(m["ok"]) ? "" : why.empty() ? "failed" : why, m);
  }
}

bool SvcLink::write(Json m) {
  if (!wire_ || !ready_ || !proven_ || !allowed(m["cmd"].s())) return false;
  wire_->write(m.text() + "\n");
  return true;
}
bool SvcLink::send(const std::string &cmd, Json args) {
  args.set("cmd", cmd);
  return write(std::move(args));
}
void SvcLink::request(const std::string &cmd, Json args, Reply done, int ms) {
  const int id = next_++;
  args.set("cmd", cmd), args.set("id", id);
  if (!write(std::move(args))) {
    clock_.after(0, [done = std::move(done)] { done("Full KVM service not connected", Json()); });
    return;
  }
  const int timer = clock_.after(ms, [this, id, cmd] {
    const Pending p = std::move(pending_[id]);
    pending_.erase(id);
    p.done("Full KVM: " + cmd + " timed out", Json());
  });
  pending_[id] = {std::move(done), timer};
}

std::string SvcLink::where() {
  const std::string own = env("TWINDESK_KVM_SOCK");
#ifdef _WIN32
  return own.empty() ? "\\\\.\\pipe\\TwinDesk.kvm" : own;
#else
  return own.empty() ? "/run/twindesk/kvm.sock" : own;
#endif
}

SvcLink::Hooks SvcLink::real(Loop &loop, const std::string &where, std::function<void(const std::string &)> log) {
  Hooks h;
  h.random = unlock::randomBytes, h.log = std::move(log);
#ifdef _WIN32
  h.exists = [] { return true; };
  h.key = [] {
    const std::string own = env("TWINDESK_KVM_KEY"), data = env("ProgramData");
    return places::read(own.empty() ? (data.empty() ? "C:\\ProgramData" : data) + "\\TwinDesk\\kvm.key" : own);
  };
  h.open = [&loop, where](auto connected, auto data, auto closed) { return svcPipe(loop, where, std::move(connected), std::move(data), std::move(closed)); };
#else
  h.exists = [where] {
    std::error_code e;
    return std::filesystem::exists(where, e);
  };
  h.open = [&loop, where](std::function<void()> connected, std::function<void(const std::string &)> data, std::function<void(const std::string &)> closed) -> std::unique_ptr<Wire> {
    struct Unix final : Wire {
      std::unique_ptr<Stream> s;
      std::shared_ptr<bool> alive = std::make_shared<bool>(true);
      ~Unix() override { *alive = false; }
      void write(const std::string &b) override { if (s) s->write(b); }
    };
    auto w = std::make_unique<Unix>();
    int error = 0;
    const int fd = Stream::connect(where, error);
    if (fd < 0) return loop.post([alive = w->alive, closed, error] { if (*alive) closed(error == ECONNREFUSED ? "ECONNREFUSED" : error == EACCES ? "EACCES" : error == ENOENT ? "ENOENT" : strerror(error)); }), std::move(w);
    w->s = std::make_unique<Stream>(loop, fd, Stream::Options{}, std::move(data), [closed](int e) { closed(e ? strerror(e) : ""); });
    loop.post([alive = w->alive, connected] { if (*alive) connected(); });
    return w;
  };
#endif
  return h;
}

} // namespace td
