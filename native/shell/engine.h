// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The engine's process (node/start.js) and the three pipes to it (node/wire.js says what's on them).
// Unix: Mac and Linux. What it asks comes to `on` on the thread that started it, in order (post does that).
#pragma once
#include "../engine/json.h"
#include <cerrno>
#include <condition_variable>
#include <deque>
#include <fcntl.h>
#include <functional>
#include <mutex>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <thread>
#include <unistd.h>

extern char **environ;

namespace td {

class Engine {
public:
  using Post = std::function<void(std::function<void()>)>; // runs it on the window thread
  std::function<void(Json)> on;
  std::function<void(int status)> ended;

  Engine(const std::vector<std::string> &argv, const std::vector<std::string> &env, Post post) : post_(std::move(post)) {
    int out[2], in[2], answers[2];
    if (pipe(out) || socketpair(AF_UNIX, SOCK_STREAM, 0, in) || pipe(answers)) return;
    for (int fd : {out[0], out[1], in[0], in[1], answers[0], answers[1]}) fcntl(fd, F_SETFD, FD_CLOEXEC);
    requests_ = out[0], events_ = in[0], answers_ = answers[1];
    // Above 5 first: one of ours may be 3, 4 or 5 itself.
    const int a = fcntl(out[1], F_DUPFD_CLOEXEC, 20), b = fcntl(in[1], F_DUPFD_CLOEXEC, 20), c = fcntl(answers[0], F_DUPFD_CLOEXEC, 20);
    posix_spawn_file_actions_t f;
    posix_spawn_file_actions_init(&f);
    posix_spawn_file_actions_adddup2(&f, a, 3);
    posix_spawn_file_actions_adddup2(&f, b, 4);
    posix_spawn_file_actions_adddup2(&f, c, 5);
    std::vector<char *> av, ev;
    for (const auto &x : argv) av.push_back(const_cast<char *>(x.c_str()));
    av.push_back(nullptr);
    for (char **e = environ; *e; e++) {
      const std::string_view v(*e);
      bool ours = false;
      for (const auto &x : env) ours |= v.substr(0, x.find('=') + 1) == std::string_view(x).substr(0, x.find('=') + 1);
      if (!ours) ev.push_back(*e);
    }
    for (const auto &x : env) ev.push_back(const_cast<char *>(x.c_str()));
    ev.push_back(nullptr);
    if (posix_spawnp(&pid_, av[0], &f, nullptr, av.data(), ev.data())) pid_ = 0;
    posix_spawn_file_actions_destroy(&f);
    for (int fd : {a, b, c, out[1], in[1], answers[0]}) close(fd);
    if (!pid_) return;
    signal(SIGPIPE, SIG_IGN);
    writer_ = std::thread([this] { writes(); });
    reader_ = std::thread([this] { reads(); });
  }
  ~Engine() {
    {
      std::lock_guard<std::mutex> l(m_);
      stop_ = true;
    }
    more_.notify_all();
    if (events_ >= 0) shutdown(events_, SHUT_RDWR);
    if (writer_.joinable()) writer_.join();
    if (reader_.joinable()) reader_.join(); // it ends with the engine, whose end of the pipe closes
    for (int fd : {requests_, events_, answers_}) if (fd >= 0) close(fd);
  }
  Engine(const Engine &) = delete;

  bool ok() const { return pid_ > 0; }
  pid_t pid() const { return pid_; }

  void event(Json m) { queue(m.text()); }
  void result(const Json &id, Json v) { event({{"r", id}, {"v", std::move(v)}}); }
  void failed(const Json &id, const std::string &why) { event({{"r", id}, {"err", why.empty() ? "failed" : why}}); }
  // To the one waiting in wire.ask: at once (it reads nothing else until then).
  void answer(Json v) {
    std::string b = frame(Json{{"v", std::move(v)}}.text());
    all(answers_, b);
  }

private:
  static std::string frame(const std::string &s) {
    const uint32_t n = uint32_t(s.size());
    std::string b(4, 0);
    for (int k = 0; k < 4; k++) b[size_t(k)] = char(n >> (8 * k));
    return b + s;
  }
  static bool all(int fd, const std::string &b) {
    for (size_t at = 0; at < b.size();) {
      const ssize_t n = ::write(fd, b.data() + at, b.size() - at);
      if (n < 0 && errno == EINTR) continue;
      if (n <= 0) return false;
      at += size_t(n);
    }
    return true;
  }
  static bool exactly(int fd, char *to, size_t n) {
    while (n) {
      const ssize_t got = ::read(fd, to, n);
      if (got < 0 && errno == EINTR) continue;
      if (got <= 0) return false;
      to += got, n -= size_t(got);
    }
    return true;
  }

  void queue(const std::string &s) {
    {
      std::lock_guard<std::mutex> l(m_);
      queue_.push_back(frame(s));
    }
    more_.notify_one();
  }
  void writes() {
    for (;;) {
      std::string b;
      {
        std::unique_lock<std::mutex> l(m_);
        more_.wait(l, [this] { return stop_ || !queue_.empty(); });
        if (stop_) return;
        b = std::move(queue_.front());
        queue_.pop_front();
      }
      if (!all(events_, b)) return;
    }
  }
  void reads() {
    for (;;) {
      uint8_t h[4];
      if (!exactly(requests_, reinterpret_cast<char *>(h), 4)) break;
      const uint32_t n = uint32_t(h[0]) | uint32_t(h[1]) << 8 | uint32_t(h[2]) << 16 | uint32_t(h[3]) << 24;
      if (n > 256u << 20) break;
      std::string s(n, 0);
      if (!exactly(requests_, s.data(), n)) break;
      Json m;
      if (!Json::parse(s, m)) break;
      post_([this, m = std::move(m)] { if (on) on(m); });
    }
    int status = 0;
    while (waitpid(pid_, &status, 0) < 0 && errno == EINTR) {}
    post_([this, status] { if (ended) ended(status); });
  }

  Post post_;
  pid_t pid_ = 0;
  int requests_ = -1, events_ = -1, answers_ = -1;
  std::mutex m_;
  std::condition_variable more_;
  std::deque<std::string> queue_;
  bool stop_ = false;
  std::thread writer_, reader_;
};

} // namespace td
