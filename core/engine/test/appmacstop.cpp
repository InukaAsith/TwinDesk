// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/helper.js stop, with no event loop running any more.
#include "../appmacstop.h"
#include <cassert>
#include <cstdio>
#include <fcntl.h>

namespace {
void sendAll(int fd, const char *p, size_t left) {
  while (left) {
    const ssize_t n = write(fd, p, left);
    if (n <= 0) _exit(3);
    p += n;
    left -= size_t(n);
  }
}
void term(int) { _exit(0); }

void check(bool stuck) {
  int in[2], out[2], release[2], ack[2];
  assert(pipe(in) == 0 && pipe(out) == 0 && pipe(release) == 0 && pipe(ack) == 0);
  const std::string pending(512 * 1024, 'a');
  const pid_t pid = fork();
  assert(pid >= 0);
  if (!pid) {
    close(in[1]), close(out[0]), close(release[1]), close(ack[0]);
    signal(SIGTERM, stuck ? SIG_IGN : term);
    char buf[4096];
    if (read(release[0], buf, 1) != 1) _exit(2);
    if (stuck) for (;;) pause();
    // Reply before reading the rest, and again after reading EOF.
    sendAll(out[1], pending.data(), pending.size());
    size_t got = 0;
    for (;;) {
      const ssize_t n = read(in[0], buf, sizeof buf);
      if (n < 0) _exit(4);
      if (!n) break;
      if (pending.compare(got, size_t(n), buf, size_t(n))) _exit(5);
      got += size_t(n);
    }
    if (got != pending.size()) _exit(6);
    sendAll(out[1], pending.data(), pending.size());
    sendAll(ack[1], "Y", 1);
    _exit(0);
  }
  close(in[0]), close(out[1]), close(release[0]), close(ack[1]);
  assert(fcntl(in[1], F_SETFL, O_NONBLOCK) == 0 && fcntl(out[0], F_SETFL, O_NONBLOCK) == 0);
  const auto start = std::chrono::steady_clock::now();
  {
    td::mac::HelperExits jobs;
    jobs.finish(pid, in[1], out[0], pending);
    // Only now can the child finish. A synchronous stop would deadlock.
    assert(write(release[1], "!", 1) == 1);
    close(release[1]);
  }
  const auto elapsed = std::chrono::steady_clock::now() - start;
  char c;
  if (stuck) {
    assert(elapsed >= std::chrono::seconds(2));
    assert(read(ack[0], &c, 1) == 0);
  } else assert(read(ack[0], &c, 1) == 1 && c == 'Y');
  close(ack[0]);
  assert(waitpid(pid, nullptr, WNOHANG) == -1 && errno == ECHILD);
}
} // namespace

int main() {
  signal(SIGPIPE, SIG_IGN);
  alarm(10);
  check(false);
  check(true);
  puts("Mac helper: pending writes flushed, final replies drained, both children reaped");
}
