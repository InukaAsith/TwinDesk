// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "sockets.h"
#include "net.h"
#include "web.h"
#include <deque>
#ifndef _WIN32
#include <sys/un.h>
#endif

namespace td {

namespace {
sockaddr_in to(const std::string &ip, int port, bool &ok) {
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(uint16_t(port));
  ok = port > 0 && port < 65536 && inet_pton(AF_INET, ip.c_str(), &a.sin_addr) == 1;
  return a;
}

class Tcp final : public TcpSock, public std::enable_shared_from_this<Tcp> {
public:
  Tcp(Loop &loop, int fd, bool open) : loop_(loop), fd_(fd), open_(open) {}
  ~Tcp() override { Tcp::destroy(); }

  void start(std::string error) {
    if (!error.empty()) return gone(std::move(error));
    net::set(fd_, IPPROTO_TCP, TCP_NODELAY);
    loop_.watch(fd_, !open_, [me = weak_from_this()](bool r, bool w) { if (const auto s = me.lock()) s->ready(r, w); });
    wants();
  }
  void write(std::string b) override {
    if (dead_ || ending_ || b.empty()) return;
    waiting_ += b.size();
    out_.push_back(std::move(b));
    if (open_) flush();
  }
  size_t waiting() const override { return waiting_; }
  void end() override {
    if (dead_ || ending_) return;
    ending_ = true;
    if (open_) flush();
  }
  void pause(bool on) override {
    if (dead_ || paused_ == on) return;
    paused_ = on;
    wants();
  }
  void destroy() override {
    if (dead_) return;
    dead_ = true;
    if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
    fd_ = -1;
    out_.clear(), waiting_ = at_ = 0;
  }

private:
  void wants() {
    if (!dead_) loop_.want(fd_, open_ && !paused_ && !ended_, !open_ || waiting_);
  }
  void gone(std::string why) {
    if (dead_) return;
    destroy();
    loop_.post([s = shared_from_this(), why = std::move(why)] { if (s->onClose) s->onClose(why); });
  }
  void ready(bool r, bool w) {
    const auto keep = shared_from_this();
    if (dead_) return;
    if (!open_) {
      if (const int e = net::failed(fd_)) return gone(netError(e));
      if (!w) return;
      open_ = true;
      if (onOpen) onOpen();
      if (dead_) return;
    }
    if (r && !paused_ && !ended_) read();
    if (dead_) return;
    const size_t was = waiting_;
    flush();
    if (!dead_ && was && !waiting_ && onDrain) onDrain();
  }
  void read() {
    for (size_t total = 0; !dead_ && !paused_ && total < (1 << 20);) { // then the others' turn
      static thread_local const net::Room b;
      const ssize_t n = net::recv(fd_, b, b.size);
      if (n < 0 && net::error() == EINTR) continue;
      if (n < 0 && net::again(net::error())) return;
      if (n < 0) return gone(netError(net::error()));
      if (!n) {
        ended_ = true;
        if (onEnd) onEnd();
        if (!dead_) ending_ = true, wants();
        return;
      }
      total += size_t(n);
      if (onData) onData({b.at.get(), size_t(n)});
    }
  }
  void flush() {
    while (!out_.empty()) {
      const std::string &b = out_.front();
      const ssize_t n = net::send(fd_, b.data() + at_, std::min<size_t>(b.size() - at_, 1 << 20));
      if (n < 0 && net::error() == EINTR) continue;
      if (n < 0 && net::again(net::error())) return wants();
      if (n <= 0) return gone(netError(net::error()));
      at_ += size_t(n), waiting_ -= size_t(n);
      if (at_ == b.size()) out_.pop_front(), at_ = 0;
    }
    if (ending_ && !half_) half_ = true, net::half(fd_);
    if (half_ && ended_) return gone("");
    wants();
  }

