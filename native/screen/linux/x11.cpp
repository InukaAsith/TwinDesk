// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "grab.h"
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <X11/extensions/XShm.h>
#include <X11/extensions/Xdamage.h>
#include <X11/extensions/Xfixes.h>
#include <algorithm>
#include <poll.h>
#include <sys/ipc.h>
#include <sys/shm.h>

namespace td {
namespace {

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
    free();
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
      if (!yes && !step) {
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
    if (cursor_) drawCursor();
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
    image_ = XShmCreateImage(d_, a.visual, a.depth, ZPixmap, nullptr, &shm_, w, h);
    if (!image_ || image_->bits_per_pixel != 32) return false;
    shm_.shmid = shmget(IPC_PRIVATE, size_t(image_->bytes_per_line) * image_->height, IPC_CREAT | 0600);
    if (shm_.shmid < 0) return false;
    shm_.shmaddr = image_->data = static_cast<char *>(shmat(shm_.shmid, nullptr, 0));
    shm_.readOnly = False;
    const bool ok = shm_.shmaddr != reinterpret_cast<char *>(-1) && XShmAttach(d_, &shm_);
    XSync(d_, False);
    shmctl(shm_.shmid, IPC_RMID, nullptr); // gone with the last of us
    return attached_ = ok;
  }
  void free() {
    if (attached_) XShmDetach(d_, &shm_), XSync(d_, False);
    if (image_) XDestroyImage(image_);
    if (attached_) shmdt(shm_.shmaddr);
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

  void drawCursor() {
    XFixesCursorImage *c = XFixesGetCursorImage(d_);
    if (!c) return;
    const int left = c->x - c->xhot - x_, top = c->y - c->yhot - y_;
    for (int y = std::max(0, -top); y < c->height && top + y < image_->height; y++) {
      auto *row = reinterpret_cast<uint32_t *>(image_->data + (top + y) * image_->bytes_per_line);
      for (int x = std::max(0, -left); x < c->width && left + x < image_->width; x++) {
        const uint32_t s = uint32_t(c->pixels[y * c->width + x]), a = s >> 24; // premultiplied
        if (!a) continue;
        uint32_t &d = row[left + x], out = 0xff000000;
        for (int k = 0; k < 24; k += 8) out |= std::min(255u, (s >> k & 255) + (d >> k & 255) * (255 - a) / 255) << k;
        d = out;
      }
    }
    XFree(c);
  }

  Display *d_ = nullptr;
  Window root_ = 0;
  Damage damage_ = 0;
  int damaged_ = 0, fixes_ = 0, x_ = 0, y_ = 0, px_ = -1, py_ = -1, rw_ = 0, rh_ = 0;
  bool cursor_ = true, first_ = true, attached_ = false;
  XImage *image_ = nullptr;
  XShmSegmentInfo shm_{};
  std::string error_;
};

} // namespace

std::unique_ptr<Grab> Grab::x11(const ShareOptions &o, std::string &why) {
  auto g = std::make_unique<X11Grab>();
  if (!g->open(o, why)) return nullptr;
  return g;
}

} // namespace td
