// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "grab.h"
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <X11/extensions/XShm.h>
#include <X11/extensions/Xcomposite.h>
#include <X11/extensions/Xdamage.h>
#include <X11/extensions/Xfixes.h>
#include <algorithm>
#include <poll.h>
#include <sys/ipc.h>
#include <sys/shm.h>
#include <utility>

namespace td {
namespace {

// The pointer into a picture of what's at x, y on the screen.
void drawCursor(Display *d, XImage *image, int x0, int y0) {
  XFixesCursorImage *c = XFixesGetCursorImage(d);
  if (!c) return;
  const int left = c->x - c->xhot - x0, top = c->y - c->yhot - y0;
  for (int y = std::max(0, -top); y < c->height && top + y < image->height; y++) {
    auto *row = reinterpret_cast<uint32_t *>(image->data + (top + y) * image->bytes_per_line);
    for (int x = std::max(0, -left); x < c->width && left + x < image->width; x++) {
      const uint32_t s = uint32_t(c->pixels[y * c->width + x]), a = s >> 24; // premultiplied
      if (!a) continue;
      uint32_t &under = row[left + x], out = 0xff000000;
      for (int k = 0; k < 24; k += 8) out |= std::min(255u, (s >> k & 255) + (under >> k & 255) * (255 - a) / 255) << k;
      under = out;
    }
  }
  XFree(c);
}

// A picture both we and the X server see.
struct Shared {
  Display *d = nullptr;
  XImage *image = nullptr;
  XShmSegmentInfo shm{};
  bool attached = false;
  bool open(Display *on, Visual *v, int depth, int w, int h) {
    d = on;
    image = XShmCreateImage(d, v, unsigned(depth), ZPixmap, nullptr, &shm, unsigned(w), unsigned(h));
    if (!image || image->bits_per_pixel != 32) return false;
    shm.shmid = shmget(IPC_PRIVATE, size_t(image->bytes_per_line) * image->height, IPC_CREAT | 0600);
    if (shm.shmid < 0) return false;
    shm.shmaddr = image->data = static_cast<char *>(shmat(shm.shmid, nullptr, 0));
    shm.readOnly = False;
    attached = shm.shmaddr != reinterpret_cast<char *>(-1) && XShmAttach(d, &shm);
    XSync(d, False);
    shmctl(shm.shmid, IPC_RMID, nullptr); // gone with the last of us
    if (!attached) image->data = nullptr;
    return attached;
  }
  void close() {
    if (attached) XShmDetach(d, &shm), XSync(d, False);
    if (image) image->data = nullptr, XDestroyImage(image);
    if (attached) shmdt(shm.shmaddr);
    image = nullptr, attached = false;
  }
};

class X11Grab final : public Grab {
public:
  bool open(const ShareOptions &o, std::string &why) {
    d_ = XOpenDisplay(nullptr);
    if (!d_) return why = "no X11 display", false;
    root_ = DefaultRootWindow(d_);
    int e, err, major = 5, minor = 0;
    if (!XShmQueryExtension(d_) || !XDamageQueryExtension(d_, &damaged_, &e) || !XFixesQueryExtension(d_, &fixes_, &err)) return why = "X11 without SHM, Damage or Fixes", false;
    XFixesQueryVersion(d_, &major, &minor);
    damage_ = XDamageCreate(d_, root_, XDamageReportNonEmpty);
    cursor_ = o.cursor;
    XSelectInput(d_, root_, StructureNotifyMask);
    x_ = o.x, y_ = o.y;
    if (cursor_) XFixesSelectCursorInput(d_, root_, XFixesDisplayCursorNotifyMask);
    return resize(o.w, o.h) || (why = "no shared memory with X11", false);
  }
  ~X11Grab() override {
    shared_.close();
    if (d_) XCloseDisplay(d_);
  }

