// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "child.h"
#ifdef __APPLE__
#include "appmacstop.h"
#endif
#include <cerrno>
#include <csignal>
#include <fcntl.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

namespace td {

namespace {
void close(int &fd) {
  if (fd >= 0) ::close(fd);
  fd = -1;
}
} // namespace

Child::Child(Loop &loop, const std::vector<std::string> &command, std::function<void(const Json &)> said, std::function<void()> gone, size_t line)
    : loop_(loop), line_(line), said_(std::move(said)), gone_(std::move(gone)) {
  int in[2] = {-1, -1}, out[2] = {-1, -1};
  // A socket for its stdin: writing to one that has ended is an error there, not a signal here.
  if (socketpair(AF_UNIX, SOCK_STREAM, 0, in) == 0 && pipe(out) == 0) {
    for (const int fd : {in[0], in[1], out[0], out[1]}) fcntl(fd, F_SETFD, FD_CLOEXEC);
    posix_spawn_file_actions_t to;
    posix_spawn_file_actions_init(&to);
    posix_spawn_file_actions_adddup2(&to, in[0], 0);
    posix_spawn_file_actions_adddup2(&to, out[1], 1);
    posix_spawnattr_t how;
    posix_spawnattr_init(&how);
#ifdef __APPLE__
    posix_spawn_file_actions_addinherit_np(&to, 2);
    posix_spawnattr_setflags(&how, POSIX_SPAWN_CLOEXEC_DEFAULT); // as in program.cpp
#endif
    std::vector<char *> argv;
    for (const auto &a : command) argv.push_back(const_cast<char *>(a.c_str()));
    argv.push_back(nullptr);
    if (posix_spawn(&pid_, argv[0], &to, &how, argv.data(), environ) != 0) pid_ = -1;
    posix_spawn_file_actions_destroy(&to), posix_spawnattr_destroy(&how);
  }
  close(in[0]), close(out[1]);
  if (pid_ < 0) {
    close(in[1]), close(out[0]);
    loop_.post([this, alive = alive_] { if (*alive) end(); });
    return;
  }
  in_ = in[1], out_ = out[0];
  fcntl(in_, F_SETFL, O_NONBLOCK), fcntl(out_, F_SETFL, O_NONBLOCK);
#ifdef SO_NOSIGPIPE
  const int yes = 1;
  setsockopt(in_, SOL_SOCKET, SO_NOSIGPIPE, &yes, sizeof yes);
#endif
  loop_.watch(out_, false, [this](bool, bool) { readable(); });
}

#ifdef __APPLE__
void Child::finishHelper() {
  if (pid_ <= 0) return;
  if (in_ >= 0 && !rest_.empty()) loop_.unwatch(in_);
  if (out_ >= 0) loop_.unwatch(out_);
  static mac::HelperExits exits;
  exits.finish(std::exchange(pid_, -1), std::exchange(in_, -1), std::exchange(out_, -1), std::move(rest_));
}
#endif

Child::~Child() {
  *alive_ = false;
  if (in_ >= 0 && !rest_.empty()) loop_.unwatch(in_);
  if (out_ >= 0) loop_.unwatch(out_);
  close(in_), close(out_);
  if (pid_ > 0) reap(loop_, pid_, 0);
}

// Its stdin has ended: two seconds to let go of the screen by itself. Never waited for: input runs on this thread.
void Child::reap(Loop &loop, pid_t pid, int tries) {
  const pid_t r = waitpid(pid, nullptr, WNOHANG);
  if (r == pid || (r < 0 && errno != EINTR)) return;
  if (tries == 100) kill(pid, SIGKILL);
  loop.after(20, [&loop, pid, tries] { reap(loop, pid, tries + 1); });
}

void Child::write(const std::string &bytes) {
  if (in_ < 0) return;
  const bool waiting = !rest_.empty();
  rest_ += bytes;
  if (waiting) return;
  loop_.watch(in_, true, [this](bool, bool) { writable(); });
  loop_.want(in_, false, true);
  writable();
}

void Child::writable() {
#ifdef MSG_NOSIGNAL
  const ssize_t n = send(in_, rest_.data(), rest_.size(), MSG_NOSIGNAL);
#else
  const ssize_t n = send(in_, rest_.data(), rest_.size(), 0);
#endif
  if (n < 0 && (errno == EAGAIN || errno == EINTR)) return;
  if (n > 0) rest_.erase(0, size_t(n));
  else rest_.clear(); // it's gone: its stdout says so
  if (rest_.empty()) loop_.unwatch(in_);
}

void Child::readable() {
  char b[16384];
  const ssize_t n = read(out_, b, sizeof b);
  if (n < 0 && (errno == EAGAIN || errno == EINTR)) return;
  if (n <= 0) return end();
  got_.append(b, size_t(n));
  took();
}
void Child::took() {
  const auto alive = alive_;
  for (size_t e; (e = got_.find('\n')) != std::string::npos;) {
    Json m;
    const bool ok = e < line_ && Json::parse(std::string_view(got_).substr(0, e), m) && m.kind() == Json::Object;
    got_.erase(0, e + 1);
    if (ok) said_(m);
    if (!*alive) return;
  }
  if (got_.size() > line_) end();
}

void Child::end() {
  if (out_ >= 0) loop_.unwatch(out_);
  close(out_);
  const auto gone = std::move(gone_);
  gone_ = nullptr;
  if (gone) gone();
}

} // namespace td
