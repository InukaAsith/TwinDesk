// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/pen.h on a real X server. Xvfb has no tablet: its XTEST pointer stands in for one (no pressure, no tilt).
#include "../linux/pen.h"
#include <X11/extensions/XTest.h>
#include <cstdio>
#include <unistd.h>

using namespace td;

// A tablet of a real X server's own (pentablet.sh): what a stroke over a window of ours says.
static int tablet() {
  Display *d = XOpenDisplay(nullptr);
  if (!d) return puts("FAIL no screen"), 1;
  XSetWindowAttributes a{};
  a.override_redirect = True;
  const Window w = XCreateWindow(d, DefaultRootWindow(d), 100, 100, 600, 400, 0, CopyFromParent, InputOutput, nullptr, CWOverrideRedirect, &a);
  XMapWindow(d, w), XSync(d, False);
  Pens pens([&](Window, Pens::What what, const std::vector<PenSample> &l, int which) {
    for (const PenSample &s : l) printf("%s %.1f %.1f p%.3f tilt %.0f %.0f b%d w%d\n", what == Pens::Move ? "move" : what == Pens::Down ? "down" : "up", s.x, s.y, s.p, s.tx, s.ty, s.buttons, which);
  });
  pens.windows({w}), puts("ready"), fflush(stdout);
  for (int k = 0; k < 800; k++) usleep(10000), pens.run(), fflush(stdout);
  return 0;
}

int main(int argc, char **) {
  if (argc > 1) return tablet();
  Display *d = XOpenDisplay(nullptr);
  if (!d) return puts("FAIL no screen"), 1;
  const auto window = [&](int x) {
    XSetWindowAttributes a{};
    a.override_redirect = True;
    const Window w = XCreateWindow(d, DefaultRootWindow(d), x, 50, 200, 200, 0, CopyFromParent, InputOutput, nullptr, CWOverrideRedirect, &a);
    return XSelectInput(d, w, ButtonPressMask | ButtonReleaseMask | PointerMotionMask), XMapWindow(d, w), w;
  };
  const Window one = window(0), two = window(300);
  XSync(d, False);
  std::string said;
  Pens none([&](Window, Pens::What, const std::vector<PenSample> &, int) { said += "!"; });
  Pens pens([&](Window w, Pens::What what, const std::vector<PenSample> &l, int which) {
    char b[200];
    snprintf(b, sizeof b, "%d%s%zu %d,%d b%d w%d;", w == one ? 1 : w == two ? 2 : 0, what == Pens::Move ? "m" : what == Pens::Down ? "d" : "u", l.size(), int(l.back().x), int(l.back().y), l.back().buttons, which);
    said += b;
  }, "Virtual core XTEST pointer");
  int bad = 0;
  const auto is = [&](const char *what, const std::string &want) {
    XSync(d, False), pens.run(true), none.run();
    if (said != want) bad++, printf("FAIL %s:\n  %s\n  want %s\n", what, said.c_str(), want.c_str());
    said.clear();
  };
  if (!pens.some() || none.some()) return puts("FAIL which devices are pens"), 1;
  pens.windows({one}), none.windows({one, two});
  const auto to = [&](int x, int y) { XTestFakeMotionEvent(d, 0, x, y, 0); };
  const auto press = [&](unsigned b, bool down) { XTestFakeButtonEvent(d, b, down, 0); };
  to(10, 60), to(20, 70), to(30, 80);
  is("three moves together, the first of them where the mouse was before", "1m2 30,30 b0 w-1;");
  press(1, true), to(40, 90), to(41, 91), press(1, false), to(42, 92);
  is("a stroke", "1d1 30,30 b1 w0;1m2 41,41 b1 w-1;1u1 41,41 b0 w0;1m1 42,42 b0 w-1;");
  press(3, true), press(3, false), press(2, true), press(2, false);
  is("the side buttons", "1d1 42,42 b2 w2;1u1 42,42 b0 w2;");
  to(310, 60);
  pens.windows({one, two});
  to(320, 70), press(1, true), to(600, 300), press(1, false); // a press holds on to it outside
  is("another window, and outside it: the first is still told to the one it left", "1m1 310,10 b0 w-1;2m1 20,20 b0 w-1;2d1 20,20 b1 w0;2m1 300,250 b1 w-1;2u1 300,250 b0 w0;");
  // What the window's own program hears stays as it was.
  int presses = 0, moves = 0;
  for (XEvent e; XPending(d);) XNextEvent(d, &e), presses += e.type == ButtonPress, moves += e.type == MotionNotify;
  if (presses != 4 || moves < 8) bad++, printf("FAIL the mouse the window hears: %d presses, %d moves\n", presses, moves);
  XDestroyWindow(d, two), XSync(d, False);
  to(9, 59), to(10, 60);
  is("a window that went", "1m1 10,10 b0 w-1;");
  puts(bad ? "pens on X11: FAIL" : "pens on X11: ok");
  return bad ? 1 : 0;
}