  bool changed(int ms) override {
    if (first_) return true;
    bool yes = false;
    for (int step = 0; step < 2 && !yes; step++) {
      while (XPending(d_)) {
        XEvent e;
        XNextEvent(d_, &e);
        if (e.type == ConfigureNotify && e.xconfigure.window == root_ && (e.xconfigure.width != rw_ || e.xconfigure.height != rh_)) return error_ = "the screen changed size", false;
        yes |= e.type == damaged_ + XDamageNotify || e.type == fixes_ + XFixesCursorNotify;
      }
      yes |= moved();
      // Asking for the pointer may have read a change off the socket: the poll below wouldn't see that one.
      if (!yes && !step && !XEventsQueued(d_, QueuedAlready)) {
        // The pointer moving is no damage: look for it a few times meanwhile.
        pollfd p = {ConnectionNumber(d_), POLLIN, 0};
        poll(&p, 1, std::min(ms, cursor_ ? 8 : ms));
      }
    }
    return yes;
  }

  bool take(Shot &s) override {
    first_ = false;
    // Before the picture: what changes from here on is a change again.
    XDamageSubtract(d_, damage_, None, None);
    s.at = clockUs();
    if (!XShmGetImage(d_, root_, image_, x_, y_, AllPlanes)) return error_ = "the screen changed size", false;
    if (cursor_) drawCursor(d_, image_, x_, y_);
    s.data = reinterpret_cast<uint8_t *>(image_->data);
    s.w = image_->width, s.h = image_->height, s.stride = image_->bytes_per_line;
    return true;
  }
  std::string error() const override { return error_; }

private:
  bool resize(int w, int h) {
    XWindowAttributes a;
    XGetWindowAttributes(d_, root_, &a);
    rw_ = a.width, rh_ = a.height;
    x_ = std::clamp(x_, 0, a.width - 2), y_ = std::clamp(y_, 0, a.height - 2);
    w = std::min(w ? w : a.width, a.width - x_), h = std::min(h ? h : a.height, a.height - y_);
    const bool ok = shared_.open(d_, a.visual, a.depth, w, h);
    image_ = shared_.image;
    return ok;
  }

  bool moved() {
    if (!cursor_) return false;
    Window r, c;
    int x, y, wx, wy;
    unsigned m;
    XQueryPointer(d_, root_, &r, &c, &x, &y, &wx, &wy, &m);
    const bool yes = x != px_ || y != py_;
    px_ = x, py_ = y;
    return yes;
  }

  Display *d_ = nullptr;
  Window root_ = 0;
  Damage damage_ = 0;
  int damaged_ = 0, fixes_ = 0, x_ = 0, y_ = 0, px_ = -1, py_ = -1, rw_ = 0, rh_ = 0;
  bool cursor_ = true, first_ = true;
  Shared shared_;
  XImage *image_ = nullptr;
  std::string error_;
};

// An app's window, also under others: the X server keeps its picture for us (XComposite).
int g_wrong = 0; // what the X server refused: a window may go at any time
int refused(Display *, XErrorEvent *) { return g_wrong++, 0; }

class WindowGrab final : public Grab {
public:
  bool open(const ShareOptions &o, std::string &why) {
    XSetErrorHandler(refused);
    d_ = XOpenDisplay(nullptr);
    if (!d_) return why = "no X11 display", false;
    window_ = Window(o.window), root_ = DefaultRootWindow(d_), cursor_ = o.cursor;
    int e, err, major = 5, minor = 0;
    if (!XShmQueryExtension(d_) || !XDamageQueryExtension(d_, &damaged_, &e) || !XFixesQueryExtension(d_, &fixes_, &err) || !XCompositeQueryExtension(d_, &e, &err)) return why = "X11 without SHM, Damage, Fixes or Composite", false;
    XFixesQueryVersion(d_, &major, &minor);
    XSelectInput(d_, window_, StructureNotifyMask);
    XCompositeRedirectWindow(d_, window_, CompositeRedirectAutomatic);
    damage_ = XDamageCreate(d_, window_, XDamageReportNonEmpty);
    if (cursor_) XFixesSelectCursorInput(d_, root_, XFixesDisplayCursorNotifyMask);
    XWindowAttributes a;
    if (!XGetWindowAttributes(d_, window_, &a)) return why = "the window isn’t there", false;
    return true;
  }
  ~WindowGrab() override {
    shared_.close();
    if (pixmap_) XFreePixmap(d_, pixmap_);
    if (d_) XCloseDisplay(d_);
  }

