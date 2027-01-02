// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For plugins (shared/plugin-trackpad.js): one finger sliding along an edge of the touchpad. `padEdges {edges, size}` watches
// those edges ("left,top"); none of them, and nothing is open and no thread runs. Both backends: the touchpads are read from /dev/input by a
// thread of its own, woken by them and by the folder (one plugged in), never by a clock.
//
// A finger counts when it came down in the edge's strip, alone, and then goes along the edge: the pad is ours from there
// (EVIOCGRAB) until it lifts, so the pointer stays and nothing scrolls. Any other touch is left alone to its end.
// While this computer drives another one its touchpad is grabbed (wl.c) or not ours to read (X11: capture_active).
// Event: padEdge {at: start | move | end, edge, by, pos}. by: how far it went along the edge, of the pad's side, up and right
// being more; pos: where it is along it, from the bottom or the left.
#define _GNU_SOURCE
#include "helper.h"
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <poll.h>
#include <pthread.h>
#include <stdio.h>
#include <string.h>
#include <sys/inotify.h>
#include <sys/ioctl.h>
#include <unistd.h>
#include <linux/input.h>

#define PADS 4
#define SLOTS 10
#define GO 0.03      // along the edge before it counts
#define LEAVE 0.04   // off the strip before that: an ordinary move
#define EVERY_MS 12.0

enum { LEFT = 1, RIGHT = 2, TOP = 4, BOTTOM = 8 };
enum { NONE, LANDED, ON, NOT };

typedef struct {
  int fd, slot, mt, down[SLOTS], single, button;
  double x[SLOTS], y[SLOTS], minX, minY, w, h;
  char path[300];
  int phase, who, zone, edge;
  double x0, y0, by, pos, said;
} Pad;

static pthread_t thread;
static int running, wake[2] = { -1, -1 };
static pthread_mutex_t mu = PTHREAD_MUTEX_INITIALIZER;
static int wanted; // the edges, under mu
static double size;
static volatile int stop, taken;
static Pad pads[PADS];
static int n;

int padedge_taken(void) { return taken; }

static int bit(const unsigned long *b, int i) { return (b[i / (8 * sizeof(long))] >> (i % (8 * sizeof(long)))) & 1; }

static int pad_of(int fd, Pad *p) {
  unsigned long key[KEY_CNT / (8 * sizeof(long)) + 1] = { 0 }, abs[ABS_CNT / (8 * sizeof(long)) + 1] = { 0 };
  struct input_absinfo x, y, s;
  if (ioctl(fd, EVIOCGBIT(EV_KEY, sizeof key), key) < 0 || ioctl(fd, EVIOCGBIT(EV_ABS, sizeof abs), abs) < 0) return 0;
  if (!bit(key, BTN_TOOL_FINGER) || bit(key, BTN_TOOL_PEN) || !bit(abs, ABS_X)) return 0;
  const int mt = bit(abs, ABS_MT_SLOT) && bit(abs, ABS_MT_POSITION_X);
  if (ioctl(fd, EVIOCGABS(mt ? ABS_MT_POSITION_X : ABS_X), &x) < 0 || ioctl(fd, EVIOCGABS(mt ? ABS_MT_POSITION_Y : ABS_Y), &y) < 0) return 0;
  if (x.maximum <= x.minimum || y.maximum <= y.minimum) return 0;
  memset(p, 0, sizeof *p);
  p->fd = fd; p->mt = mt;
  p->minX = x.minimum; p->w = x.maximum - x.minimum; p->minY = y.minimum; p->h = y.maximum - y.minimum;
  if (mt && !ioctl(fd, EVIOCGABS(ABS_MT_SLOT), &s)) p->slot = s.value;
  p->phase = NOT; // a finger may be on it already
  return 1;
}

