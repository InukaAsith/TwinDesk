// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "net.h" // before anything that brings windows.h
#include "relay.h"
#include "crypto.h"
#include "http.h"
#include <mutex>
#include <thread>
#ifndef _WIN32
#include <netdb.h>
#endif

namespace td {
namespace {

constexpr int kPort = 47100, kTryMs = 250; // kTryMs: an address that hasn't answered by then gets a neighbour, as Node does
constexpr size_t kLine = 512, kMost = 4096;

struct Address {
  sockaddr_storage a{};
  socklen_t n = 0;
  std::string text() const {
    char b[INET6_ADDRSTRLEN] = "";
    if (a.ss_family == AF_INET) inet_ntop(AF_INET, &reinterpret_cast<const sockaddr_in *>(&a)->sin_addr, b, sizeof b);
    else inet_ntop(AF_INET6, &reinterpret_cast<const sockaddr_in6 *>(&a)->sin6_addr, b, sizeof b);
    return b;
  }
};

std::vector<Address> look(const std::string &host, int port, bool numeric, std::string &why) {
  addrinfo hint{}, *l = nullptr;
  hint.ai_socktype = SOCK_STREAM, hint.ai_flags = numeric ? AI_NUMERICHOST : 0;
  net::start();
  std::vector<Address> first, others, all;
  const int e = getaddrinfo(host.c_str(), std::to_string(port).c_str(), &hint, &l);
  for (const addrinfo *x = l; x; x = x->ai_next) {
    if ((x->ai_family != AF_INET && x->ai_family != AF_INET6) || x->ai_addrlen > sizeof(sockaddr_storage)) continue;
    Address a;
    memcpy(&a.a, x->ai_addr, x->ai_addrlen), a.n = socklen_t(x->ai_addrlen);
    (first.empty() || first[0].a.ss_family == a.a.ss_family ? first : others).push_back(a);
  }
  if (l) freeaddrinfo(l);
  for (size_t k = 0; k < std::max(first.size(), others.size()); k++) { // IPv4 and IPv6 by turns
    if (k < first.size()) all.push_back(first[k]);
    if (k < others.size()) all.push_back(others[k]);
  }
  if (all.empty()) why = std::string("getaddrinfo ") + (e == EAI_AGAIN ? "EAI_AGAIN " : "ENOTFOUND ") + host;
  return all;
}

void alive(int fd) { // a long idle connection: the routers on the way keep it
  net::set(fd, IPPROTO_TCP, TCP_NODELAY), net::set(fd, SOL_SOCKET, SO_KEEPALIVE);
#if defined __APPLE__
  net::set(fd, IPPROTO_TCP, TCP_KEEPALIVE, 30);
#elif defined TCP_KEEPIDLE
  net::set(fd, IPPROTO_TCP, TCP_KEEPIDLE, 30);
#endif
}

std::string trim(const std::string &s) {
  const size_t a = s.find_first_not_of(" \t\r\n\v\f"), b = s.find_last_not_of(" \t\r\n\v\f");
  return a == s.npos ? "" : s.substr(a, b - a + 1);
}

} // namespace

// Connects, says one line and hears one: what comes after it stays in the socket.
class RelayHost::Dial : public std::enable_shared_from_this<RelayHost::Dial> {
public:
  using Done = std::function<void(const std::string &why, const std::string &line, int fd, const std::string &from)>; // once; why: it didn't
  Dial(Loop &loop, std::string hello, Done done) : loop_(loop), hello_(std::move(hello)), done_(std::move(done)) {}
  ~Dial() { end(); }

