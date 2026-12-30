// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A still of the part of the screen Flick draws over, for it to bend (flick.c): wlr-screencopy, where the compositor has it
// (Hyprland, niri, sway) and nobody has to be asked. It's made small at once, stays in this process and goes with the animation.
// The protocol's few messages are written out here, so building needs no protocol files.
#include <gdk/gdkwayland.h>
#include <sys/mman.h>
#include <wayland-client.h>

static const struct wl_interface shot_frame_i;
static const struct wl_interface *shot_t[] = { NULL, NULL, NULL, NULL, &shot_frame_i, NULL, &wl_output_interface, &shot_frame_i, NULL, &wl_output_interface, NULL, NULL, NULL, NULL, &wl_buffer_interface };
static const struct wl_message shot_man_req[] = { { "capture_output", "nio", shot_t + 4 }, { "capture_output_region", "nioiiii", shot_t + 7 }, { "destroy", "", shot_t } };
static const struct wl_message shot_frame_req[] = { { "copy", "o", shot_t + 14 }, { "destroy", "", shot_t } };
static const struct wl_message shot_frame_ev[] = { { "buffer", "uuuu", shot_t }, { "flags", "u", shot_t }, { "ready", "uuu", shot_t }, { "failed", "", shot_t } };
static const struct wl_interface shot_man_i = { "zwlr_screencopy_manager_v1", 1, 3, shot_man_req, 0, NULL };
static const struct wl_interface shot_frame_i = { "zwlr_screencopy_frame_v1", 1, 2, shot_frame_req, 4, shot_frame_ev };

static struct {
  struct wl_shm *shm;
  struct wl_proxy *man, *frame; // frame: one is on its way
  struct wl_buffer *buf;
  uint8_t *px;
  size_t size;
  uint32_t format;
  int w, h, stride, flipped;
  int tw, th; // what it's made into
  cairo_surface_t *sharp, *soft; // it, and it blurred, of the same size
} Shot;

static void shot_stop(void) {
  if (Shot.frame) { wl_proxy_marshal(Shot.frame, 1); wl_proxy_destroy(Shot.frame); }
  if (Shot.buf) wl_buffer_destroy(Shot.buf);
  if (Shot.px) munmap(Shot.px, Shot.size);
  Shot.frame = NULL; Shot.buf = NULL; Shot.px = NULL;
}

static void shot_drop(void) {
  shot_stop();
  if (Shot.sharp) cairo_surface_destroy(Shot.sharp);
  if (Shot.soft) cairo_surface_destroy(Shot.soft);
  Shot.sharp = Shot.soft = NULL;
}

// `from` drawn as large as w × h; smaller: averaged.
static cairo_surface_t *sized_to(cairo_surface_t *from, int fw, int fh, int w, int h, int flip) {
  cairo_surface_t *to = cairo_image_surface_create(CAIRO_FORMAT_RGB24, w, h);
  cairo_t *c = cairo_create(to);
  if (flip) { cairo_translate(c, 0, h); cairo_scale(c, 1, -1); }
  cairo_scale(c, (double)w / fw, (double)h / fh);
  cairo_set_source_surface(c, from, 0, 0);
  cairo_pattern_set_extend(cairo_get_source(c), CAIRO_EXTEND_PAD);
  cairo_pattern_set_filter(cairo_get_source(c), w < fw ? CAIRO_FILTER_GOOD : CAIRO_FILTER_BILINEAR);
  cairo_paint(c);
  cairo_destroy(c);
  cairo_surface_flush(to);
  return to;
}

