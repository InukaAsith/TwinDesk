// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How long the pointer takes, for any program that shares a mouse between two X displays: a made-up mouse moves on the first,
// and this looks when the pointer moves on the second. It knows nothing of the program, so TwinDesk and others are measured
// alike (kvmlatency.sh).  kvmlatency :A :B what   (B is to the right of A, both 1920x1080)
#include <X11/Xlib.h>
#include <X11/extensions/XInput2.h>
#include <X11/extensions/XTest.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define MOST 4000
static double ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }
static void until(double t) { struct timespec s = { (time_t)(t / 1e3), (long)((t - (double)(time_t)(t / 1e3) * 1e3) * 1e6) }; clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &s, NULL); }

// The other display's pointer: every place it has been, and when.
static struct { double t; int x; } seen[1 << 18];
static int n; // written by one thread, read by the other
static double pressed; // the last button (a wheel's click is one) or key that went down there
static void *look(void *name) {
  Display *d = XOpenDisplay(name);
  int op, ev, er, major = 2, minor = 2;
  if (!d || !XQueryExtension(d, "XInputExtension", &op, &ev, &er)) exit(2);
  XIQueryVersion(d, &major, &minor);
  unsigned char bits[XIMaskLen(XI_LASTEVENT)] = { 0 };
  XIEventMask m = { XIAllMasterDevices, sizeof bits, bits };
  XISetMask(bits, XI_Motion);
  XISetMask(bits, XI_RawButtonPress), XISetMask(bits, XI_RawKeyPress);
  XISelectEvents(d, DefaultRootWindow(d), &m, 1);
  for (;;) {
    XEvent e;
    XNextEvent(d, &e);
    const double t = ms();
    if (e.xcookie.type != GenericEvent || !XGetEventData(d, &e.xcookie)) continue;
    const int k = __atomic_load_n(&n, __ATOMIC_RELAXED);
    if (e.xcookie.evtype == XI_Motion && k < 1 << 18) {
      seen[k].t = t, seen[k].x = (int)((XIDeviceEvent *)e.xcookie.data)->root_x;
      __atomic_store_n(&n, k + 1, __ATOMIC_RELEASE);
    }
    if (e.xcookie.evtype == XI_RawButtonPress || e.xcookie.evtype == XI_RawKeyPress) __atomic_store(&pressed, &t, __ATOMIC_RELEASE);
    XFreeEventData(d, &e.xcookie);
  }
  return NULL;
}
static int count(void) { return __atomic_load_n(&n, __ATOMIC_ACQUIRE); }

static Display *a, *b;
static int at(Display *d) { Window r, c; int x = 0, y, wx, wy; unsigned m; XQueryPointer(d, DefaultRootWindow(d), &r, &c, &x, &y, &wx, &wy, &m); return x; }
static void rel(int dx) { XTestFakeRelativeMotionEvent(a, dx, 0, 0); XFlush(a); }
static int cmp(const void *x, const void *y) { const double d = *(const double *)x - *(const double *)y; return d < 0 ? -1 : d > 0; }
static void say(const char *who, const char *what, double *v, int k, int lost) {
  if (!k) { printf("%-22s %-26s nothing came\n", who, what); return; }
  qsort(v, (size_t)k, sizeof *v, cmp);
  printf("%-22s %-26s half %7.2f  95%% %7.2f  99%% %7.2f  most %7.2f ms  (%d%s)\n", who, what, v[k / 2], v[k * 95 / 100], v[k * 99 / 100], v[k - 1], k, lost ? ", SOME LOST" : "");
  fflush(stdout);
}

// Pushes on over the edge, like a hand that doesn't stop: from the move that reaches it to the pointer moving over there.
static double over(void) {
  XTestFakeMotionEvent(a, -1, 1900, 500, 0), XSync(a, False), until(ms() + 700); // longer than any guard after coming back
  const int from = count();
  double t = ms(), edge = 0;
  for (int k = 0; k < 2000; k++) { // a quick hand: 4 px a millisecond
    until(t += 1);
    if (count() > from) return seen[from].t - edge;
    if (!edge && 1900 + 4 * (k + 1) >= 1919) edge = ms();
    rel(4);
  }
  return -1;
}
static void back(void) {
  double t = ms();
  for (int k = 0; k < 400 && at(a) != 1700; k++) until(t += 4), rel(-20);
  until(ms() + 300);
  XTestFakeMotionEvent(a, -1, 1000, 500, 0), XSync(a, False), until(ms() + 300);
}

// Moves of a pixel to the right, `every` ms: each from the moment it's made until the pointer has got as far.
static void moves(const char *who, const char *what, int count_, double every) {
  static double made[MOST], took[MOST];
  const int start = at(b);
  for (int w = start > 400 ? 400 - start : 0; w; w = 0) rel(w), until(ms() + 300);
  const int x0 = at(b), from = count();
  double t = ms();
  for (int k = 0; k < count_; k++) until(t += every), made[k] = ms(), rel(1);
  until(ms() + 400);
  const int to = count();
  int k = 0;
  for (int i = from; i < to; i++) while (k < count_ && seen[i].x - x0 > k) took[k] = seen[i].t - made[k], k++;
  say(who, what, took, k, k < count_);
}

// A button (4, 5: the wheel) or a key, again and again: each until it's pressed over there.
static void presses(const char *who, const char *what, int button, int key, int count_) {
  static double took[MOST];
  int k = 0, lost = 0;
  double t = ms();
  for (int i = 0; i < count_; i++) {
    until(t += 15);
    const double from = ms();
    button ? XTestFakeButtonEvent(a, (unsigned)button, True, 0) : XTestFakeKeyEvent(a, (unsigned)key, True, 0), XFlush(a);
    until(t += 15);
    button ? XTestFakeButtonEvent(a, (unsigned)button, False, 0) : XTestFakeKeyEvent(a, (unsigned)key, False, 0), XFlush(a);
    double at;
    __atomic_load(&pressed, &at, __ATOMIC_ACQUIRE);
    if (at > from) took[k++] = at - from; else lost++;
  }
  say(who, what, took, k, lost);
}

int main(int argc, char **argv) {
  if (argc < 4) return 2;
  XInitThreads();
  a = XOpenDisplay(argv[1]), b = XOpenDisplay(argv[2]);
  if (!a || !b) return 2;
  pthread_t th;
  pthread_create(&th, NULL, look, argv[2]);
  until(ms() + 300);
  const int floor_ = !strcmp(argv[1], argv[2]); // one display: what X and this take by themselves
  double c[20];
  int k = 0, lost = 0;
  const int crossings = floor_ ? 0 : getenv("CROSSINGS") ? atoi(getenv("CROSSINGS")) : 10;
  for (int i = 0; i < crossings && i < 20; i++) {
    const double t = over();
    if (t >= 0) c[k++] = t; else lost++;
    if (i < crossings - 1) until(ms() + 200), back();
  }
  if (crossings) say(argv[3], "crossing", c, k, lost);
  if (crossings && lost == crossings) return 1;
  until(ms() + 700);
  rel(300), until(ms() + 300);
  moves(argv[3], "1000 moves a second", 1400, 1);
  moves(argv[3], "125 moves a second", 300, 8);
  moves(argv[3], "one move, then a rest", 20, 120);
  presses(argv[3], "click", 1, 0, 60);
  presses(argv[3], "key", 0, 38, 60);
  presses(argv[3], "scroll", 4, 0, 60);
  return 0;
}