  void start(const To &to, int ms) {
    timer_ = loop_.after(ms, [this] { timer_ = 0, over("timed out"); });
    std::string why;
    at_ = look(to.host, to.port, true, why);
    if (!at_.empty()) return next();
    // A name: whoever answers for it may take long, and this may be gone by then.
    struct Box {
      std::mutex lock;
      Loop *loop;
    };
    const auto box = std::make_shared<Box>();
    box->loop = &loop_;
    unbox_ = [box] { std::lock_guard<std::mutex> g(box->lock); box->loop = nullptr; };
    std::thread([box, to, me = weak_from_this()] {
      std::string why;
      auto l = look(to.host, to.port, false, why);
      std::lock_guard<std::mutex> g(box->lock);
      if (box->loop) box->loop->post([me, l = std::move(l), why] {
        const auto d = me.lock();
        if (!d || !d->done_) return;
        d->at_ = l;
        l.empty() ? d->over(why) : d->next();
      });
    }).detach();
  }
  void end() {
    done_ = nullptr;
    if (unbox_) std::exchange(unbox_, nullptr)();
    loop_.cancel(timer_), loop_.cancel(step_), timer_ = step_ = 0;
    drop();
  }

private:
  void drop() {
    if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
    fd_ = -1, open_ = false;
  }
  void over(const std::string &why, const std::string &line = {}) {
    const auto keep = shared_from_this();
    const Done done = std::move(done_);
    const int fd = why.empty() ? std::exchange(fd_, -1) : -1;
    if (fd >= 0) loop_.unwatch(fd);
    const std::string from = k_ ? at_[k_ - 1].text() : "";
    end();
    if (done) done(why, line, fd, from);
    else if (fd >= 0) net::close(fd);
  }
  void next() {
    if (k_ >= at_.size()) return over(why_);
    const Address &a = at_[k_++];
    fd_ = net::socket(a.a.ss_family, SOCK_STREAM);
    if (fd_ < 0) return no(net::error());
    net::nonblock(fd_), alive(fd_);
    if (net::connect(fd_, reinterpret_cast<const sockaddr *>(&a.a), a.n) != 0 && !net::pending(net::error())) return no(net::error());
    loop_.watch(fd_, true, [me = weak_from_this()](bool, bool) { if (const auto d = me.lock()) d->ready(); });
    if (k_ < at_.size()) step_ = loop_.after(kTryMs, [this] { step_ = 0, no(ETIMEDOUT); });
  }
  void no(int e) {
    const Address &a = at_[k_ - 1];
    const int port = ntohs(a.a.ss_family == AF_INET ? reinterpret_cast<const sockaddr_in *>(&a.a)->sin_port : reinterpret_cast<const sockaddr_in6 *>(&a.a)->sin6_port);
    why_ = "connect " + netError(e) + " " + a.text() + ":" + std::to_string(port);
    loop_.cancel(step_), step_ = 0;
    drop(), next();
  }
  void ready() {
    if (!open_) {
      if (const int e = net::failed(fd_)) return no(e);
      open_ = true;
      loop_.cancel(step_), step_ = 0;
      if (net::send(fd_, hello_.data(), hello_.size()) != ssize_t(hello_.size())) return over("write " + netError(net::error()));
      return loop_.want(fd_, true, false);
    }
    for (char c;;) { // one by one: the rest is the phone's
      const ssize_t n = net::recv(fd_, &c, 1);
      if (n == 0) return over("closed");
      if (n < 0) {
        const int e = net::error();
        return net::again(e) ? void() : over("read " + netError(e));
      }
      if (c == '\n') return over("", trim(line_));
      if ((line_ += c).size() > kLine) return over("bad reply");
    }
  }

  Loop &loop_;
  const std::string hello_;
  Done done_;
  std::function<void()> unbox_;
  std::vector<Address> at_;
  size_t k_ = 0; // tried
  std::string why_, line_;
  int fd_ = -1, timer_ = 0, step_ = 0;
  bool open_ = false;
};

RelayHost::To RelayHost::parse(const std::string &addr) {
  const std::string v = trim(addr);
  if (v.empty() || v.size() > 255) return {};
  const bool six = v[0] == '[';
  const size_t end = six ? v.find(']') : std::min(v.find(':'), v.size());
  if (end == v.npos) return {};
  To to{six ? v.substr(1, end - 1) : v.substr(0, end), kPort};
  const char *const ok = six ? "0123456789abcdefABCDEF:." : "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-";
  const std::string rest = v.substr(six ? end + 1 : end);
  if (to.host.empty() || to.host.find_first_not_of(ok) != to.host.npos) return {};
  if (!rest.empty()) {
    if (rest[0] != ':' || rest.size() < 2 || rest.size() > 6 || rest.find_first_not_of("0123456789", 1) != rest.npos) return {};
    to.port = atoi(rest.c_str() + 1);
  }
  return to.port > 0 && to.port < 65536 ? to : To{};
}
std::string RelayHost::key(const std::string &k) {
  std::string o;
  for (const char c : k) if (c >= 0x21 && c <= 0x7e && o.size() < 128) o += c;
  return o;
}
std::string RelayHost::idOf(const std::string &fp) { return sha256Hex("twindesk-relay:" + fp).substr(0, 32); }

RelayHost::RelayHost(Loop &loop, const std::string &addr, const std::string &k, std::string id, std::function<void(int, const std::string &)> give, std::function<void()> state, Times times)
    : loop_(loop), to_(parse(addr)), key_(key(k).empty() ? "-" : key(k)), id_(std::move(id)), give_(std::move(give)), changed_(std::move(state)), times_(times), wait_(times.first) {}
RelayHost::~RelayHost() {
  running_ = false;
  loop_.cancel(timer_), loop_.cancel(pinger_);
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
  for (const auto &d : takes_) d->end();
  if (dial_) dial_->end();
}

void RelayHost::start() {
  if (running_ || to_.host.empty() || id_.empty()) return;
  running_ = true;
  connect();
}
void RelayHost::stop() {
  running_ = false;
  loop_.cancel(timer_), loop_.cancel(pinger_), timer_ = pinger_ = 0;
  if (dial_) dial_->end(), dial_.reset();
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_), fd_ = -1;
  set("off");
}
void RelayHost::set(const char *state, const std::string &error) {
  if (state_ == state && error_ == error) return;
  state_ = state, error_ = error;
  if (changed_) changed_();
}
void RelayHost::fail(const std::string &why) {
  loop_.cancel(pinger_), pinger_ = 0;
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_), fd_ = -1;
  if (!running_) return;
  timer_ = loop_.after(wait_, [this] { timer_ = 0, connect(); });
  wait_ = std::min(wait_ * 2, 5 * 60000);
  set("failed", why);
}

