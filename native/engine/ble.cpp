// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "ble.h"
#include "js.h"
#include <arpa/inet.h>
#include <cerrno>
#include <fcntl.h>
#include <netinet/tcp.h>
#include <sys/socket.h>
#include <unistd.h>

namespace td {

namespace {

constexpr size_t kHigh = 64 * 1024, kLow = 16 * 1024; // handed to the radio and not sent yet
constexpr int kStaleMs = 15000, kOpenMs = 15000, kPruneMs = 5000, kLinkMs = 15000;
constexpr int kPort = 47800;

const char kLetters[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
std::string to64(std::string_view b) {
  std::string o;
  o.reserve((b.size() + 2) / 3 * 4);
  for (size_t k = 0; k < b.size(); k += 3) {
    uint32_t n = uint32_t(uint8_t(b[k])) << 16;
    if (k + 1 < b.size()) n |= uint32_t(uint8_t(b[k + 1])) << 8;
    if (k + 2 < b.size()) n |= uint8_t(b[k + 2]);
    o += kLetters[n >> 18], o += kLetters[n >> 12 & 63];
    o += k + 1 < b.size() ? kLetters[n >> 6 & 63] : '=', o += k + 2 < b.size() ? kLetters[n & 63] : '=';
  }
  return o;
}
std::string from64(std::string_view s) { // up to its end; what isn't a letter of it is skipped
  std::string o;
  o.reserve(s.size() / 4 * 3);
  uint32_t n = 0;
  int bits = 0;
  for (const char c : s) {
    const int v = c >= 'A' && c <= 'Z' ? c - 'A' : c >= 'a' && c <= 'z' ? c - 'a' + 26 : c >= '0' && c <= '9' ? c - '0' + 52 : c == '+' || c == '-' ? 62 : c == '/' || c == '_' ? 63 : -1;
    if (c == '=') break;
    if (v < 0) continue;
    n = n << 6 | uint32_t(v), bits += 6;
    if (bits >= 8) bits -= 8, o += char(n >> bits & 255);
  }
  return o;
}

std::string str(const Json &v, size_t n = 100) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }
std::string orName(const Json &v, const char *other) {
  const std::string s = str(v, 64);
  return s.empty() ? other : s;
}
bool system(const Json &v) { return v.is("mac") || v.is("win") || v.is("linux") || v.is("android") || v.is("ios"); }
std::string fingerprint(const Json &v) { // P.normFingerprint
  std::string o;
  if (js::truthy(v)) for (char c : js::str(v)) if (c != ':') o += c >= 'A' && c <= 'Z' ? char(c + 32) : c;
  return o;
}
// What a device says about itself (JSON as text); null: nothing of use.
Json told(const Json &m) {
  Json i;
  if (m["info"].kind() != Json::String || !Json::parse(m["info"].s(), i) || i["id"].kind() != Json::String || i["id"].s().empty()) return Json();
  return i;
}
Json entry(const ble::Device &d, bool invited) {
  Json o{{"id", d.id}, {"name", d.name}, {"os", d.os}, {"address", "ble:" + d.dev}, {"port", d.port}, {"fp", d.fp}, {"ble", true}};
  if (invited) o.set("invited", d.invited);
  return o;
}
void fire(const ble::Fire &l) {
  const auto all = l;
  for (const auto &fn : all) fn();
}
void every(Clock &clock, int &timer, int ms, std::function<void()> fn) {
  timer = clock.after(ms, [&clock, &timer, ms, fn] { every(clock, timer, ms, fn), fn(); });
}
sockaddr_in home(int port) {
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(uint16_t(port)), a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  return a;
}
void nonblocking(int fd) { fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK), fcntl(fd, F_SETFD, FD_CLOEXEC); }

} // namespace

// ---- a pipe ----