static void shot_buffer(void *d, struct wl_proxy *f, uint32_t format, uint32_t w, uint32_t h, uint32_t stride) {
  (void)d;
  if (Shot.buf) return;
  int known = format == WL_SHM_FORMAT_XRGB8888 || format == WL_SHM_FORMAT_ARGB8888 || format == WL_SHM_FORMAT_XBGR8888 || format == WL_SHM_FORMAT_ABGR8888;
  if (!known || !w || !h || w > 16384 || h > 16384 || stride < w * 4 || stride > 16384 * 8 || stride % 4) { shot_stop(); return; }
  Shot.size = (size_t)stride * h;
  int fd = memfd_create("twindesk-flick", MFD_CLOEXEC);
  void *px = fd < 0 || ftruncate(fd, (off_t)Shot.size) ? MAP_FAILED : mmap(NULL, Shot.size, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
  if (px == MAP_FAILED) { if (fd >= 0) close(fd); shot_stop(); return; }
  Shot.px = px; Shot.format = format; Shot.w = (int)w; Shot.h = (int)h; Shot.stride = (int)stride;
  struct wl_shm_pool *pool = wl_shm_create_pool(Shot.shm, fd, (int32_t)Shot.size);
  Shot.buf = wl_shm_pool_create_buffer(pool, 0, Shot.w, Shot.h, Shot.stride, format);
  wl_shm_pool_destroy(pool);
  close(fd);
  wl_proxy_marshal(f, 0, Shot.buf);
}
static void shot_flags(void *d, struct wl_proxy *f, uint32_t flags) { (void)d; (void)f; Shot.flipped = flags & 1; }
static void shot_ready(void *d, struct wl_proxy *f, uint32_t a, uint32_t b, uint32_t c) {
  (void)d; (void)f; (void)a; (void)b; (void)c;
  if (!Shot.px) { shot_stop(); return; }
  cairo_surface_t *all = cairo_image_surface_create_for_data(Shot.px, CAIRO_FORMAT_RGB24, Shot.w, Shot.h, Shot.stride);
  if (cairo_surface_status(all) == CAIRO_STATUS_SUCCESS) {
    Shot.sharp = sized_to(all, Shot.w, Shot.h, Shot.tw, Shot.th, Shot.flipped);
    if (Shot.format == WL_SHM_FORMAT_XBGR8888 || Shot.format == WL_SHM_FORMAT_ABGR8888) { // red and blue the other way round
      uint32_t *p = (uint32_t *)(void *)cairo_image_surface_get_data(Shot.sharp);
      for (int i = 0, n = cairo_image_surface_get_stride(Shot.sharp) / 4 * Shot.th; i < n; i++) p[i] = (p[i] & 0xFF00FF00u) | (p[i] & 0xFF) << 16 | (p[i] >> 16 & 0xFF);
      cairo_surface_mark_dirty(Shot.sharp);
    }
    int w = MAX(1, Shot.tw / 7), h = MAX(1, Shot.th / 7);
    cairo_surface_t *less = sized_to(Shot.sharp, Shot.tw, Shot.th, w, h, 0);
    Shot.soft = sized_to(less, w, h, Shot.tw, Shot.th, 0);
    cairo_surface_destroy(less);
  }
  cairo_surface_destroy(all);
  shot_stop();
}
static void shot_failed(void *d, struct wl_proxy *f) { (void)d; (void)f; shot_stop(); }
static void (*const shot_on[])(void) = { (void (*)(void))shot_buffer, (void (*)(void))shot_flags, (void (*)(void))shot_ready, (void (*)(void))shot_failed };

// (x, y, w, h) of that monitor, made into tw × th: Shot.frame until it's there or failed.
static void shot_ask(GdkMonitor *m, int x, int y, int w, int h, int tw, int th) {
  shot_drop();
  struct wl_output *o = gdk_wayland_monitor_get_wl_output(m);
  if (!Shot.man || !Shot.shm || !o || tw < 8 || th < 8) return;
  Shot.tw = tw; Shot.th = th; Shot.flipped = 0;
  Shot.frame = wl_proxy_marshal_constructor(Shot.man, 1, &shot_frame_i, NULL, 0, o, x, y, w, h);
  if (Shot.frame) wl_proxy_add_listener(Shot.frame, (void (**)(void))(uintptr_t)shot_on, NULL);
  wl_display_flush(gdk_wayland_display_get_wl_display(gdk_display_get_default()));
}

static void shot_global(void *d, struct wl_registry *r, uint32_t name, const char *what, uint32_t v) {
  (void)d; (void)v;
  if (!strcmp(what, wl_shm_interface.name)) Shot.shm = wl_registry_bind(r, name, &wl_shm_interface, 1);
  else if (!strcmp(what, shot_man_i.name)) Shot.man = wl_registry_bind(r, name, &shot_man_i, 1);
}
static void shot_global_gone(void *d, struct wl_registry *r, uint32_t name) { (void)d; (void)r; (void)name; }
static const struct wl_registry_listener shot_registry = { shot_global, shot_global_gone };

static void shot_look(void) {
  struct wl_display *d = gdk_wayland_display_get_wl_display(gdk_display_get_default());
  wl_registry_add_listener(wl_display_get_registry(d), &shot_registry, NULL);
  wl_display_roundtrip(d);
}
