// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// pactl for loopback.cpp: run beside the engine, which never waits for it.
#include "loop.h"
#include "loopback.h"
#include <cerrno>
#include <csignal>
#include <cstring>
#include <fcntl.h>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>
#include <utility>

extern char **environ;

namespace td {

namespace {

constexpr int kWait = 8000; // ms
constexpr size_t kMost = 4 << 20;

std::string trim(const std::string &s) {
  const size_t a = s.find_first_not_of(" \t\r\n"), b = s.find_last_not_of(" \t\r\n");
  return a == std::string::npos ? "" : s.substr(a, b + 1 - a);
}

// One pactl: what it says, and how it ended. Holds itself until then.
struct Run : std::enable_shared_from_this<Run> {
  Loop &loop;
  pid_t pid = -1;
  int out = -1, err = -1, timer = 0;
  std::string said, wrong;
  std::function<void(const std::string &)> line; // subscribe: each as it comes
  Loopback::Done done;
  explicit Run(Loop &l) : loop(l) {}

  int start(Loopback::Args a, bool errors) { // 0, or why not
    a.insert(a.begin(), "pactl");
    int o[2] = {-1, -1}, e[2] = {-1, -1};
    if (pipe2(o, O_CLOEXEC) != 0) return errno;
    if (pipe2(e, O_CLOEXEC) != 0) return ::close(o[0]), ::close(o[1]), errno;
    posix_spawn_file_actions_t to;
    posix_spawn_file_actions_init(&to);
    posix_spawn_file_actions_addopen(&to, 0, "/dev/null", O_RDONLY, 0);
    posix_spawn_file_actions_adddup2(&to, o[1], 1);
    if (errors) posix_spawn_file_actions_adddup2(&to, e[1], 2);
    else posix_spawn_file_actions_addopen(&to, 2, "/dev/null", O_WRONLY, 0);
    std::vector<char *> argv, env;
    for (auto &x : a) argv.push_back(x.data());
    argv.push_back(nullptr);
    char c[] = "LC_ALL=C"; // "Sink Input #", not what it's called in the person's language
    for (char **v = environ; *v; v++) if (strncmp(*v, "LC_ALL=", 7) != 0 && strncmp(*v, "LANGUAGE=", 9) != 0) env.push_back(*v);
    env.push_back(c), env.push_back(nullptr);
    const int bad = posix_spawnp(&pid, argv[0], &to, nullptr, argv.data(), env.data());
    posix_spawn_file_actions_destroy(&to);
    ::close(o[1]), ::close(e[1]);
    out = o[0], err = e[0];
    if (bad) return ::close(out), ::close(err), out = err = -1, pid = -1, bad;
    for (int *fd : {&out, &err}) {
      fcntl(*fd, F_SETFL, O_NONBLOCK);
      loop.watch(*fd, false, [me = shared_from_this(), fd](bool, bool) { me->read(*fd); });
    }
    return 0;
  }
  void read(int &fd) {
    const auto me = shared_from_this();
    char b[8192];
    for (;;) {
      const ssize_t n = ::read(fd, b, sizeof b);
      if (n < 0 && (errno == EAGAIN || errno == EINTR)) return;
      if (n <= 0) break;
      std::string &to = &fd == &err ? wrong : said;
      if (to.size() < kMost) to.append(b, size_t(n));
      if (line && &fd == &out) for (size_t k; fd >= 0 && (k = said.find('\n')) != std::string::npos;) {
        const std::string l = said.substr(0, k);
        said.erase(0, k + 1);
        line(l);
      }
      if (fd < 0) return;
    }
    close(fd);
    if (out < 0 && err < 0) ended(0);
  }
  void close(int &fd) {
    if (fd < 0) return;
    loop.unwatch(fd), ::close(fd), fd = -1;
  }
  void ended(int tries) { // it closed its output: it's about to end
    int status = 0;
    const pid_t r = pid > 0 ? waitpid(pid, &status, WNOHANG) : -1;
    if (r == 0) {
      if (tries == 200) kill(pid, SIGKILL);
      loop.after(tries < 20 ? 1 : 10, [me = shared_from_this(), tries] { me->ended(tries + 1); });
      return;
    }
    if (timer) loop.cancel(timer);
    pid = -1, timer = 0;
    if (!done) return;
    const bool ok = r > 0 && WIFEXITED(status) && WEXITSTATUS(status) == 0;
    std::exchange(done, nullptr)(ok, ok ? trim(said) : !trim(wrong).empty() ? trim(wrong) : "pactl failed");
  }
  void stop() {
    if (pid > 0) kill(pid, SIGTERM);
    line = nullptr, close(out), close(err);
    if (pid > 0) ended(0);
  }
};

} // namespace

Loopback::Hooks Loopback::system(Loop &loop, std::function<std::set<int>()> pids, std::function<void(const std::string &)> log) {
  Hooks h;
  h.pactl = [&loop](const Args &a, Done done) {
    const auto r = std::make_shared<Run>(loop);
    r->done = done;
    if (const int bad = r->start(a, true)) {
      loop.post([done, bad] { if (done) done(false, bad == ENOENT ? "PulseAudio or PipeWire (pactl) is not installed" : strerror(bad)); });
      return;
    }
    r->timer = loop.after(kWait, [w = std::weak_ptr<Run>(r)] { if (const auto r = w.lock()) r->timer = 0, r->stop(); });
  };
  h.subscribe = [&loop](std::function<void(const std::string &)> line) -> std::function<void()> {
    const auto r = std::make_shared<Run>(loop);
    r->line = std::move(line);
    r->start({"subscribe"}, false);
    return [w = std::weak_ptr<Run>(r)] { if (const auto r = w.lock()) r->stop(); };
  };
  h.later = [&loop](std::function<void()> f) { loop.post(std::move(f)); };
  h.pids = std::move(pids), h.log = std::move(log);
  return h;
}

} // namespace td