void RelayHost::connect() {
  if (!running_) return;
  set("connecting");
  dial_ = std::make_shared<Dial>(loop_, "TDR1 host " + id_ + " " + key_ + "\n", [this](const std::string &why, const std::string &line, int fd, const std::string &) {
    const auto keep = std::move(dial_);
    if (!why.empty() || line != "ok") {
      if (fd >= 0) net::close(fd);
      return fail(!why.empty() ? why : line == "key" ? "The relay’s key is wrong" : "Not a TwinDesk relay");
    }
    fd_ = fd, in_.clear(), wait_ = times_.first, last_ = loop_.now();
    ping();
    loop_.watch(fd_, false, [this](bool, bool) { read(); });
    set("ready");
  });
  const auto d = dial_;
  d->start(to_, 10000);
}
void RelayHost::ping() {
  pinger_ = loop_.after(times_.ping, [this] {
    pinger_ = 0;
    if (loop_.now() - last_ > times_.dead) return fail("The relay stopped answering");
    net::send(fd_, "ping\n", 5);
    ping();
  });
}
void RelayHost::read() {
  char b[4096];
  const ssize_t n = net::recv(fd_, b, sizeof b);
  if (n < 0 && net::again(net::error())) return;
  if (n < 0) return fail("read " + netError(net::error()));
  if (n == 0) return fail("The relay closed the connection");
  last_ = loop_.now(), in_.append(b, size_t(n));
  for (size_t e; (e = in_.find('\n')) != in_.npos;) {
    const std::string l = trim(in_.substr(0, e));
    in_.erase(0, e + 1);
    if (l.size() > 5 && l.size() < 15 && l.compare(0, 5, "call ") == 0 && l.find_first_not_of("0123456789", 5) == l.npos) take(l.substr(5));
  }
  if (in_.size() > kMost) fail("bad reply");
}

// A phone asked: a connection of its own, handed to the session's server once it's spliced.
void RelayHost::take(const std::string &n) {
  const auto me = std::make_shared<std::weak_ptr<Dial>>();
  const auto d = std::make_shared<Dial>(loop_, "TDR1 take " + id_ + " " + n + " " + key_ + "\n", [this, me](const std::string &why, const std::string &line, int fd, const std::string &from) {
    takes_.erase(me->lock());
    if (!why.empty()) return;
    line == "ok" ? give_(fd, from) : net::close(fd);
  });
  *me = d, takes_.insert(d);
  d->start(to_, times_.take);
}

void HomeRelay::apply(const Json &relay) {
  const std::string addr = RelayHost::parse(relay["addr"].s()).host.empty() ? "" : trim(relay["addr"].s()), key = addr.empty() ? "" : RelayHost::key(relay["key"].s());
  const std::string now = Json(Json::List{addr, key}).text();
  if (now == applied_) return;
  applied_ = now, addr_ = addr, key_ = key;
  if (host_) host_->stop();
  host_.reset();
  if (addr.empty() || fp_.empty()) return;
  host_ = std::make_unique<RelayHost>(loop_, addr, key, RelayHost::idOf(fp_), [this](int fd, const std::string &from) {
    from_.insert(from.rfind("::ffff:", 0) == 0 ? from.substr(7) : from);
    give_(fd);
  }, changed_, times_);
  host_->start();
}
Json HomeRelay::view() const {
  Json v = host_ ? host_->view() : Json{{"state", "off"}, {"error", ""}};
  v.set("addr", host_ ? host_->to().host + ":" + std::to_string(host_->to().port) : "");
  return v;
}
Json HomeRelay::welcome() const { return host_ ? Json{{"addr", addr_}, {"key", key_}, {"id", RelayHost::idOf(fp_)}} : Json(); }

} // namespace td
