// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include <algorithm>
#include <cerrno>
#include <chrono>
#include <csignal>
#include <future>
#include <mutex>
#include <poll.h>
#include <string>
#include <sys/wait.h>
#include <unistd.h>
#include <utility>
#include <vector>

namespace td::mac {

// mac/helper.js stop: finish stdin, but keep reading. Swift may still be answering
// an earlier request when it removes the virtual displays and releases held input.
// Neither loop runs reliably at shutdown. Each worker owns just its child and pipes.
class HelperExits {
  std::mutex lock_;
  std::vector<std::future<void>> jobs_; // async futures join at process exit

  static void drain(pid_t pid, int in, int out, const std::string &pending) {
    using namespace std::chrono;
    const auto start = steady_clock::now();
    size_t at = 0;
    bool term = false;
    while (true) {
      if (in >= 0 && at == pending.size()) close(std::exchange(in, -1));
      const pid_t r = waitpid(pid, nullptr, WNOHANG);
      if (r == pid || (r < 0 && errno != EINTR)) break;
      const auto elapsed = steady_clock::now() - start;
      if (!term && elapsed >= seconds(1)) {
        kill(pid, SIGTERM);
        term = true;
      }
      if (elapsed >= seconds(2)) { // a helper stuck even after SIGTERM must not outlive us
        kill(pid, SIGKILL);
        while (waitpid(pid, nullptr, 0) < 0 && errno == EINTR) {}
        break;
      }
      pollfd fds[] = {{in, POLLOUT, 0}, {out, POLLIN, 0}};
      if (poll(fds, 2, 20) <= 0) continue;
      if (fds[0].revents) {
        const ssize_t n = write(in, pending.data() + at, pending.size() - at);
        if (n > 0) at += size_t(n);
        else if (!n || (errno != EINTR && errno != EAGAIN)) close(std::exchange(in, -1));
      }
      if (fds[1].revents) {
        char buf[16384];
        const ssize_t n = read(out, buf, sizeof buf);
        if (!n || (n < 0 && errno != EINTR && errno != EAGAIN)) close(std::exchange(out, -1));
      }
    }
    if (in >= 0) close(in);
    if (out >= 0) close(out);
  }

public:
  void finish(pid_t pid, int in, int out, std::string pending) {
    auto job = std::async(std::launch::async, drain, pid, in, out, std::move(pending));
    std::lock_guard<std::mutex> guard(lock_);
    jobs_.erase(std::remove_if(jobs_.begin(), jobs_.end(), [](auto &j) {
      return j.wait_for(std::chrono::seconds(0)) == std::future_status::ready;
    }), jobs_.end());
    jobs_.push_back(std::move(job));
  }
};

} // namespace td::mac