  Loop &loop_;
  int fd_;
  bool open_, dead_ = false, paused_ = false, ending_ = false, half_ = false, ended_ = false; // ended_: theirs
  std::deque<std::string> out_;
  size_t at_ = 0, waiting_ = 0; // at_: gone of the first
};

class Udp final : public Datagrams, public std::enable_shared_from_this<Udp> {
public:
  Udp(Loop &loop, int fd) : loop_(loop), fd_(fd) {}
  ~Udp() override { loop_.unwatch(fd_), net::close(fd_); }
  void send(const std::string &ip, int port, std::string b) override {
    bool ok;
    const sockaddr_in a = to(ip, port, ok);
    if (!ok) return;
    net::sendto(fd_, b.data(), b.size(), reinterpret_cast<const sockaddr *>(&a), sizeof a); // what doesn't go is lost, as datagrams are
    if (!watched_) { // it has a port of its own from now on
      watched_ = true;
      loop_.watch(fd_, false, [me = weak_from_this()](bool, bool) { if (const auto s = me.lock()) s->read(); });
    }
  }

private:
  void read() {
    const auto keep = shared_from_this();
    static thread_local const net::Room b;
    for (int k = 0; k < 64; k++) {
      const ssize_t n = net::recvfrom(fd_, b, b.size, nullptr, nullptr);
      if (n < 0) return;
      if (onData) onData({b.at.get(), size_t(n)});
      if (keep.use_count() == 1) return; // nobody else has it any more
    }
  }
  Loop &loop_;
  const int fd_;
  bool watched_ = false;
};

struct Listening final : Sockets::Listener {
  Listening(Loop &l, int f) : loop(l), fd(f) {}
  ~Listening() override { loop.unwatch(fd), net::close(fd); }
  Loop &loop;
  const int fd;
};
} // namespace

std::shared_ptr<TcpSock> LoopSockets::tcp(const std::string &ip, int port) {
  bool ok;
  const sockaddr_in a = to(ip, port, ok);
  const int fd = ok ? net::socket(AF_INET, SOCK_STREAM) : -1;
  std::string error;
  if (fd < 0) error = ok ? netError(net::error()) : "EINVAL";
  else {
    net::nonblock(fd);
    if (net::connect(fd, reinterpret_cast<const sockaddr *>(&a), sizeof a) != 0 && !net::pending(net::error())) error = netError(net::error());
  }
  auto s = std::make_shared<Tcp>(loop_, fd, false);
  s->start(std::move(error));
  return s;
}

std::shared_ptr<TcpSock> LoopSockets::local(const std::string &path) {
  int fd = -1;
  std::string error = "ENOENT";
#ifndef _WIN32
  sockaddr_un a{};
  a.sun_family = AF_UNIX;
  if (path.size() < sizeof a.sun_path) {
    memcpy(a.sun_path, path.c_str(), path.size() + 1);
    fd = net::socket(AF_UNIX, SOCK_STREAM);
    error = fd < 0 ? netError(net::error()) : "";
    if (fd >= 0) {
      net::nonblock(fd);
      if (net::connect(fd, reinterpret_cast<const sockaddr *>(&a), sizeof a) != 0 && !net::pending(net::error())) error = netError(net::error());
    }
  }
#else
  (void)path;
#endif
  auto s = std::make_shared<Tcp>(loop_, fd, false);
  s->start(std::move(error));
  return s;
}

std::shared_ptr<Datagrams> LoopSockets::udp() {
  const int fd = net::socket(AF_INET, SOCK_DGRAM);
  if (fd < 0) return nullptr;
  net::nonblock(fd);
  return std::make_shared<Udp>(loop_, fd);
}

std::unique_ptr<Sockets::Listener> LoopSockets::listen(int port, std::function<void(std::shared_ptr<TcpSock>)> fn, std::string &error) {
  const int fd = net::socket(AF_INET, SOCK_STREAM);
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(uint16_t(port)), a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  socklen_t n = sizeof a;
  if (fd >= 0) net::nonblock(fd), net::rebind(fd);
  if (fd < 0 || ::bind(fd, reinterpret_cast<sockaddr *>(&a), n) != 0 || ::listen(fd, 128) != 0 || ::getsockname(fd, reinterpret_cast<sockaddr *>(&a), &n) != 0) {
    error = netError(net::error());
    if (fd >= 0) net::close(fd);
    return nullptr;
  }
  auto l = std::make_unique<Listening>(loop_, fd);
  l->port = ntohs(a.sin_port);
  loop_.watch(fd, false, [&loop = loop_, fd, fn = std::move(fn)](bool, bool) {
    const int c = net::accept(fd);
    if (c < 0) return;
    net::nonblock(c);
    const auto s = std::make_shared<Tcp>(loop, c, true);
    fn(s);
    s->start("");
  });
  return l;
}

} // namespace td
