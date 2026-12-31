// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// both.js's eyes and hands on an X11 screen.   pixels paint <seconds>: four colours over all of it, a corner that moves
// pixels look: the window with that name (pixels look <name>): its size and the colour in each quarter, or "none"
// pixels close <name>: as a window manager does
// pixels window <name> <w> <h> <l> <r> <t> <b>: a window of its own with the four colours, black this far in from its edges, until killed
// pixels resize <name> <w> <h> | cover: something black over the whole screen, until killed | pixels id <name>
#include <X11/Xatom.h>
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <unistd.h>

static std::string title(Display *d, Window w) {
  for (const Atom a : {XInternAtom(d, "_NET_WM_NAME", False), Atom(XA_WM_NAME)}) {
    Atom type;
    int bits;
    unsigned long n = 0, left;
    unsigned char *v = nullptr;
    if (XGetWindowProperty(d, w, a, 0, 256, False, AnyPropertyType, &type, &bits, &n, &left, &v) != Success || !v) continue;
    const std::string s(reinterpret_cast<char *>(v), bits == 8 ? n : 0);
    XFree(v);
    if (!s.empty()) return s;
  }
  return "";
}

static Window find(Display *d, Window at, const std::string &name) {
  XWindowAttributes a;
  if (const std::string n = title(d, at); !n.empty()) {
    const bool yes = n.compare(0, name.size(), name) == 0 && XGetWindowAttributes(d, at, &a) && a.map_state == IsViewable;
    if (yes) return at;
  }
  Window r, p, *all = nullptr, out = 0;
  unsigned count = 0;
  if (XQueryTree(d, at, &r, &p, &all, &count) && all) {
    for (unsigned k = 0; k < count && !out; k++) out = find(d, all[k], name);
    XFree(all);
  }
  return out;
}

int main(int n, char **v) {
  Display *d = XOpenDisplay(nullptr);
  if (!d || n < 2) return 2;
  XSetErrorHandler([](Display *, XErrorEvent *) { return 0; });
  const Window root = DefaultRootWindow(d);
  const std::string what = v[1];
  if (what == "paint") {
    const int w = DisplayWidth(d, 0), h = DisplayHeight(d, 0);
    XSetWindowAttributes a{};
    a.override_redirect = True;
    const Window x = XCreateWindow(d, root, 0, 0, unsigned(w), unsigned(h), 0, CopyFromParent, InputOutput, nullptr, CWOverrideRedirect, &a);
    XMapWindow(d, x);
    const GC g = XCreateGC(d, x, 0, nullptr);
    const unsigned long c[4] = {0xc02020, 0x20a040, 0x2040c0, 0xd0c020};
    for (int k = 0, end = atoi(v[2]) * 30; k < end; k++) {
      if (k % 30 == 0) for (int q = 0; q < 4; q++) XSetForeground(d, g, c[q]), XFillRectangle(d, x, g, q % 2 * w / 2, q / 2 * h / 2, unsigned(w / 2 + 1), unsigned(h / 2 + 1));
      XSetForeground(d, g, unsigned(k * 0x30507) & 0xffffff);
      XFillRectangle(d, x, g, 0, 0, 40, 40);
      XFlush(d);
      usleep(33000);
    }
    return 0;
  }
  if (what == "window" || what == "cover") {
    const bool cover = what == "cover";
    const int w = cover ? DisplayWidth(d, 0) : atoi(v[3]), h = cover ? DisplayHeight(d, 0) : atoi(v[4]);
    const Window x = XCreateSimpleWindow(d, root, 60, 40, unsigned(w), unsigned(h), 0, 0, 0);
    if (!cover) XStoreName(d, x, v[2]);
    XSelectInput(d, x, ExposureMask | StructureNotifyMask);
    XMapWindow(d, x);
    const GC g = XCreateGC(d, x, 0, nullptr);
    for (XEvent e; !XNextEvent(d, &e);) {
      if (cover || (e.type != Expose && e.type != ConfigureNotify)) continue;
      XWindowAttributes a;
      XGetWindowAttributes(d, x, &a);
      const int l = atoi(v[5]), t = atoi(v[7]), iw = a.width - l - atoi(v[6]), ih = a.height - t - atoi(v[8]);
      const unsigned long c[4] = {0xc02020, 0x20a040, 0x2040c0, 0xd0c020};
      XSetForeground(d, g, 0), XFillRectangle(d, x, g, 0, 0, unsigned(a.width), unsigned(a.height));
      for (int q = 0; q < 4; q++) XSetForeground(d, g, c[q]), XFillRectangle(d, x, g, l + q % 2 * iw / 2, t + q / 2 * ih / 2, unsigned(iw / 2), unsigned(ih / 2));
      XFlush(d);
    }
    return 0;
  }
  const Window x = n > 2 ? find(d, root, v[2]) : 0;
  if (!x) return puts("none"), 0;
  if (what == "id") return printf("%lu\n", x), 0;
  if (what == "resize") return XResizeWindow(d, x, unsigned(atoi(v[3])), unsigned(atoi(v[4]))), XSync(d, False), 0;
  if (what == "close") {
    XEvent e{};
    e.xclient.type = ClientMessage, e.xclient.window = x, e.xclient.format = 32;
    e.xclient.message_type = XInternAtom(d, "WM_PROTOCOLS", False);
    e.xclient.data.l[0] = long(XInternAtom(d, "WM_DELETE_WINDOW", False));
    XSendEvent(d, x, False, NoEventMask, &e);
    XSync(d, False);
    return 0;
  }
  XWindowAttributes a;
  XGetWindowAttributes(d, x, &a);
  XImage *i = XGetImage(d, x, 0, 0, unsigned(a.width), unsigned(a.height), AllPlanes, ZPixmap);
  if (!i) return puts("none"), 0;
  printf("%d %d", a.width, a.height);
  if (n > 3) printf(" %06lx", XGetPixel(i, a.width * atoi(v[3]) / 100, a.height * atoi(v[4]) / 100) & 0xffffff);
  for (int q = 0; q < 4; q++) printf(" %06lx", XGetPixel(i, a.width * (1 + q % 2 * 2) / 4, a.height * (1 + q / 2 * 2) / 4) & 0xffffff);
  puts("");
  XDestroyImage(i);
  XCloseDisplay(d);
}
