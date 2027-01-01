// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Preloaded (Linux): every sixth send of some size finds no room, as a busy Mac says now and then. Nothing may be lost by it.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <sys/socket.h>
ssize_t send(int fd, const void *b, size_t n, int flags) {
  static ssize_t (*real)(int, const void *, size_t, int);
  static int k;
  if (!real) real = (ssize_t(*)(int, const void *, size_t, int))dlsym(RTLD_NEXT, "send");
  if (n > 1000 && ++k % 6 == 0) return errno = ENOBUFS, -1;
  return real(fd, b, n, flags);
}
