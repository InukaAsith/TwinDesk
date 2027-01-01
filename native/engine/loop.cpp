// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "loop.h"
#include "net.h"
#include <algorithm>
#include <chrono>
#include <climits>
#include <csignal>
#include <stdexcept>
#ifdef _WIN32
#include <mmsystem.h>
#endif

namespace td {

int64_t Loop::steady() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
int64_t Loop::now() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count(); }

Loop::Loop() {
#ifdef _WIN32
  // WSAPoll knows sockets only: one that talks to itself.
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  socklen_t n = sizeof a;
  const int fd = wake_[0] = wake_[1] = net::socket(AF_INET, SOCK_DGRAM);
  if (fd < 0 || bind(fd, reinterpret_cast<sockaddr *>(&a), n) != 0 || getsockname(fd, reinterpret_cast<sockaddr *>(&a), &n) != 0 || connect(fd, reinterpret_cast<sockaddr *>(&a), n) != 0) throw std::runtime_error("no socket");
  net::nonblock(fd);
#else
  signal(SIGPIPE, SIG_IGN); // a write to someone who left is an error, not the end of us
  if (pipe(wake_) != 0) throw std::runtime_error("no pipe");
  for (const int fd : wake_) net::nonblock(fd);
#endif
}
Loop::~Loop() {
  // What's still waiting may own things that use this loop: they go while it's whole.
  const auto w = std::move(watches_);
  const auto t = std::move(timers_);
  const auto p = std::move(posts_);
  watches_.clear(), timers_.clear();
  net::close(wake_[0]);
  if (wake_[1] != wake_[0]) net::close(wake_[1]);
}

int Loop::after(int ms, std::function<void()> fn) {
  next_ = next_ == INT_MAX ? 1 : next_ + 1;
  timers_.emplace(steady() + std::max(ms, 1), Timer{next_, std::move(fn)});
  return next_;
}
void Loop::cancel(int id) {
  if (!id) return;
  for (auto x = timers_.begin(); x != timers_.end(); ++x) if (x->second.id == id) {
    const Timer gone = std::move(x->second); // let go after it's out of the list
    timers_.erase(x);
    return;
  }
}

void Loop::watch(int fd, bool write, std::function<void(bool, bool)> fn) { watches_[fd] = std::make_shared<Watch>(Watch{true, write, std::move(fn)}); }
void Loop::want(int fd, bool read, bool write) {
  const auto x = watches_.find(fd);
  if (x != watches_.end()) x->second->read = read, x->second->write = write;
}
void Loop::unwatch(int fd) {
  const auto x = watches_.find(fd);
  if (x == watches_.end()) return;
  const auto gone = std::move(x->second);
  watches_.erase(x);
}

void Loop::post(std::function<void()> fn) {
  bool first;
  {
    std::lock_guard<std::mutex> g(lock_);
    first = posts_.empty();
    posts_.push_back(std::move(fn));
  }
  if (first && std::this_thread::get_id() != running_) wake(); // itself looks before it sleeps
}
void Loop::stop() {
  {
    std::lock_guard<std::mutex> g(lock_);
    stop_ = true;
  }
  wake();
}

void Loop::wake() {
#ifdef _WIN32
  net::send(wake_[1], "", 1);
#else
  (void)!write(wake_[1], "", 1);
#endif
}
void Loop::slept() {
  char b[256];
#ifdef _WIN32
  while (net::recv(wake_[0], b, sizeof b) >= 0) {}
#else
  while (read(wake_[0], b, sizeof b) == ssize_t(sizeof b)) {}
#endif
}

void Loop::posted() {
  std::vector<std::function<void()>> l;
  {
    std::lock_guard<std::mutex> g(lock_);
    l.swap(posts_);
  }
  for (auto &fn : l) {
    fn();
    fn = nullptr;
  }
}
void Loop::timers() {
  const int64_t t = steady();
  const int last = next_; // one set by another waits for the next round
  while (!timers_.empty()) {
    auto x = timers_.begin();
    while (x != timers_.end() && x->first <= t && x->second.id > last) ++x;
    if (x == timers_.end() || x->first > t) return;
    const auto fn = std::move(x->second.fn);
    timers_.erase(x);
    fn();
  }
}

void Loop::run() {
#ifdef _WIN32
  const auto poll = [](pollfd *f, size_t n, int ms) { return WSAPoll(f, ULONG(n), ms); };
  using Fd = SOCKET;
#else
  using Fd = int;
#endif
#ifdef _WIN32
  // Windows counts time in 16 ms unless it's asked not to: asked while something is due sooner (the mouse), and a second on.
  struct Fine {
    int64_t until = 0;
    void want(bool soon) {
      const int64_t t = steady();
      if (soon) {
        if (!until) timeBeginPeriod(1);
        until = t + 1000;
      } else if (until && t > until) drop();
    }
    void drop() {
      if (until) timeEndPeriod(1);
      until = 0;
    }
    ~Fine() { drop(); }
  } fine;
  // … for a program whose windows are hidden too (Windows 11 would forget).
  PROCESS_POWER_THROTTLING_STATE asked{PROCESS_POWER_THROTTLING_CURRENT_VERSION, 4 /* IGNORE_TIMER_RESOLUTION */, 0};
  SetProcessInformation(GetCurrentProcess(), ProcessPowerThrottling, &asked, sizeof asked);
#endif
  running_ = std::this_thread::get_id();
  std::vector<pollfd> fds;
  for (;;) {
    int wait = -1;
    {
      std::lock_guard<std::mutex> g(lock_);
      if (stop_) return void(stop_ = false);
      if (!posts_.empty()) wait = 0;
    }
    if (wait && !timers_.empty()) wait = int(std::clamp<int64_t>(timers_.begin()->first - steady(), 0, INT_MAX));
#ifdef _WIN32
    fine.want(wait > 0 && wait < 32);
    if (fine.until && (wait < 0 || wait > 1000)) wait = 1000; // to let go of it
#endif
    fds.assign(1, {Fd(wake_[0]), POLLIN, 0});
    for (const auto &[fd, w] : watches_) if (w->read || w->write) fds.push_back({Fd(fd), short((w->read ? POLLIN : 0) | (w->write ? POLLOUT : 0)), 0});
    if (poll(fds.data(), fds.size(), wait) < 0) {
      for (auto &f : fds) f.revents = 0;
    }
    if (fds[0].revents) slept();
    std::vector<std::pair<int, std::shared_ptr<Watch>>> ready; // as they were: a number closed and given out again meanwhile isn't the same one
    for (size_t k = 1; k < fds.size(); k++) if (fds[k].revents) ready.emplace_back(int(k), watches_[int(fds[k].fd)]);
    for (const auto &[k, w] : ready) {
      const auto x = watches_.find(int(fds[size_t(k)].fd));
      if (x == watches_.end() || x->second != w) continue;
      const short r = fds[size_t(k)].revents;
      w->fn(r & (POLLIN | POLLERR | POLLHUP | POLLNVAL), r & POLLOUT);
    }
    timers();
    posted();
  }
}

} // namespace td
