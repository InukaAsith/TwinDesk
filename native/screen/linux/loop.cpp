// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdloop on Linux (measure.h), with a moving page of text on X11. TD_PIPEWIRE_NODE: take that node instead.
#include "../measure.h"
#include <X11/Xlib.h>
#include <thread>

int main(int argc, char **argv) {
  const td::Args a(argc, argv);
  td::ShareOptions o;
  if (const char *n = getenv("TD_PIPEWIRE_NODE")) o.pipewireNode = uint32_t(atoi(n));
  Display *d = XOpenDisplay(nullptr);
  Window w = 0;
  GC gc = nullptr;
  int sw = 0, sh = 0;
  if (d) {
    sw = DisplayWidth(d, 0), sh = DisplayHeight(d, 0);
    XSetWindowAttributes at{};
    at.override_redirect = True;
    at.background_pixel = 0xf4f1ea;
    w = XCreateWindow(d, DefaultRootWindow(d), 0, 0, unsigned(sw), unsigned(sh), 0, CopyFromParent, InputOutput, nullptr, CWOverrideRedirect | CWBackPixel, &at);
    XMapWindow(d, w);
    gc = XCreateGC(d, w, 0, nullptr);
  }
  auto turn = std::chrono::steady_clock::now();
  const int r = td::measure(a, o, [&](int n) {
    if (d) {
      Pixmap p = XCreatePixmap(d, w, unsigned(sw), unsigned(sh), unsigned(DefaultDepth(d, 0)));
      XSetForeground(d, gc, 0xf4f1ea);
      XFillRectangle(d, p, gc, 0, 0, unsigned(sw), unsigned(sh));
      for (int y = 0; y * 15 < sh; y++) {
        char s[200];
        const int k = y + n;
        const int len = snprintf(s, sizeof s, "%06d  const auto row%d = stream.next(%d) * %d; // TdStream, line %d of the moving page, %d", k, k % 97, k * 31 % 1009, k * 7 % 613, k, k * 17 % 4099);
        XSetForeground(d, gc, unsigned(k * 2654435761u >> 9 & 0x7f7f7f));
        XDrawString(d, p, gc, 12 + k % 5 * 18, y * 15 + 12, s, len);
      }
      XCopyArea(d, p, w, gc, 0, 0, unsigned(sw), unsigned(sh), 0, 0);
      XFreePixmap(d, p);
      XFlush(d);
    }
    std::this_thread::sleep_until(turn += std::chrono::microseconds(1000000 / a.fps));
  });
  if (d) XCloseDisplay(d);
  return r;
}
