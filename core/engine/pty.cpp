// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "pty.h"
#ifndef _WIN32
#include <cerrno>
#include <csignal>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <pwd.h>
#include <sys/ioctl.h>
#include <sys/wait.h>
#include <termios.h>
#include <thread>
#include <unistd.h>
#include <utility>
#include <vector>

extern char **environ;

namespace td {
namespace {

class Shell final : public Pty {
public:
  Shell(Loop &loop, Hooks h, int fd, pid_t pid) : loop_(loop), h_(std::move(h)), fd_(fd), pid_(pid) {
    loop_.watch(fd_, false, [this](bool r, bool w) { w ? flush() : void(), r ? read() : void(); });
  }
  ~Shell() override {
    alive_.reset();
    if (fd_ >= 0) loop_.unwatch(fd_), ::close(fd_);
    if (pid_ <= 0) return;
    ::kill(-pid_, SIGHUP), ::kill(-pid_, SIGCONT);
    // Nobody waits for it here; one that won't go is ended.
    std::thread([pid = pid_] {
      int how;
      for (int k = 0; k < 30; k++) {
        const pid_t r = ::waitpid(pid, &how, WNOHANG);
        if (r == pid || (r < 0 && errno != EINTR)) return;
        ::usleep(100000);
      }
      ::kill(-pid, SIGKILL);
      while (::waitpid(pid, &how, 0) < 0 && errno == EINTR) {}
    }).detach();
  }
  void write(const std::string &b) override {
    if (fd_ < 0) return;
    in_ += b;
    flush();
  }
  void size(int cols, int rows) override {
    winsize z{};
    z.ws_col = (unsigned short)cols, z.ws_row = (unsigned short)rows;
    if (fd_ >= 0) ::ioctl(fd_, TIOCSWINSZ, &z);
  }
  void pause(bool on) override {
    if (std::exchange(paused_, on) != on) want();
  }

private:
  void want() {
    if (fd_ >= 0) loop_.want(fd_, !paused_, !in_.empty());
  }
  void flush() {
    while (fd_ >= 0 && !in_.empty()) {
      const ssize_t n = ::write(fd_, in_.data(), in_.size());
      if (n < 0 && errno == EINTR) continue;
      if (n <= 0) break;
      in_.erase(0, size_t(n));
    }
    want();
  }
  void read() {
    char b[16384];
    const ssize_t n = ::read(fd_, b, sizeof b);
    if (n < 0 && (errno == EAGAIN || errno == EINTR)) return;
    if (n > 0) {
      const std::string s(b, size_t(n));
      if (const auto out = h_.out) out(s); // it may delete us
      return;
    }
    loop_.unwatch(fd_), ::close(fd_), fd_ = -1; // EIO: its last program went
    loop_.post([this, w = std::weak_ptr<bool>(alive_)] { if (!w.expired() && h_.end) std::function<void()>(h_.end)(); });
  }
  Loop &loop_;
  const Hooks h_;
  int fd_;
  const pid_t pid_;
  std::string in_;
  bool paused_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace

std::unique_ptr<Pty> Pty::open(Loop &loop, int cols, int rows, Hooks h, std::string &why) {
  const int fd = ::posix_openpt(O_RDWR | O_NOCTTY);
  if (fd < 0 || ::grantpt(fd) != 0 || ::unlockpt(fd) != 0) {
    why = std::strerror(errno);
    if (fd >= 0) ::close(fd);
    return nullptr;
  }
  ::fcntl(fd, F_SETFD, FD_CLOEXEC), ::fcntl(fd, F_SETFL, O_NONBLOCK);
  const char *const at = ::ptsname(fd);
  const int in = at ? ::open(at, O_RDWR | O_NOCTTY | O_CLOEXEC) : -1;
  winsize z{};
  z.ws_col = (unsigned short)cols, z.ws_row = (unsigned short)rows;
  if (in < 0 || ::ioctl(in, TIOCSWINSZ, &z) != 0) { // here, not in the child: a size that comes right after would be lost
    why = std::strerror(errno);
    if (in >= 0) ::close(in);
    return ::close(fd), nullptr;
  }
  // All it needs is ready before the fork: after it only what a signal handler may call is allowed.
  const passwd *const p = ::getpwuid(::getuid());
  const auto env = [](const char *n) { const char *v = std::getenv(n); return std::string(v ? v : ""); };
  const std::string home = !env("HOME").empty() ? env("HOME") : p && p->pw_dir ? p->pw_dir : "/";
  std::string shell = p && p->pw_shell && *p->pw_shell ? p->pw_shell : env("SHELL");
  if (shell.empty() || ::access(shell.c_str(), X_OK) != 0) shell = "/bin/sh";
  std::string name = "-" + shell.substr(shell.rfind('/') + 1); // a login shell, as SSH's
  std::vector<std::string> vars{"TERM=xterm-256color", "COLORTERM=truecolor", "TERM_PROGRAM=TwinDesk", "SHELL=" + shell, "HOME=" + home};
#ifdef __APPLE__
  if (env("LANG").empty()) vars.push_back("LANG=en_US.UTF-8"); // an app's own environment has none
#endif
  for (char **e = environ; *e; e++) {
    const std::string v = *e, n = v.substr(0, v.find('='));
    if (n != "TERM" && n != "COLORTERM" && n != "TERM_PROGRAM" && n != "SHELL" && n != "HOME" && n != "COLUMNS" && n != "LINES" && n.rfind("TWINDESK_", 0) != 0) vars.push_back(v);
  }
  std::vector<char *> envp;
  for (auto &v : vars) envp.push_back(v.data());
  envp.push_back(nullptr);
  char *argv[] = {name.data(), nullptr};
  const long most = ::sysconf(_SC_OPEN_MAX);
  const int fds = most > 0 && most < 65536 ? int(most) : 65536;
  sigset_t none, was;
  sigfillset(&none), ::pthread_sigmask(SIG_SETMASK, &none, &was); // none of our handlers runs in the child
  const pid_t pid = ::fork();
  if (pid == 0) {
    for (int s = 1; s < 32; s++) ::signal(s, SIG_DFL);
    sigemptyset(&none), ::sigprocmask(SIG_SETMASK, &none, nullptr);
    ::setsid();
    ::ioctl(in, TIOCSCTTY, 0);
    ::dup2(in, 0), ::dup2(in, 1), ::dup2(in, 2);
    for (int k = 3; k < fds; k++) ::close(k);
    if (::chdir(home.c_str()) != 0 && ::chdir("/") != 0) ::_exit(126);
    ::execve(shell.c_str(), argv, envp.data());
    ::_exit(127);
  }
  const int bad = errno;
  ::pthread_sigmask(SIG_SETMASK, &was, nullptr);
  ::close(in);
  if (pid < 0) return why = std::strerror(bad), ::close(fd), nullptr;
  return std::make_unique<Shell>(loop, std::move(h), fd, pid);
}

} // namespace td
#endif