// Opens the touchpads that aren't yet; how many there are, and whether some node there can't be read.
static int look(int *denied) {
  DIR *d = opendir("/dev/input");
  struct dirent *e;
  if (!d) return n;
  while ((e = readdir(d)) && n < PADS) {
    char path[300];
    int known = 0;
    if (strncmp(e->d_name, "event", 5)) continue;
    snprintf(path, sizeof path, "/dev/input/%s", e->d_name);
    for (int i = 0; i < n; i++) known |= !strcmp(pads[i].path, path);
    if (known) continue;
    const int fd = open(path, O_RDONLY | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0) { if (errno == EACCES && denied) *denied = 1; continue; }
    if (pad_of(fd, &pads[n])) snprintf(pads[n++].path, sizeof path, "%s", path);
    else close(fd);
  }
  closedir(d);
  return n;
}

static void say(Pad *p, const char *at) {
  static const char *const names[] = { [LEFT] = "left", [RIGHT] = "right", [TOP] = "top", [BOTTOM] = "bottom" };
  char line[160];
  snprintf(line, sizeof line, "{\"event\":\"padEdge\",\"at\":\"%s\",\"edge\":\"%s\",\"by\":%.4f,\"pos\":%.4f}", at, names[p->edge], p->by, p->pos);
  for (char *c = line; *c; c++) if (*c == ',' && c[1] >= '0' && c[1] <= '9') *c = '.'; // whatever the locale
  p->said = now_ms();
  emit(line);
}

static void done(Pad *p, int next) {
  if (p->phase == ON) { say(p, "end"); ioctl(p->fd, EVIOCGRAB, 0); taken++; }
  p->phase = next;
}

static void frame(Pad *p) {
  int count = 0, at = -1;
  for (int i = 0; i < SLOTS; i++) if (p->down[i]) { count++; if (at < 0) at = i; }
  if (!count) { done(p, NONE); return; }
  if (p->phase == NOT) return;
  const double x = (p->x[at] - p->minX) / p->w, y = (p->y[at] - p->minY) / p->h;
  if (count > 1 || p->button || (p->phase != NONE && at != p->who)) { done(p, NOT); return; }
  if (p->phase == NONE) {
    pthread_mutex_lock(&mu);
    const int edges = wanted;
    const double s = size, t = s * 1.5; // a pad is wider than high: about as much of it above and below
    pthread_mutex_unlock(&mu);
    p->zone = edges & ((x < s ? LEFT : 0) | (x > 1 - s ? RIGHT : 0) | (y < t ? TOP : 0) | (y > 1 - t ? BOTTOM : 0));
    p->phase = p->zone && !capture_active() ? LANDED : NOT;
    p->who = at; p->x0 = x; p->y0 = y;
    return;
  }
  const double dx = x - p->x0, dy = y - p->y0;
  if (p->phase == LANDED) {
    const int up = p->zone & (LEFT | RIGHT), along = p->zone & (TOP | BOTTOM); // in a corner: whichever way it goes
    if (up && fabs(dy) >= GO && fabs(dy) > fabs(dx)) p->edge = up;
    else if (along && fabs(dx) >= GO && fabs(dx) > fabs(dy)) p->edge = along;
    else { if (fabs(dx) > LEAVE || fabs(dy) > LEAVE) p->phase = NOT; return; }
    if (ioctl(p->fd, EVIOCGRAB, 1) < 0) { p->phase = NOT; return; } // another program has it
    p->x0 = x; p->y0 = y; p->by = 0;
    p->pos = p->edge & (LEFT | RIGHT) ? 1 - y : x;
    p->phase = ON;
    say(p, "start");
    return;
  }
  const double by = p->edge & (LEFT | RIGHT) ? -dy : dx;
  if (fabs(by - p->by) < 0.0005) return;
  p->by = by;
  p->pos = p->edge & (LEFT | RIGHT) ? 1 - y : x;
  if (now_ms() - p->said >= EVERY_MS) say(p, "move");
}

