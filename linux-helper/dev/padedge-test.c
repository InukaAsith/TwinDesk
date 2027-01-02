// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Dev check for src/padedge.c without a touchpad: its events go in by hand, what it says comes out.
//   gcc -std=gnu11 -Wall -o /tmp/padedge-test linux-helper/dev/padedge-test.c -lm -pthread && /tmp/padedge-test
#include <stdarg.h>
static int fake_ioctl(int fd, unsigned long what, ...);
#define ioctl fake_ioctl
#include "../src/padedge.c"
static int grabbed, captured, said, bad;
static char last[200];
static double clock_ms;
static int fake_ioctl(int fd, unsigned long what, ...) {
  va_list a;
  (void)fd;
  va_start(a, what);
  if (what == EVIOCGRAB) grabbed = va_arg(a, int);
  va_end(a);
  return 0;
}
void emit(const char *line) { said++; snprintf(last, sizeof last, "%s", line); }
double now_ms(void) { return clock_ms; }
int capture_active(void) { return captured; }
const char *jstr(const JObj *o, const char *k, const char *d) { (void)o; (void)k; return d; }
double jnum(const JObj *o, const char *k, double d) { (void)o; (void)k; return d; }

static Pad p;
static void ev(int type, int code, int v) { const struct input_event e = { .type = (unsigned short)type, .code = (unsigned short)code, .value = v }; take(&p, &e); }
static void at(int slot, double x, double y) { ev(EV_ABS, ABS_MT_SLOT, slot); ev(EV_ABS, ABS_MT_POSITION_X, (int)(x * 1000)); ev(EV_ABS, ABS_MT_POSITION_Y, (int)(y * 1000)); }
static void down(int slot, double x, double y) { ev(EV_ABS, ABS_MT_SLOT, slot); ev(EV_ABS, ABS_MT_TRACKING_ID, 5); at(slot, x, y); }
static void up(int slot) { ev(EV_ABS, ABS_MT_SLOT, slot); ev(EV_ABS, ABS_MT_TRACKING_ID, -1); ev(EV_SYN, SYN_REPORT, 0); }
static void go(double x0, double y0, double x1, double y1) {
  said = 0; last[0] = 0;
  down(0, x0, y0); ev(EV_SYN, SYN_REPORT, 0);
  for (int i = 1; i <= 20; i++) { clock_ms += 13; at(0, x0 + (x1 - x0) * i / 20, y0 + (y1 - y0) * i / 20); ev(EV_SYN, SYN_REPORT, 0); }
}
static void ok(const char *what, int yes) { if (!yes) bad++; printf("%s %s  %s\n", yes ? "PASS" : "FAIL", what, last); }

int main(void) {
  p = (Pad){ .fd = 1, .mt = 1, .w = 1000, .h = 1000 };
  wanted = LEFT | TOP; size = 0.06;
  go(0.02, 0.8, 0.03, 0.3); ok("up the left edge: ours while it lasts", grabbed && strstr(last, "move") && strstr(last, "\"edge\":\"left\",\"by\":0.4"));
  up(0); ok("… and back at its end", !grabbed && strstr(last, "end"));
  go(0.98, 0.8, 0.98, 0.3); up(0); ok("the right one isn't asked for", !said);
  go(0.3, 0.05, 0.6, 0.05); ok("along the top to the right is more", strstr(last, "\"edge\":\"top\",\"by\":0.2") != NULL); up(0);
  go(0.01, 0.02, 0.5, 0.02); ok("from the corner: the way it goes", strstr(last, "\"edge\":\"top\"") != NULL); up(0);
  go(0.02, 0.5, 0.4, 0.45); up(0); ok("into the pad: an ordinary move", !said);
  go(0.5, 0.5, 0.01, 0.5); at(0, 0.01, 0.1); ev(EV_SYN, SYN_REPORT, 0); up(0); ok("one that came from inside", !said);
  down(1, 0.5, 0.5); go(0.02, 0.8, 0.02, 0.3); up(0); up(1); ok("two fingers scroll", !said);
  go(0.02, 0.8, 0.02, 0.5); down(1, 0.5, 0.5); ev(EV_SYN, SYN_REPORT, 0); ok("a second finger ends it", !grabbed && strstr(last, "end")); up(0); up(1);
  ev(EV_KEY, BTN_LEFT, 1); go(0.02, 0.8, 0.02, 0.3); up(0); ev(EV_KEY, BTN_LEFT, 0); ok("dragging with the button down", !said);
  captured = 1; go(0.02, 0.8, 0.02, 0.3); up(0); captured = 0; ok("another computer is driven", !said);
  return bad != 0;
}
