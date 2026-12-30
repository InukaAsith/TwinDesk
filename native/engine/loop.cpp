// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "loop.h"
#include <algorithm>
#include <chrono>
#include <climits>
#include <csignal>
#include <fcntl.h>
#include <poll.h>
#include <stdexcept>
#include <unistd.h>

namespace td {

int64_t Loop::steady() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
int64_t Loop::now() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count(); }

Loop::Loop() {
  signal(SIGPIPE, SIG_IGN); // a write to someone who left is an error, not the end of us
  if (pipe(wake_) != 0) throw std::runtime_error("no pipe");
  for (const int fd : wake_) fcntl(fd, F_SETFL, O_NONBLOCK), fcntl(fd, F_SETFD, FD_CLOEXEC);
}
Loop::~Loop() {
  // What's still waiting may own things that use this loop: they go while it's whole.
  const auto w = std::move(watches_);
  const auto t = std::move(timers_);
  const auto p = std::move(posts_);
  watches_.clear(), timers_.clear();
  for (const int fd : wake_) close(fd);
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
  if (first) (void)!write(wake_[1], "", 1);
}
void Loop::stop() {
  {
    std::lock_guard<std::mutex> g(lock_);
    stop_ = true;
  }
  (void)!write(wake_[1], "", 1);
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
  std::vector<pollfd> fds;
  for (;;) {
    int wait = -1;
    {
      std::lock_guard<std::mutex> g(lock_);
      if (stop_) return void(stop_ = false);
      if (!posts_.empty()) wait = 0;
    }
    if (wait && !timers_.empty()) wait = int(std::clamp<int64_t>(timers_.begin()->first - steady(), 0, INT_MAX));
    fds.assign(1, {wake_[0], POLLIN, 0});
    for (const auto &[fd, w] : watches_) if (w->read || w->write) fds.push_back({fd, short((w->read ? POLLIN : 0) | (w->write ? POLLOUT : 0)), 0});
    if (poll(fds.data(), nfds_t(fds.size()), wait) < 0) {
      for (auto &f : fds) f.revents = 0;
    }
    if (fds[0].revents) {
      char b[256];
      while (read(wake_[0], b, sizeof b) == ssize_t(sizeof b)) {}
    }
    std::vector<std::pair<int, std::shared_ptr<Watch>>> ready; // as they were: a number closed and given out again meanwhile isn't the same one
    for (size_t k = 1; k < fds.size(); k++) if (fds[k].revents) ready.emplace_back(int(k), watches_[fds[k].fd]);
    for (const auto &[k, w] : ready) {
      const auto x = watches_.find(fds[size_t(k)].fd);
      if (x == watches_.end() || x->second != w) continue;
      const short r = fds[size_t(k)].revents;
      w->fn(r & (POLLIN | POLLERR | POLLHUP | POLLNVAL), r & POLLOUT);
    }
    timers();
    posted();
  }
}

} // namespace td
