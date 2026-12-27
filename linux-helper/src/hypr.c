// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Hyprland's pointer position (`cursorpos` on its request socket, what `hyprctl cursorpos` asks), for
// wl.c, which otherwise only follows the pointer from the devices' moves (#730). One short question on
// a local socket; no other compositor has it. No answer in time: left alone for a while.
#include "helper.h"
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

#define ANSWER_MS 15
#define REST_MS 10000

static int ask(const char *path, char *buf, size_t max) {
  struct sockaddr_un a = { .sun_family = AF_UNIX };
  if (strlen(path) >= sizeof a.sun_path) return 0;
  strcpy(a.sun_path, path);
  int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0);
  if (fd < 0) return 0;
  size_t n = 0;
  if (connect(fd, (struct sockaddr *)&a, sizeof a) == 0 && send(fd, "cursorpos", 9, MSG_NOSIGNAL) == 9) {
    struct pollfd p = { .fd = fd, .events = POLLIN };
    while (n < max - 1 && poll(&p, 1, ANSWER_MS) > 0) {
      ssize_t r = read(fd, buf + n, max - 1 - n);
      if (r <= 0) break;
      n += (size_t)r;
    }
  }
  close(fd);
  buf[n] = 0;
  return n > 0;
}

int hypr_cursor(double *x, double *y) {
  static char path[2][256];
  static int state; // 0 not looked yet, 1 there, -1 not Hyprland
  static double restUntil;
  if (!state) {
    const char *sig = getenv("HYPRLAND_INSTANCE_SIGNATURE"), *run = getenv("XDG_RUNTIME_DIR");
    state = sig && *sig ? 1 : -1;
    if (state > 0) {
      if (run && *run) snprintf(path[0], sizeof path[0], "%s/hypr/%s/.socket.sock", run, sig);
      snprintf(path[1], sizeof path[1], "/tmp/hypr/%s/.socket.sock", sig); // before 0.40
    }
  }
  if (state < 0 || now_ms() < restUntil) return 0;
  char buf[64];
  for (int i = 0; i < 2; i++)
    if (path[i][0] && ask(path[i], buf, sizeof buf) && sscanf(buf, "%lf , %lf", x, y) == 2) return 1;
  restUntil = now_ms() + REST_MS;
  return 0;
}