static void take(Pad *p, const struct input_event *e) {
  if (e->type == EV_SYN) {
    if (e->code == SYN_REPORT) frame(p);
    else if (e->code == SYN_DROPPED) { memset(p->down, 0, sizeof p->down); done(p, NOT); }
  } else if (e->type == EV_KEY) {
    if (e->code == BTN_LEFT) p->button = e->value != 0;
    else if (e->code == BTN_TOUCH && !p->mt) p->down[0] = e->value != 0;
  } else if (e->type == EV_ABS && p->mt) {
    if (e->code == ABS_MT_SLOT) p->slot = e->value;
    if (p->slot < 0 || p->slot >= SLOTS) return;
    if (e->code == ABS_MT_TRACKING_ID) {
      if (e->value >= 0 && p->down[p->slot] && p->phase != ON) p->phase = NONE; // its last one ended while another program had the pad
      p->down[p->slot] = e->value >= 0;
    }
    else if (e->code == ABS_MT_POSITION_X) p->x[p->slot] = e->value;
    else if (e->code == ABS_MT_POSITION_Y) p->y[p->slot] = e->value;
  } else if (e->type == EV_ABS) {
    if (e->code == ABS_X) p->x[0] = e->value;
    else if (e->code == ABS_Y) p->y[0] = e->value;
  }
}

static void *run(void *arg) {
  (void)arg;
  const int in = inotify_init1(IN_NONBLOCK | IN_CLOEXEC);
  if (in >= 0) inotify_add_watch(in, "/dev/input", IN_CREATE | IN_ATTRIB); // its rights may come after it
  while (!stop) {
    struct pollfd p[PADS + 2] = { { wake[0], POLLIN, 0 }, { in, POLLIN, 0 } };
    for (int i = 0; i < n; i++) p[i + 2] = (struct pollfd){ pads[i].fd, POLLIN, 0 };
    const int had = n;
    if (poll(p, (nfds_t)had + 2, -1) < 0 && errno != EINTR) break;
    if (p[0].revents) { char c[16]; if (read(wake[0], c, sizeof c) < 0) break; continue; }
    for (int i = had - 1; i >= 0; i--) {
      if (!p[i + 2].revents) continue;
      struct input_event e[64];
      ssize_t got;
      while ((got = read(pads[i].fd, e, sizeof e)) > 0) for (size_t k = 0; k < (size_t)got / sizeof *e; k++) take(&pads[i], &e[k]);
      if (got < 0 && errno == EAGAIN) continue;
      done(&pads[i], NONE); // unplugged
      close(pads[i].fd);
      pads[i] = pads[--n];
    }
    if (p[1].revents) { char c[4096]; while (read(in, c, sizeof c) > 0) {} look(NULL); }
  }
  for (int i = 0; i < n; i++) { done(&pads[i], NONE); close(pads[i].fd); }
  n = 0;
  if (in >= 0) close(in);
  return NULL;
}

static void end(void) {
  if (!running) return;
  stop = 1;
  if (write(wake[1], "x", 1) < 0) return;
  pthread_join(thread, NULL);
  close(wake[0]); close(wake[1]);
  running = 0;
}

// Without edges it stops, and only says what's there: {pads, denied}.
void padedge_set(const JObj *c, char *extra, size_t room) {
  int edges = 0, denied = 0, there;
  const char *l = jstr(c, "edges", "");
  if (strstr(l, "left")) edges |= LEFT;
  if (strstr(l, "right")) edges |= RIGHT;
  if (strstr(l, "top")) edges |= TOP;
  if (strstr(l, "bottom")) edges |= BOTTOM;
  double s = jnum(c, "size", 0.06);
  s = s < 0.02 ? 0.02 : s > 0.2 ? 0.2 : s;
  if (running && edges == wanted && s == size) { snprintf(extra, room, "\"pads\":%d,\"denied\":false", n); return; }
  end(); // the pads are looked at with no thread on them
  pthread_mutex_lock(&mu);
  wanted = edges;
  size = s;
  pthread_mutex_unlock(&mu);
  there = look(&denied);
  if (edges && !pipe2(wake, O_CLOEXEC | O_NONBLOCK)) {
    stop = 0;
    running = !pthread_create(&thread, NULL, run, NULL);
    if (!running) { close(wake[0]); close(wake[1]); }
  }
  if (!running) { for (int i = 0; i < n; i++) close(pads[i].fd); n = 0; }
  snprintf(extra, room, "\"pads\":%d,\"denied\":%s", there, denied && !there ? "true" : "false");
}