namespace ble {

std::set<const Pipe *> Pipe::live_;

Pipe::Ptr Pipe::of(Loop &loop, Helper &helper, const std::string &dev, const char *cmd, int fd, std::function<void(Pipe &)> closed) {
  const auto p = std::make_shared<Pipe>(loop, helper, dev, cmd, fd, std::move(closed));
  p->start();
  return p;
}
Pipe::Ptr Pipe::dial(Loop &loop, Helper &helper, const std::string &dev, const char *cmd, int port, std::function<void(Pipe &)> closed) {
  const auto p = std::make_shared<Pipe>(loop, helper, dev, cmd, socket(AF_INET, SOCK_STREAM, 0), std::move(closed));
  if (p->fd_ >= 0) nonblocking(p->fd_);
  const sockaddr_in a = home(port);
  if (p->fd_ < 0 || (connect(p->fd_, reinterpret_cast<const sockaddr *>(&a), sizeof a) != 0 && errno != EINPROGRESS)) {
    loop.post([p] { p->end(); }); // not inside the call
    return p;
  }
  p->connecting_ = true;
  p->start();
  return p;
}
Pipe::Pipe(Loop &loop, Helper &helper, std::string d, const char *cmd, int fd, std::function<void(Pipe &)> closed)
    : dev(std::move(d)), loop_(loop), helper_(helper), cmd_(cmd), fd_(fd), closed_(std::move(closed)) { live_.insert(this); }
Pipe::~Pipe() { close(); }

void Pipe::start() {
  nonblocking(fd_);
  const int on = 1;
  setsockopt(fd_, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
  sockaddr_in a{};
  socklen_t n = sizeof a;
  if (getsockname(fd_, reinterpret_cast<sockaddr *>(&a), &n) == 0) port_ = ntohs(a.sin_port);
  loop_.watch(fd_, connecting_, [me = weak_from_this()](bool r, bool w) { if (const auto p = me.lock()) p->ready(r, w); });
}
void Pipe::close() {
  closed_ = nullptr;
  live_.erase(this);
  if (fd_ >= 0) loop_.unwatch(fd_), ::close(fd_);
  fd_ = -1;
}
void Pipe::end() {
  const auto fn = std::move(closed_);
  close();
  if (fn) fn(*this);
}
size_t Pipe::backlog() {
  size_t n = 0;
  for (const Pipe *p : live_) n = std::max(n, p->inflight_);
  return n;
}

void Pipe::ready(bool read, bool write) {
  if (write) connecting_ = false, flush();
  if (!read || fd_ < 0 || paused_ || over_) return;
  char b[65536];
  const ssize_t n = recv(fd_, b, sizeof b, 0);
  if (n < 0 && (errno == EAGAIN || errno == EINTR || errno == ENOTCONN)) return;
  if (n < 0) return end();
  if (n == 0) { // it said its last: what it hasn't had yet goes out first
    over_ = true;
    if (at_ == out_.size()) end();
    else loop_.want(fd_, false, true);
    return;
  }
  inflight_ += size_t(n);
  if (inflight_ > kHigh) paused_ = true, loop_.want(fd_, false, at_ < out_.size() || connecting_);
  helper_.send(cmd_, Json{{"dev", dev}, {"data", to64({b, size_t(n)})}});
}
void Pipe::sent(double bytes) {
  inflight_ = bytes >= double(inflight_) ? 0 : bytes > 0 ? inflight_ - size_t(bytes) : inflight_;
  if (!paused_ || inflight_ >= kLow || fd_ < 0) return;
  paused_ = false;
  loop_.want(fd_, !over_, at_ < out_.size() || connecting_);
}
void Pipe::data(const std::string &base64) {
  if (fd_ < 0) return;
  out_ += from64(base64);
  if (!connecting_) flush();
}
void Pipe::flush() {
  while (fd_ >= 0 && at_ < out_.size()) {
    const ssize_t n = ::send(fd_, out_.data() + at_, out_.size() - at_, 0);
    if (n < 0 && errno == EINTR) continue;
    if (n < 0 && errno == EAGAIN) break;
    if (n <= 0) {
      loop_.post([me = weak_from_this()] { if (const auto p = me.lock()) p->end(); });
      at_ = out_.size();
      break;
    }
    at_ += size_t(n);
  }
  if (fd_ < 0) return;
  if (at_ == out_.size()) out_.clear(), at_ = 0;
  if (over_ && out_.empty()) return end();
  loop_.want(fd_, !paused_ && !over_, !out_.empty());
}

} // namespace ble

// ---- we host ----

BleHost::BleHost(Loop &loop, Clock &clock, Helper &helper, Options o) : loop_(loop), clock_(clock), helper_(helper), o_(std::move(o)) {
  o_.at.ports->clear();
  helper_.onEvent.push_back([this, alive = std::weak_ptr<bool>(alive_)](const std::string &name, const Json &m) { if (alive.lock()) event(name, m); });
  helper_.onReady.push_back([this, alive = std::weak_ptr<bool>(alive_)] { if (alive.lock()) applied_.reset(), apply(); });
  apply();
}
BleHost::~BleHost() {
  clock_.cancel(retry_);
  closeAll();
}
void BleHost::change() { fire(onChange); }

void BleHost::apply() {
  if (!helper_.running()) return;
  const bool on = o_.enabled(), hold = !on && applied_ && !applied_->empty() && o_.hold && o_.hold(); // only from up: a stopped one has no links to keep
  const bool ads = hold && o_.holdAds && o_.holdAds(), persist = on && o_.keepTrying && o_.keepTrying();
  const std::string info = on ? o_.info().text() : "";
  const std::string key = on ? persist ? info + std::string("\0persist", 8) : info : hold ? ads ? "hold+ads" : "hold" : "";
  if (on != wanted_) wanted_ = on, change();
  if (applied_ && key == *applied_) return;
  const bool wasHeld = applied_ && (*applied_ == "hold" || *applied_ == "hold+ads");
  applied_ = key;
  if (on) {
    clock_.cancel(retry_);
    retry_ = 0;
    // 20 s: a service that takes another's place waits for that one to be gone. Taken for a failure, it was started again
    // and again, each time in place of one that worked.
    helper_.request("bleStart", Json{{"info", info}, {"persist", persist}}, [this, key, alive = std::weak_ptr<bool>(alive_)](const std::string &error, const Json &) {
      if (!alive.lock()) return;
      if (error.empty()) return void(fails_ = 0);
      log("[ble] " + error);
      // Refused once isn't for good: again in 10 s, 30 s, … up to 5 min. Not with the radio off or missing (its own change
      // applies again), nor once it's something else that's wanted.
      for (const char *w : {"stopped", "Bluetooth is off", "no Bluetooth"}) if (error.find(w) != std::string::npos) return;
      if (!applied_ || *applied_ != key) return;
      int wait = 10000;
      for (int k = 0; k < std::min(4, fails_); k++) wait *= 3;
      fails_++;
      clock_.cancel(retry_);
      retry_ = clock_.after(std::min(300000, wait), [this, key] {
        retry_ = 0;
        if (applied_ && *applied_ == key) applied_.reset(), apply();
      });
    }, 20000);
  } else if (hold) {
    helper_.request("bleHold", Json{{"advertise", ads}}, [](const std::string &, const Json &) {});
    if (!wasHeld) closeAll(); // the session is on Wi-Fi: links idle, guests kept
    change();
  } else {
    helper_.request("bleStop", Json(), [](const std::string &, const Json &) {});
    closeAll();
    guests_.list.clear();
    change();
  }
}

std::string BleHost::radio() const {
  return wanted_ || state_ == "unsupported" || state_ == "denied" || state_ == "unauthorized" ? state_ : "idle";
}
Json BleHost::list() const {
  Json o = Json::List{};
  for (const auto &[dev, g] : guests_.list) o.push(entry({dev, g.id, g.name, g.os}, false));
  return o;
}
bool BleHost::invite(const std::string &id, bool user) {
  for (const auto &[dev, g] : guests_.list) if (g.id == id) {
    Json m{{"op", "invite"}};
    if (user) m.set("user", 1);
    return helper_.send("bleCtrl", Json{{"dev", dev}, {"msg", m.text()}}), true;
  }
  return false;
}

void BleHost::event(const std::string &name, const Json &m) {
  const std::string dev = str(m["dev"], 64);
  const ble::Pipe::Ptr *const x = pipes_.find(dev);
  const ble::Pipe::Ptr p = x ? *x : nullptr;
  if (name == "ble.state") {
    const std::string s = str(m["state"], 20);
    if (s != state_) log("[ble] advertising here: " + s);
    state_ = s;
    if (s != "on") closeAll(), guests_.list.clear();
    const auto l = onState;
    for (const auto &fn : l) fn(s);
    change();
  } else if (name == "ble.guest") {
    const Json &h = m["hello"];
    if (h["id"].kind() != Json::String || h["id"].s().empty()) return;
    const Guest *old = guests_.find(dev);
    const bool other = !old || old->id != h["id"].s();
    const Guest g{js::cut(h["id"].s(), 64), orName(h["name"], "Device"), system(h["os"]) ? h["os"].s() : "android"};
    if (o_.accept && !o_.accept(g.id, g.name, g.os)) {
      if (refused_.insert(dev).second) log("[ble] " + g.name + " turned away: Bluetooth is off for it");
      closePipe(dev);
      if (guests_.erase(dev)) change();
      return;
    }
    refused_.erase(dev);
    guests_.set(dev, g);
    if (other) log("[ble] " + g.name + " (" + g.os + ") linked over Bluetooth"), change();
  } else if (name == "ble.open") {
    if (refused_.count(dev)) helper_.send("bleCtrl", Json{{"dev", dev}, {"msg", R"({"op":"closed"})"}});
    else open(dev);
  } else if (name == "ble.data") {
    if (!p) return;
    p->data(m["data"].s());
    if (p->localPort()) (*o_.at.ports)[p->localPort()] = clock_.now(); // a big message takes a while: its bytes say it's alive
  } else if (name == "ble.sent") {
    if (p) p->sent(m["bytes"].num());
  } else if (name == "ble.close") closePipe(dev);
  else if (name == "ble.gone") {
    closePipe(dev);
    refused_.erase(dev);
    if (guests_.erase(dev)) change();
  }
}

void BleHost::open(const std::string &dev) {
  closePipe(dev);
  const auto p = ble::Pipe::dial(loop_, helper_, dev, "bleSend", o_.at.port(), [this](ble::Pipe &p) {
    o_.at.ports->erase(p.localPort());
    const std::string dev = p.dev;
    if (ble::Pipe::Ptr *x = pipes_.find(dev); !x || x->get() != &p) return;
    pipes_.erase(dev);
    helper_.send("bleCtrl", Json{{"dev", dev}, {"msg", R"({"op":"closed"})"}});
  });
  pipes_.set(dev, p);
  if (p->localPort()) (*o_.at.ports)[p->localPort()] = clock_.now();
  log("[ble] pipe open for " + (guests_.find(dev) ? guests_.find(dev)->name : dev));
}
void BleHost::closePipe(const std::string &dev) {
  ble::Pipe::Ptr *x = pipes_.find(dev);
  if (!x) return;
  const ble::Pipe::Ptr p = *x;
  pipes_.erase(dev);
  o_.at.ports->erase(p->localPort());
  p->close();
}
void BleHost::closeAll() {
  for (const auto &dev : pipes_.names()) closePipe(dev);
}

// ---- we connect ----

BleGuest::BleGuest(Loop &loop, Clock &clock, Helper &helper, std::function<Json()> hello) : loop_(loop), clock_(clock), helper_(helper), hello_(std::move(hello)) {
  helper_.onEvent.push_back([this, alive = std::weak_ptr<bool>(alive_)](const std::string &name, const Json &m) { if (alive.lock()) event(name, m); });
  helper_.onReady.push_back([this, alive = std::weak_ptr<bool>(alive_)] { if (alive.lock() && scanning_) helper_.send("bleScan", Json{{"on", true}}); });
  every(clock_, timer_, kPruneMs, [this] { prune(); });
}
BleGuest::~BleGuest() {
  clock_.cancel(timer_);
  for (const auto &x : waiting_) clock_.cancel(x.second.timer);
  while (!listeners_.empty()) unlisten(listeners_.begin()->first);
  for (const auto &x : pipes_.list) x.second->close();
}
void BleGuest::change() { fire(onChange); }

void BleGuest::scan(bool on) {
  if (scanning_ == on) return;
  scanning_ = on;
  helper_.send("bleScan", Json{{"on", on}});
}
Json BleGuest::get(const std::string &id) {
  const ble::Device *d = found_.find(id);
  return d ? entry(*d, true) : Json();
}
Json BleGuest::list() const {
  Json o = Json::List{};
  for (const auto &x : found_.list) o.push(entry(x.second, true));
  return o;
}

void BleGuest::open(const std::string &id, Opened done) {
  const ble::Device *h = found_.find(id);
  if (!h) return loop_.post([done = std::move(done)] { done("not near", 0); });
  const std::string dev = h->dev;
  closePipe(dev);
  if (const auto x = waiting_.find(dev); x != waiting_.end()) { // asked for twice: today the first one's 15 s end the second one too
    clock_.cancel(x->second.timer);
    loop_.post([first = std::move(x->second.done)] { first("asked for again", 0); });
    waiting_.erase(x);
  }
  waiting_[dev] = {std::move(done), clock_.after(kOpenMs, [this, dev] {
    const Opened fn = std::move(waiting_[dev].done);
    waiting_.erase(dev);
    helper_.send("bleClose", Json{{"dev", dev}});
    fn("no answer over Bluetooth", 0);
  })};
  helper_.send("bleOpen", Json{{"dev", dev}, {"hello", hello_().text()}});
}
// Its end is a port here that takes one connection: the session's.
void BleGuest::opened(const std::string &dev) {
  const auto w = waiting_.find(dev);
  if (w == waiting_.end()) return void(helper_.send("bleClose", Json{{"dev", dev}}));
  const Opened done = std::move(w->second.done);
  clock_.cancel(w->second.timer);
  waiting_.erase(w);
  const int fd = socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in a = home(0);
  socklen_t len = sizeof a;
  if (fd < 0 || bind(fd, reinterpret_cast<sockaddr *>(&a), len) != 0 || listen(fd, 1) != 0 || getsockname(fd, reinterpret_cast<sockaddr *>(&a), &len) != 0) {
    const std::string why = strerror(errno);
    if (fd >= 0) ::close(fd);
    return done(why, 0);
  }
  nonblocking(fd);
  const int n = ++next_;
  listeners_[n] = {fd, clock_.after(kOpenMs, [this, n] { unlisten(n); })};
  loop_.watch(fd, false, [this, n, fd, dev](bool, bool) {
    const int s = accept(fd, nullptr, nullptr);
    if (s < 0) return;
    unlisten(n);
    closePipe(dev);
    pipes_.set(dev, ble::Pipe::of(loop_, helper_, dev, "bleSend", s, [this](ble::Pipe &p) {
      const std::string dev = p.dev;
      if (ble::Pipe::Ptr *x = pipes_.find(dev); !x || x->get() != &p) return;
      pipes_.erase(dev);
      helper_.send("bleClose", Json{{"dev", dev}});
    }));
  });
  done("", ntohs(a.sin_port));
}
void BleGuest::unlisten(int n) {
  const auto x = listeners_.find(n);
  if (x == listeners_.end()) return;
  const Listener l = x->second;
  listeners_.erase(x);
  clock_.cancel(l.timer);
  loop_.unwatch(l.fd), ::close(l.fd);
}

void BleGuest::event(const std::string &name, const Json &m) {
  const std::string dev = str(m["dev"], 64);
  const ble::Pipe::Ptr *const x = pipes_.find(dev);
  const ble::Pipe::Ptr p = x ? *x : nullptr;
  if (name == "ble.state") state_ = str(m["state"], 20), change();
  else if (name == "ble.found") {
    const Json i = told(m);
    if (i.kind() != Json::Object) return;
    const std::string &id = i["id"].s();
    const ble::Device *old = found_.find(id);
    const bool other = !old || old->dev != dev || i["name"].kind() != Json::String || old->name != i["name"].s(), invited = old && old->dev == dev && old->invited;
    const Json &port = i["port"];
    const bool whole = port.kind() == Json::Number && port.num() == std::floor(port.num()) && std::fabs(port.num()) < 1e9;
    found_.set(id, {dev, js::cut(id, 64), orName(i["name"], "Computer"), system(i["os"]) ? i["os"].s() : "mac", whole ? int(port.num()) : kPort, fingerprint(i["fp"]), invited, clock_.now()});
    if (other) change();
  } else if (name == "ble.invite") { // from a host we're connected to (its dev), or one that found us (its id)
    ble::Device *h = nullptr;
    if (m["id"].kind() == Json::String && !m["id"].s().empty()) h = found_.find(m["id"].s());
    else for (auto &f : found_.list) if (!h && f.second.dev == dev) h = &f.second;
    if (!h) return;
    h->invited = true;
    const std::string id = h->id;
    const auto l = onInvite;
    for (const auto &fn : l) fn(id);
    change();
  } else if (name == "ble.opened") opened(dev);
  else if (name == "ble.data") {
    if (p) p->data(m["data"].s()), lastDown = clock_.now();
  } else if (name == "ble.sent") {
    if (p) p->sent(m["bytes"].num());
  } else if (name == "ble.close" || name == "ble.gone") {
    if (const auto w = waiting_.find(dev); w != waiting_.end()) {
      const Opened done = std::move(w->second.done);
      clock_.cancel(w->second.timer);
      waiting_.erase(w);
      const std::string why = str(m["error"], 200);
      done(why.empty() ? "Bluetooth link closed" : why, 0);
    }
    closePipe(dev);
  }
}
void BleGuest::closePipe(const std::string &dev) {
  ble::Pipe::Ptr *x = pipes_.find(dev);
  if (!x) return;
  const ble::Pipe::Ptr p = *x;
  pipes_.erase(dev);
  p->close();
}
void BleGuest::clearInvite(const std::string &id) {
  ble::Device *h = found_.find(id);
  if (h && h->invited) h->invited = false, change();
}
void BleGuest::prune() {
  bool changed = false;
  for (const auto &id : found_.names()) {
    const ble::Device *h = found_.find(id);
    if (h && clock_.now() - h->seen > kStaleMs && !pipes_.find(h->dev)) changed = found_.erase(id);
  }
  if (changed) change();
}
void BleGuest::drop() {
  scan(false);
  for (const auto &dev : pipes_.names()) closePipe(dev);
}
void BleGuest::stop() {
  clock_.cancel(timer_);
  timer_ = 0;
  drop();
}

// ---- a host looking around ----

BleLook::BleLook(Clock &clock, Helper &helper, std::function<Json()> self) : clock_(clock), helper_(helper), self_(std::move(self)) {
  helper_.onEvent.push_back([this, alive = std::weak_ptr<bool>(alive_)](const std::string &name, const Json &m) { if (alive.lock() && name == "ble.seen") event(m); });
  helper_.onReady.push_back([this, alive = std::weak_ptr<bool>(alive_)] { if (alive.lock() && on_) helper_.request("bleLook", Json{{"on", true}}, [](const std::string &, const Json &) {}); });
  every(clock_, timer_, kPruneMs, [this] { prune(); });
}
BleLook::~BleLook() { clock_.cancel(timer_); }
void BleLook::change() { fire(onChange); }
void BleLook::event(const Json &m) {
  const Json i = told(m);
  if (i.kind() != Json::Object) return;
  const ble::Device d{str(m["dev"], 64), js::cut(i["id"].s(), 64), orName(i["name"], "Computer"), system(i["os"]) ? i["os"].s() : "win", 0, "", false, clock_.now()};
  const ble::Device *old = seen_.find(i["id"].s());
  const bool other = !old || old->name != d.name || old->dev != d.dev;
  seen_.set(d.id, d);
  if (other) change();
}
void BleLook::prune() {
  bool changed = false;
  for (const auto &id : seen_.names()) if (clock_.now() - seen_.find(id)->seen > kStaleMs) changed = seen_.erase(id);
  if (changed) change();
}
void BleLook::look(bool on) {
  if (on_ == on) return;
  on_ = on;
  helper_.request("bleLook", Json{{"on", on}}, [](const std::string &, const Json &) {});
  if (!on && !seen_.list.empty()) seen_.list.clear(), change();
}
Json BleLook::list() const {
  Json o = Json::List{};
  for (const auto &x : seen_.list) o.push(entry(x.second, false));
  return o;
}
bool BleLook::invite(const std::string &id) {
  const ble::Device *d = seen_.find(id);
  if (!d) return false;
  Json m{{"op", "invite"}};
  const Json self = self_();
  for (const auto &[k, v] : self.map()) m.set(k, v);
  helper_.request("bleInvite", Json{{"dev", d->dev}, {"msg", m.text()}}, [](const std::string &, const Json &) {});
  return true;
}

// ---- phones that can be seen ----

BlePhones::BlePhones(Loop &loop, Clock &clock, Helper &helper, Options o) : loop_(loop), clock_(clock), helper_(helper), o_(std::move(o)) {
  helper_.onEvent.push_back([this, alive = std::weak_ptr<bool>(alive_)](const std::string &name, const Json &m) { if (alive.lock()) event(name, m); });
  helper_.onReady.push_back([this, alive = std::weak_ptr<bool>(alive_)] {
    if (!alive.lock()) return;
    links_.list.clear();
    if (radio_) helper_.send("blpScan", Json{{"on", true}});
  });
  every(clock_, timer_, kPruneMs, [this] { prune(); });
}
BlePhones::~BlePhones() {
  for (const int t : {bursting_, timer_}) clock_.cancel(t);
  for (const auto &x : pipes_.list) o_.at.ports->erase(x.second->localPort()), x.second->close();
}
void BlePhones::change() { fire(onChange); }
std::string BlePhones::name(const std::string &dev) const {
  for (const auto &x : found_.list) if (x.second.dev == dev) return x.second.name;
  return dev;
}

void BlePhones::scan(bool on) { scanning_ = on, radio(); }
void BlePhones::burst(int ms) {
  clock_.cancel(bursting_);
  bursting_ = clock_.after(ms, [this] { bursting_ = 0, radio(); });
  radio();
}
void BlePhones::radio() {
  const bool on = scanning_ || bursting_;
  if (on == radio_) return;
  radio_ = on;
  helper_.send("blpScan", Json{{"on", on}});
}
// Its app's service is on the link of a phone paired with this computer too, also when iOS has stopped its advertising, and
// asking for it wakes the app. Less and less often while it isn't there; steady: every 20 s.
void BlePhones::look(const std::string &address, bool steady) {
  std::string dev = address;
  for (char &c : dev) c = c >= 'a' && c <= 'z' ? char(c - 32) : c;
  if (dev.size() != 12 || dev.find_first_not_of("0123456789ABCDEF") != std::string::npos || dev.find_first_not_of('0') == std::string::npos) return;
  if (looked_.dev != dev) looked_ = {dev, 0, 0};
  for (const auto &x : found_.list) if (x.second.os == "ios" && links_.find(x.second.dev)) return void(looked_.n = 0);
  if (clock_.now() - looked_.at < (steady ? 20000 : std::min(600000, 20000 << looked_.n))) return;
  looked_.at = clock_.now(), looked_.n = std::min(looked_.n + 1, 6);
  helper_.send("blpLook", Json{{"dev", dev}});
}

Json BlePhones::list() const {
  Json o = Json::List{};
  for (const auto &x : found_.list) o.push(entry(x.second, false));
  return o;
}
bool BlePhones::invite(const std::string &id) {
  const ble::Device *f = found_.find(id);
  if (!f) return false;
  const std::string dev = f->dev;
  if (up(dev)) open(dev);
  else wantOpen_.insert(dev), link(dev, true);
  return true;
}
bool BlePhones::linked(const std::string &id) {
  const ble::Device *f = found_.find(id);
  return f && up(f->dev);
}
void BlePhones::link(const std::string &dev, bool force) {
  if (links_.find(dev) || (!force && tried_.count(dev) && clock_.now() - tried_[dev] < kLinkMs)) return;
  tried_[dev] = clock_.now();
  links_.set(dev, false);
  helper_.send("blpLink", Json{{"dev", dev}, {"hello", o_.hello().text()}});
}
void BlePhones::open(const std::string &dev) {
  if (!pipes_.find(dev)) helper_.send("blpOpen", Json{{"dev", dev}});
}

void BlePhones::event(const std::string &what, const Json &m) {
  const std::string dev = str(m["dev"], 64);
  const ble::Pipe::Ptr *const x = pipes_.find(dev);
  const ble::Pipe::Ptr p = x ? *x : nullptr;
  if (what == "blp.found") {
    const Json i = told(m);
    if (i.kind() != Json::Object) return;
    const std::string &id = i["id"].s();
    ble::Device *old = found_.find(id);
    // Linked by its own address already (look): the one it advertises under is the same phone
    if (old && old->dev != dev && !looked_.dev.empty() && old->dev == looked_.dev && up(old->dev)) return void(old->seen = clock_.now());
    const bool other = !old || old->dev != dev || i["name"].kind() != Json::String || old->name != i["name"].s();
    if (old && old->dev != dev) drop(std::string(old->dev)); // a new address: Android changes it now and then
    found_.set(id, {dev, js::cut(id, 64), orName(i["name"], "Phone"), i["os"].is("ios") ? "ios" : "android", 0, "", false, clock_.now()});
    if (other) change();
    if (autoLink) link(dev, false);
  } else if (what == "blp.linked") {
    log("[ble] linked to the phone " + name(dev));
    links_.set(dev, true);
    if (wantOpen_.erase(dev)) open(dev);
  } else if (what == "blp.want") open(dev);
  else if (what == "blp.opened") opened(dev);
  else if (what == "blp.data") {
    if (!p) return;
    p->data(m["data"].s());
    if (p->localPort()) (*o_.at.ports)[p->localPort()] = clock_.now();
    for (auto &f : found_.list) if (f.second.dev == dev) f.second.seen = clock_.now();
  } else if (what == "blp.sent") {
    if (p) p->sent(m["bytes"].num());
  } else if (what == "blp.close") { // the pipe (the link stays), or a link that didn't come up
    const std::string why = str(m["error"], 200);
    log("[ble] " + std::string(p ? "pipe" : "link") + " to the phone " + name(dev) + " closed" + (why.empty() ? "" : " (" + why + ")"));
    closePipe(dev);
    if (links_.find(dev) && !up(dev)) links_.erase(dev), wantOpen_.erase(dev);
  } else if (what == "blp.gone") {
    log("[ble] the phone " + name(dev) + " went");
    closePipe(dev);
    links_.erase(dev), wantOpen_.erase(dev);
  }
}
void BlePhones::opened(const std::string &dev) {
  closePipe(dev);
  const auto p = ble::Pipe::dial(loop_, helper_, dev, "blpSend", o_.at.port(), [this](ble::Pipe &p) {
    forget(p.localPort());
    const std::string dev = p.dev;
    if (ble::Pipe::Ptr *x = pipes_.find(dev); !x || x->get() != &p) return;
    log("[ble] our end of the phone " + name(dev) + "'s pipe closed");
    pipes_.erase(dev);
    helper_.send("blpEnd", Json{{"dev", dev}});
  });
  pipes_.set(dev, p);
  if (p->localPort()) (*o_.at.ports)[p->localPort()] = clock_.now();
}
void BlePhones::forget(int port) {
  if (port) clock_.after(1000, [this, port, alive = std::weak_ptr<bool>(alive_)] { if (alive.lock()) o_.at.ports->erase(port); });
}
void BlePhones::closePipe(const std::string &dev) {
  ble::Pipe::Ptr *x = pipes_.find(dev);
  if (!x) return;
  const ble::Pipe::Ptr p = *x;
  pipes_.erase(dev);
  forget(p->localPort());
  p->close();
}
void BlePhones::drop(const std::string &dev) {
  closePipe(dev);
  if (links_.erase(dev)) helper_.send("blpDrop", Json{{"dev", dev}});
  wantOpen_.erase(dev);
}
void BlePhones::prune() {
  bool changed = false;
  for (const auto &id : found_.names()) {
    const ble::Device *f = found_.find(id);
    if (!f || clock_.now() - f->seen <= kStaleMs || pipes_.find(f->dev) || up(f->dev)) continue;
    const std::string dev = f->dev;
    found_.erase(id);
    drop(dev);
    changed = true;
  }
  for (auto x = tried_.begin(); x != tried_.end();) x = clock_.now() - x->second > kLinkMs ? tried_.erase(x) : std::next(x);
  if (changed) change();
}
void BlePhones::stop() {
  clock_.cancel(bursting_);
  bursting_ = 0;
  scan(false);
  for (const auto &dev : links_.names()) drop(dev);
}
void BlePhones::trim() {
  for (const auto &dev : links_.names()) if (!pipes_.find(dev) && !wantOpen_.count(dev)) drop(dev);
}

} // namespace td