  bool changed(int ms) override {
    bool yes = first_;
    for (int step = 0; step < 2 && !yes; step++) {
      while (XPending(d_)) {
        XEvent e;
        XNextEvent(d_, &e);
        if (e.type == DestroyNotify && e.xdestroywindow.window == window_) return error_ = "the window went away", false;
        // Its picture is another one from here on; while it isn't shown the last one stays.
        if (e.type == ConfigureNotify || e.type == MapNotify) stale_ = yes = true;
        yes |= e.type == damaged_ + XDamageNotify || (e.type == fixes_ + XFixesCursorNotify && over_);
      }
      yes |= moved();
      // Asking for the pointer may have read a change off the socket: the poll below wouldn't see that one.
      if (!yes && !step && !XEventsQueued(d_, QueuedAlready)) {
        pollfd p = {ConnectionNumber(d_), POLLIN, 0};
        poll(&p, 1, std::min(ms, cursor_ ? 8 : ms));
      }
    }
    return yes;
  }

  bool take(Shot &s) override {
    first_ = false;
    XDamageSubtract(d_, damage_, None, None);
    s.at = clockUs();
    if ((stale_ || !shared_.image) && !again()) return false;
    const int before = g_wrong;
    XImage *i = shared_.image;
    if (!XShmGetImage(d_, pixmap_, i, 0, 0, AllPlanes) || g_wrong != before) return stale_ = true, false; // it changes just now: its event comes
    moved();
    if (cursor_ && over_) drawCursor(d_, i, x_, y_);
    s.data = reinterpret_cast<uint8_t *>(i->data);
    s.w = i->width, s.h = i->height, s.stride = i->bytes_per_line;
    return true;
  }
  std::string error() const override { return error_; }

private:
  bool again() {
    XWindowAttributes a;
    if (!XGetWindowAttributes(d_, window_, &a)) return error_ = "the window went away", false;
    if (a.map_state != IsViewable || a.width < 2 || a.height < 2) return false;
    shared_.close();
    if (pixmap_) XFreePixmap(d_, std::exchange(pixmap_, 0));
    XSync(d_, False);
    const int before = g_wrong;
    pixmap_ = XCompositeNameWindowPixmap(d_, window_);
    // The size it has, which may be a newer one already.
    Window r;
    int x, y;
    unsigned w, h, border, depth;
    if (!XGetGeometry(d_, pixmap_, &r, &x, &y, &w, &h, &border, &depth) || g_wrong != before) return pixmap_ = 0, false;
    if (!shared_.open(d_, a.visual, a.depth, int(w), int(h))) return error_ = "no shared memory with X11", false;
    stale_ = false;
    return true;
  }
  // The pointer over it, elsewhere than before; or gone from it.
  bool moved() {
    if (!cursor_ || !shared_.image) return false;
    Window r, c;
    int x, y, wx = -1, wy = -1, left = 0, top = 0;
    unsigned m;
    if (!XQueryPointer(d_, window_, &r, &c, &x, &y, &wx, &wy, &m)) return false;
    left = x - wx, top = y - wy;
    const bool in = wx >= 0 && wy >= 0 && wx < shared_.image->width && wy < shared_.image->height;
    const bool yes = in != over_ || (in && (wx != px_ || wy != py_));
    x_ = left, y_ = top, px_ = wx, py_ = wy, over_ = in;
    return yes;
  }

  Display *d_ = nullptr;
  Window root_ = 0, window_ = 0;
  Pixmap pixmap_ = 0;
  Damage damage_ = 0;
  int damaged_ = 0, fixes_ = 0, x_ = 0, y_ = 0, px_ = -1, py_ = -1;
  bool cursor_ = true, over_ = false, first_ = true, stale_ = true;
  Shared shared_;
  std::string error_;
};

} // namespace

std::unique_ptr<Grab> Grab::window(const ShareOptions &o, std::string &why) {
  auto g = std::make_unique<WindowGrab>();
  if (!g->open(o, why)) return nullptr;
  return g;
}

std::unique_ptr<Grab> Grab::x11(const ShareOptions &o, std::string &why) {
  auto g = std::make_unique<X11Grab>();
  if (!g->open(o, why)) return nullptr;
  return g;
}

} // namespace td
