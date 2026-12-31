// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The engine's end of the three pipes to the window (native/shell/engine.h is the other; native/shell/node/wire.js is the
// same for Node.js). The window started us: 3 to it, 4 what happens there, 5 its answer while we wait. What we say goes out
// on a thread of its own, so a window that's busy never holds up the engine, nor the mouse.
#pragma once
#include "json.h"
#include "loop.h"
#include <condition_variable>
#include <deque>
#include <functional>
#include <map>
#include <mutex>
#include <stdexcept>
#include <thread>
#ifdef _WIN32
#include "net.h"
#include <fcntl.h>
#include <io.h>
#else
#include <cerrno>
#include <csignal>
#include <fcntl.h>
#include <unistd.h>
#endif

namespace td {

class WindowPipe {
public:
  // on: what happens there, on the loop. gone: the window's program has ended.
  WindowPipe(Loop &loop, std::function<void(const Json &)> on, std::function<void()> gone) : loop_(loop), on_(std::move(on)), gone_(std::move(gone)) {
    for (const int fd : {kOut, kIn, kAnswers}) {
#ifdef _WIN32
      const HANDLE h = HANDLE(_get_osfhandle(fd));
      if (h == INVALID_HANDLE_VALUE) throw std::runtime_error("started without its window");
      _setmode(fd, _O_BINARY);
      SetHandleInformation(h, HANDLE_FLAG_INHERIT, 0); // ours alone: the programs we start don't hold it open
#else
      if (fcntl(fd, F_SETFD, FD_CLOEXEC)) throw std::runtime_error("started without its window");
#endif
    }
#ifndef _WIN32
    signal(SIGPIPE, SIG_IGN);
#endif
    writer_ = std::thread([this] { writes(); });
  }
  ~WindowPipe() {
    {
      std::lock_guard<std::mutex> l(m_);
      stop_ = true;
    }
    more_.notify_all();
    writer_.join(); // what was said last is out
    *alive_ = false;
  }
  WindowPipe(const WindowPipe &) = delete;
  WindowPipe &operator=(const WindowPipe &) = delete;

  // What's taken before the loop, on the reading thread: a controller's states, a camera's pictures. true: it was that. null: nothing any more.
  void first(const std::string &who, std::function<bool(const Json &)> fn) {
    std::lock_guard<std::mutex> l(first_->m);
    if (fn) first_->fns[who] = std::move(fn);
    else first_->fns.erase(who);
  }

  // After the first ask: from here on it's told what happens. The thread waits in a read until the window ends, or we do.
  void listen() {
    std::thread([this, &loop = loop_, alive = alive_, first = first_] {
      for (std::string s; frame(kIn, s);) {
        Json m;
        if (!Json::parse(s, m)) break;
        {
          std::lock_guard<std::mutex> l(first->m);
          if (std::any_of(first->fns.begin(), first->fns.end(), [&](const auto &x) { return x.second(m); })) continue;
        }
        loop.post([this, alive, m = std::move(m)] {
          if (!*alive) return;
          if (m["r"].kind() != Json::Number) return on_(m);
          if (auto x = calls_.extract(m["r"].i())) x.mapped()(m["err"] ? Json() : m["v"]);
        });
      }
      loop.post([this, alive] { if (*alive) gone_(); });
    }).detach();
  }

  void send(const char *op, Json a = Json{}) { queue(op, std::move(a), false); }
  void call(const char *op, Json a, std::function<void(const Json &)> then) { // what takes a while; null: it couldn't
    a.set("i", ++call_), calls_[call_] = std::move(then);
    queue(op, std::move(a), false);
  }
  Json ask(const char *op, Json a = Json{}) { // waits: only while starting
    queue(op, std::move(a), true);
    std::string s;
    Json m;
    if (!frame(kAnswers, s) || !Json::parse(s, m)) throw std::runtime_error("the window is gone");
    return m["v"];
  }

private:
  static constexpr int kOut = 3, kIn = 4, kAnswers = 5;
  static constexpr uint32_t kMost = 256u << 20;

  static bool exactly(int fd, char *to, size_t n) {
    while (n) {
#ifdef _WIN32
      const int got = _read(fd, to, unsigned(n));
#else
      const ssize_t got = ::read(fd, to, n);
      if (got < 0 && errno == EINTR) continue;
#endif
      if (got <= 0) return false;
      to += got, n -= size_t(got);
    }
    return true;
  }
  static bool frame(int fd, std::string &s) {
    uint8_t h[4];
    if (!exactly(fd, reinterpret_cast<char *>(h), 4)) return false;
    const uint32_t n = uint32_t(h[0]) | uint32_t(h[1]) << 8 | uint32_t(h[2]) << 16 | uint32_t(h[3]) << 24;
    if (!n || n > kMost) return false;
    s.resize(n);
    return exactly(fd, s.data(), n);
  }
  void queue(const char *op, Json a, bool wait) {
    Json m{{"op", op}};
    for (const auto &[k, v] : a.map()) m.set(k, v);
    if (wait) m.set("s", 1);
    const std::string s = m.text();
    std::string b(4, 0);
    for (int k = 0; k < 4; k++) b[size_t(k)] = char(uint32_t(s.size()) >> (8 * k));
    {
      std::lock_guard<std::mutex> l(m_);
      queue_.push_back(b + s);
    }
    more_.notify_one();
  }
  void writes() {
    for (bool ok = true;;) {
      std::string b;
      {
        std::unique_lock<std::mutex> l(m_);
        more_.wait(l, [this] { return stop_ || !queue_.empty(); });
        if (queue_.empty()) return;
        b = std::move(queue_.front());
        queue_.pop_front();
      }
      for (size_t at = 0; ok && at < b.size();) {
#ifdef _WIN32
        const int n = _write(kOut, b.data() + at, unsigned(std::min<size_t>(b.size() - at, 1u << 20)));
#else
        const ssize_t n = ::write(kOut, b.data() + at, b.size() - at);
        if (n < 0 && errno == EINTR) continue;
#endif
        if (n <= 0) ok = false; // it's gone; the reader says so
        else at += size_t(n);
      }
    }
  }

  struct First {
    std::mutex m;
    std::map<std::string, std::function<bool(const Json &)>> fns;
  };
  Loop &loop_;
  const std::shared_ptr<First> first_ = std::make_shared<First>();
  const std::function<void(const Json &)> on_;
  const std::function<void()> gone_;
  std::mutex m_;
  std::condition_variable more_;
  std::deque<std::string> queue_;
  bool stop_ = false;
  std::map<int, std::function<void(const Json &)>> calls_;
  int call_ = 0;
  std::thread writer_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
