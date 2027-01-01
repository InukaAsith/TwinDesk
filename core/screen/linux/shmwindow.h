// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An X11 window drawn into directly: memory shared with the X server, as large as the window. For pictures the processor draws; SDL's
// own way there takes ten times as long (6 ms at 1080p, this 0.7).
#pragma once
#include <SDL.h>
#include <SDL_syswm.h>
#include <X11/Xutil.h>
#include <X11/extensions/XShm.h>
#include <sys/ipc.h>
#include <sys/shm.h>
#include <cstdint>

namespace td {

class ShmWindow {
public:
  ~ShmWindow() { free(); }

  // The window's memory, as large as it is now: B, G, R, and one unused. false: not here (Wayland, a screen on another computer, other colours).
  bool open(SDL_Window *win) {
    SDL_SysWMinfo i;
    SDL_VERSION(&i.version);
    if (!SDL_GetWindowWMInfo(win, &i) || i.subsystem != SDL_SYSWM_X11) return false;
    XWindowAttributes a;
    if (!XGetWindowAttributes(i.info.x11.display, i.info.x11.window, &a) || a.width < 1 || a.height < 1) return false;
    if (image_ && d_ == i.info.x11.display && win_ == i.info.x11.window && image_->width == a.width && image_->height == a.height) return true;
    free();
    d_ = i.info.x11.display, win_ = i.info.x11.window;
    if (!XShmQueryExtension(d_) || a.visual->red_mask != 0xff0000 || a.visual->green_mask != 0xff00 || a.visual->blue_mask != 0xff) return false;
    image_ = XShmCreateImage(d_, a.visual, unsigned(a.depth), ZPixmap, nullptr, &seg_, unsigned(a.width), unsigned(a.height));
    if (!image_) return false;
    seg_.shmid = image_->bits_per_pixel == 32 && image_->byte_order == LSBFirst ? shmget(IPC_PRIVATE, size_t(image_->bytes_per_line) * size_t(image_->height), IPC_CREAT | 0600) : -1;
    void *at = seg_.shmid < 0 ? reinterpret_cast<void *>(-1) : shmat(seg_.shmid, nullptr, 0);
    if (at == reinterpret_cast<void *>(-1)) {
      if (seg_.shmid >= 0) shmctl(seg_.shmid, IPC_RMID, nullptr);
      XDestroyImage(image_), image_ = nullptr;
      return false;
    }
    seg_.shmaddr = image_->data = static_cast<char *>(at);
    // A screen that's really elsewhere (ssh) says so only now, as an error.
    XSync(d_, False);
    failed() = false;
    const auto was = XSetErrorHandler([](Display *, XErrorEvent *) { return failed() = true, 0; });
    XShmAttach(d_, &seg_);
    XSync(d_, False);
    XSetErrorHandler(was);
    shmctl(seg_.shmid, IPC_RMID, nullptr); // gone with the last of us both
    attached_ = !failed();
    if (!attached_) return free(), false;
    XGCValues v{};
    v.graphics_exposures = False;
    gc_ = XCreateGC(d_, win_, GCGraphicsExposures, &v);
    return true;
  }

  int width() const { return image_->width; }
  int height() const { return image_->height; }
  int stride() const { return image_->bytes_per_line; }
  uint8_t *at(int x, int y) const { return reinterpret_cast<uint8_t *>(image_->data) + ptrdiff_t(y) * stride() + ptrdiff_t(x) * 4; }

  // On the screen. Back once the server has read it: what's written next belongs to the next picture.
  void put() {
    XShmPutImage(d_, win_, gc_, image_, 0, 0, 0, 0, unsigned(image_->width), unsigned(image_->height), False);
    XSync(d_, False);
  }

  // Before the window goes.
  void free() {
    if (gc_) XFreeGC(d_, gc_), gc_ = nullptr;
    if (!image_) return;
    if (attached_) XShmDetach(d_, &seg_), XSync(d_, False);
    image_->data = nullptr; // not malloc's
    XDestroyImage(image_), image_ = nullptr, attached_ = false;
    shmdt(seg_.shmaddr);
  }

private:
  static bool &failed() {
    static bool f;
    return f;
  }
  Display *d_ = nullptr;
  Window win_ = 0;
  GC gc_ = nullptr;
  XImage *image_ = nullptr;
  XShmSegmentInfo seg_{};
  bool attached_ = false;
};

} // namespace td
