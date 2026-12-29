// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick's animation on Wayland (docs/flick.md), where Electron can't draw over the edge of the screen: a layer-shell surface
// that takes no click and no key. linux/flick-layer.js starts it for an animation and writes one JSON object a line on its
// stdin; "done <id>" on stdout when nothing of that one is shown any more. It goes with its stdin.
//   {do: 'hold' | 'go', id, side, at, count, leaving, edge, files, dir0, kind0, thumb0, …2}   {do: 'at', at}   {do: 'pics', files, …}
//   {do: 'go'} (what's held is let go)   {do: 'off'}
//   --check   exit 0: this compositor has layer-shell (GNOME's hasn't) and the library is here
//   --parse   no screen: says what it made of each line (linux/test/flick-layer.js)
// The screen under it bends as on the other systems (shared/flick-page.js) where a still of it can be had (still.h); else it's the light alone.
// gtk-layer-shell is looked for when it runs, so the app needs it neither to build nor to start.
// What comes was said by another device: every length has its limit, and a picture is a JPEG or nothing.
#define _GNU_SOURCE
#include "../src/helper.h"
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <glib-unix.h>
#include <gtk/gtk.h>
#include <math.h>
#include <string.h>
#include <unistd.h>
#include "still.h"

#define SHOWN 3
#define THUMB_MAX (64 * 1024) // base64, as shared/flick.js
#define LINE_MAX_ (SHOWN * THUMB_MAX + 4096)
#define PICTURE_MAX 4096 // pixels a side, before it's made small
#define SIZE 150.0 // a file
#define PILE 340 // the files' picture, room for them turned
#define DEEP 700 // how far into the screen the surface goes
#define GLOW_W 300 // the light: into the screen, and along the edge
#define GLOW_L 640
#define STRIP 90
#define EDGE_DEEP 160 // the small one, of a drag that isn't a flick
// Nothing here stays, as in shared/flick-window.js
#define SHOT_S 0.16 // a still that takes longer isn't waited for
#define LONG 1100.0 // the bent screen's longer side in its own pixels, as in shared/flick-page.js
#define CELL 4 // it's worked out at every so many of them, and even between
#define MAX_MS 6000
#define HOLD_MS 10000
#define LAST_MS 27000

enum { LEFT, RIGHT, TOP, BOTTOM };
enum { HOLD, GO, OFF };

typedef struct { int dir; char kind[8]; GdkPixbuf *pic; } File;
typedef struct {
  char what[8];
  int side; // -1: none said
  double at;
  int id, count, leaving, edge, n;
  File f[SHOWN];
} Ev;

// ---- what it's told ----

static void ev_free(Ev *e) { for (int i = 0; i < SHOWN; i++) g_clear_object(&e->f[i].pic); }

static void sized(GdkPixbufLoader *l, int w, int h, gpointer bad) {
  if (w < 1 || h < 1 || w > PICTURE_MAX || h > PICTURE_MAX) { *(int *)bad = 1; gdk_pixbuf_loader_set_size(l, 1, 1); return; }
  double k = 2 * SIZE * 1.1 / MAX(w, h);
  if (k < 1) gdk_pixbuf_loader_set_size(l, MAX(1, (int)(w * k)), MAX(1, (int)(h * k)));
}

static GdkPixbuf *picture(const char *b64) {
  size_t len = strlen(b64);
  if (!len || len > THUMB_MAX) return NULL;
  gsize n = 0;
  guchar *raw = g_base64_decode(b64, &n);
  GdkPixbuf *pic = NULL;
  int bad = n < 4 || raw[0] != 0xFF || raw[1] != 0xD8;
  GdkPixbufLoader *l = bad ? NULL : gdk_pixbuf_loader_new_with_type("jpeg", NULL);
  if (l) {
    g_signal_connect(l, "size-prepared", G_CALLBACK(sized), &bad);
    int ok = gdk_pixbuf_loader_write(l, raw, n, NULL);
    ok = gdk_pixbuf_loader_close(l, NULL) && ok;
    if (ok && !bad && (pic = gdk_pixbuf_loader_get_pixbuf(l))) g_object_ref(pic);
    g_object_unref(l);
  }
  g_free(raw);
  return pic;
}

static double unit(double v) { return isfinite(v) ? CLAMP(v, 0, 1) : 0.5; }

static int ev_read(const char *line, Ev *e) {
  static const char *SIDES[] = { "left", "right", "top", "bottom" };
  memset(e, 0, sizeof *e);
  JObj *o = json_parse(line);
  if (!o) return 0;
  const char *what = jstr(o, "do", ""), *side = jstr(o, "side", "");
  int ok = !strcmp(what, "hold") || !strcmp(what, "go") || !strcmp(what, "at") || !strcmp(what, "off") || !strcmp(what, "pics");
  e->side = -1;
  for (int i = 0; i < 4; i++) if (!strcmp(side, SIDES[i])) e->side = i;
  if (!strcmp(what, "hold") && e->side < 0) ok = 0;
  if (ok) {
    g_strlcpy(e->what, what, sizeof e->what);
    e->at = unit(jnum(o, "at", 0.5));
    double id = jnum(o, "id", 0), count = jnum(o, "count", 1), n = jnum(o, "files", 0);
    e->count = count >= 1 && count < 1e6 ? (int)count : 1;
    e->id = id >= 0 && id < 1e9 ? (int)id : 0;
    e->n = n >= 1 ? (int)MIN(n, SHOWN) : 0;
    e->leaving = jbool(o, "leaving", 0);
    e->edge = jbool(o, "edge", 0);
    for (int i = 0; i < e->n; i++) {
      char k[16];
      g_snprintf(k, sizeof k, "dir%d", i);
      e->f[i].dir = jbool(o, k, 0);
      g_snprintf(k, sizeof k, "kind%d", i);
      int j = 0;
      for (const char *p = jstr(o, k, ""); *p && j < 5; p++) if (g_ascii_isalnum(*p)) e->f[i].kind[j++] = g_ascii_toupper(*p);
      g_snprintf(k, sizeof k, "thumb%d", i);
      if (!e->f[i].dir) e->f[i].pic = picture(jstr(o, k, ""));
    }
  }
  json_free(o);
  return ok;
}

// ---- pictures made once, only moved and faded after that ----

static void rounded(cairo_t *c, double x, double y, double w, double h, double r) {
  cairo_new_sub_path(c);
  cairo_arc(c, x + w - r, y + r, r, -G_PI / 2, 0);
  cairo_arc(c, x + w - r, y + h - r, r, 0, G_PI / 2);
  cairo_arc(c, x + r, y + h - r, r, G_PI / 2, G_PI);
  cairo_arc(c, x + r, y + r, r, G_PI, 1.5 * G_PI);
  cairo_close_path(c);
}

static void centred(cairo_t *c, const char *s, double size, double x, double y) {
  cairo_text_extents_t t;
  cairo_select_font_face(c, "sans-serif", CAIRO_FONT_SLANT_NORMAL, CAIRO_FONT_WEIGHT_BOLD);
  cairo_set_font_size(c, size);
  cairo_text_extents(c, s, &t);
  cairo_move_to(c, x - t.width / 2 - t.x_bearing, y - t.height / 2 - t.y_bearing);
  cairo_show_text(c, s);
}

static void tile(cairo_t *c, const File *f) {
  double w = SIZE * 0.8, h = SIZE;
  if (f->dir) { w = SIZE; h = SIZE * 0.78; }
  else if (f->pic) {
    double r = CLAMP((double)gdk_pixbuf_get_width(f->pic) / gdk_pixbuf_get_height(f->pic), 0.6, 1.8);
    w = r > 1 ? SIZE * 1.1 : SIZE * 1.1 * r;
    h = r > 1 ? SIZE * 1.1 / r : SIZE * 1.1;
  }
  for (int i = 6; i > 0; i--) { // its shadow
    rounded(c, -w / 2 - i, -h / 2 - i + 5, w + 2 * i, h + 2 * i, 14 + i);
    cairo_set_source_rgba(c, 0, 0, 0, 0.045);
    cairo_fill(c);
  }
  if (f->dir) { rounded(c, -w / 2, -h / 2 - 12, w * 0.42, 40, 10); cairo_set_source_rgb(c, 0.30, 0.60, 0.93); cairo_fill(c); }
  rounded(c, -w / 2, -h / 2, w, h, 14);
  if (f->pic) {
    cairo_save(c);
    cairo_clip(c);
    double pw = gdk_pixbuf_get_width(f->pic), ph = gdk_pixbuf_get_height(f->pic), k = MAX(w / pw, h / ph);
    cairo_scale(c, k, k);
    gdk_cairo_set_source_pixbuf(c, f->pic, -pw / 2, -ph / 2);
    cairo_paint(c);
    cairo_restore(c);
    return;
  }
  if (f->dir) cairo_set_source_rgb(c, 0.42, 0.71, 0.98); else cairo_set_source_rgb(c, 0.97, 0.97, 0.98);
  cairo_fill(c);
  if (!f->dir && f->kind[0]) { cairo_set_source_rgb(c, 0.38, 0.42, 0.50); centred(c, f->kind, 24, 0, 0); }
}

static cairo_surface_t *pile_of(const Ev *e, int scale) {
  cairo_surface_t *s = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, PILE * scale, PILE * scale);
  cairo_surface_set_device_scale(s, scale, scale);
  cairo_t *c = cairo_create(s);
  cairo_translate(c, PILE / 2.0, PILE / 2.0);
  static const File none;
  for (int i = MAX(e->n, 1) - 1; i >= 0; i--) {
    cairo_save(c);
    if (i) { cairo_rotate(c, (i % 2 ? 8 : -8) * G_PI / 180); cairo_translate(c, i % 2 ? 9 : -9, i * 3); }
    tile(c, e->n ? &e->f[i] : &none);
    cairo_restore(c);
  }
  if (e->count > 1) {
    char t[8];
    g_snprintf(t, sizeof t, e->count > 999 ? "999+" : "%d", MIN(e->count, 1000));
    double w = MAX(30, 14 + 10.0 * strlen(t));
    rounded(c, SIZE * 0.5 - w / 2, -SIZE * 0.5 - 15, w, 30, 15);
    cairo_set_source_rgb(c, 0.22, 0.47, 0.98);
    cairo_fill(c);
    cairo_set_source_rgb(c, 1, 1, 1);
    centred(c, t, 16, SIZE * 0.5, -SIZE * 0.5);
  }
  cairo_destroy(c);
  return s;
}

// The light on the edge, its middle at the surface's own; `strip`: the thin one along all of it, faded at its ends.
static cairo_surface_t *light_of(int side, int along, int strip) {
  int deep = strip ? STRIP : GLOW_W, across = side == LEFT || side == RIGHT;
  int w = across ? deep : along, h = across ? along : deep;
  cairo_surface_t *s = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, w, h);
  cairo_t *c = cairo_create(s);
  cairo_translate(c, side == RIGHT ? w : side == LEFT ? 0 : w / 2.0, side == BOTTOM ? h : side == TOP ? 0 : h / 2.0);
  static const double L[3][5] = { { 1, 0.45, 0.55, 1, 0.55 }, { 0.42, 0.80, 0.65, 1, 0.9 }, { 0.14, 1, 1, 1, 0.9 } }; // how deep; r, g, b, a
  for (int i = strip ? 1 : 0; i < (strip ? 2 : 3); i++) {
    double r = strip ? deep : deep * L[i][0], l = along / 2.0 * (i == 2 ? 0.7 : 1);
    cairo_save(c);
    cairo_scale(c, across ? r : l, across ? l : r);
    cairo_pattern_t *p = cairo_pattern_create_radial(0, 0, 0, 0, 0, 1);
    for (int j = 0; j <= 8; j++) { double x = j / 8.0; cairo_pattern_add_color_stop_rgba(p, x, L[i][1], L[i][2], L[i][3], L[i][4] * (strip ? 0.6 : 1) * (1 - x) * (1 - x) * (1 + 2 * x)); }
    cairo_set_source(c, p);
    cairo_paint(c);
    cairo_pattern_destroy(p);
    cairo_restore(c);
  }
  cairo_destroy(c);
  return s;
}

// ---- one animation ----

#ifndef LAYER_LIB
#define LAYER_LIB "libgtk-layer-shell.so.0" // Nix gives it whole
#endif

static struct {
  GtkWidget *w;
  Ev e;
  cairo_surface_t *pile, *glow, *strip;
  int phase, still, W, H, scale;
  double t0, since, last; // seconds; 0: not a frame yet
  double at, cx, cy, vx, vy, size, fade, grow, edge;
  cairo_rectangle_int_t was, lit; // where the files and the light were drawn
  double asked, begins, R, ring; // the still: since when; the ring of glass: how far, how much
  double short_, k; // the screen's shorter side; the bent one's pixels to the surface's
  double bent_grow, bent_at; // what the bent screen was last made for
  cairo_surface_t *bent; int bent_on;
  guint end, all;
} S;

static struct {
  void *lib;
  gboolean (*supported)(void);
  void (*init)(GtkWindow *);
  void (*ns)(GtkWindow *, const char *);
  void (*layer)(GtkWindow *, int);
  void (*anchor)(GtkWindow *, int, gboolean);
  void (*zone)(GtkWindow *, int);
  void (*keys)(GtkWindow *, int); // since 0.6: without it, none is the default
} L;

static int layer_load(void) {
  if (!(L.lib = dlopen(LAYER_LIB, RTLD_NOW))) return 0;
  *(void **)&L.supported = dlsym(L.lib, "gtk_layer_is_supported");
  *(void **)&L.init = dlsym(L.lib, "gtk_layer_init_for_window");
  *(void **)&L.ns = dlsym(L.lib, "gtk_layer_set_namespace");
  *(void **)&L.layer = dlsym(L.lib, "gtk_layer_set_layer");
  *(void **)&L.anchor = dlsym(L.lib, "gtk_layer_set_anchor");
  *(void **)&L.zone = dlsym(L.lib, "gtk_layer_set_exclusive_zone");
  *(void **)&L.keys = dlsym(L.lib, "gtk_layer_set_keyboard_mode");
  return L.supported && L.init && L.ns && L.layer && L.anchor && L.zone && L.supported();
}

static void drop_surface(cairo_surface_t **s) { if (*s) cairo_surface_destroy(*s); *s = NULL; }

static void finish(int say) {
  if (S.end) g_source_remove(S.end);
  if (S.all) g_source_remove(S.all);
  if (S.w) gtk_widget_destroy(S.w);
  drop_surface(&S.pile); drop_surface(&S.glow); drop_surface(&S.strip); drop_surface(&S.bent);
  shot_drop();
  ev_free(&S.e);
  int shown = S.w != NULL, id = S.e.id;
  memset(&S, 0, sizeof S);
  if (say && shown) { printf("done %d\n", id); fflush(stdout); }
}

static gboolean gone(gpointer all) { if (all) S.all = 0; else S.end = 0; finish(1); return G_SOURCE_REMOVE; }

static void phase(int p) {
  S.phase = p;
  S.since = S.last;
  if (S.end) g_source_remove(S.end);
  S.end = 0;
}
static void ends_in(int ms) { if (S.end) g_source_remove(S.end); S.end = g_timeout_add(ms, gone, NULL); }
static gboolean tired(gpointer none) { (void)none; S.end = 0; phase(OFF); ends_in(1500); return G_SOURCE_REMOVE; }

static double toward(double v, double to, double rate, double dt) { return to + (v - to) * exp(-rate * dt); }
static double smooth(double v) { v = CLAMP(v, 0, 1); return v * v * (3 - 2 * v); }
static int across(void) { return S.e.side == LEFT || S.e.side == RIGHT; }
static int into_x(void) { return S.e.side == LEFT ? 1 : S.e.side == RIGHT ? -1 : 0; }
static int into_y(void) { return S.e.side == TOP ? 1 : S.e.side == BOTTOM ? -1 : 0; }

// Where the hand is on the edge; the files whole along it near a corner.
static void place(double keep, double *x, double *y) {
  double l = across() ? S.H : S.W, v = CLAMP(S.at * l, MIN(keep, l / 2), MAX(l - keep, l / 2));
  *x = S.e.side == LEFT ? 0 : S.e.side == RIGHT ? S.W : v;
  *y = S.e.side == TOP ? 0 : S.e.side == BOTTOM ? S.H : v;
}

static void redraw(cairo_rectangle_int_t *was, cairo_rectangle_int_t now) {
  if (was->width) gtk_widget_queue_draw_area(S.w, was->x, was->y, was->width, was->height);
  if (now.width) gtk_widget_queue_draw_area(S.w, now.x, now.y, now.width, now.height);
  *was = now;
}

static cairo_rectangle_int_t light_at(void) {
  double x, y;
  place(0, &x, &y);
  int w = cairo_image_surface_get_width(S.glow), h = cairo_image_surface_get_height(S.glow);
  return (cairo_rectangle_int_t){ (int)(S.e.side == LEFT ? 0 : S.e.side == RIGHT ? S.W - w : x - w / 2.0), (int)(S.e.side == TOP ? 0 : S.e.side == BOTTOM ? S.H - h : y - h / 2.0), w, h };
}

// ---- the screen, bent ----

// The still is taken with the surface up and nothing on it yet: only then is it known which screen it's on. 1: not there yet.
static int waits(double now) {
  if (!Shot.man || S.e.edge || S.still) return 0;
  if (!S.begins) S.begins = now;
  if (!S.asked) {
    GdkMonitor *m = gdk_display_get_monitor_at_window(gdk_display_get_default(), gtk_widget_get_window(S.w));
    if (!m) return now - S.begins < SHOT_S;
    GdkRectangle g;
    gdk_monitor_get_geometry(m, &g);
    int w = gtk_widget_get_allocated_width(S.w), h = gtk_widget_get_allocated_height(S.w);
    S.asked = now;
    S.short_ = MIN(g.width, g.height);
    S.k = MIN(1, LONG / MAX(g.width, g.height));
    shot_ask(m, S.e.side == RIGHT ? g.width - w : 0, S.e.side == BOTTOM ? g.height - h : 0, w, h, (int)(w * S.k), (int)(h * S.k));
  }
  if (Shot.frame && now - S.asked < SHOT_S) return 1;
  shot_stop(); // too late: our own light would be on it
  if (Shot.sharp && Shot.soft) S.bent = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, Shot.tw, Shot.th);
  return 0;
}

typedef struct { float x, y, soft, under, white; } Bend;

static float ramp(float a, float b, float x) { float t = CLAMP((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

// shared/flick-page.js's shader at one point: how far what's under it is moved and how much of it is blurred, and the light.
static Bend bend_at(float x, float y, float px, float py, float g, float nx, float ny, float deep) {
  Bend b = { 0, 0, 0, 0, 0 };
  float qx = x - (px - nx * 0.035f), qy = y - (py - ny * 0.035f), r = sqrtf(qx * qx + qy * qy), R = (float)S.R, ring = (float)S.ring;
  float u = (x - px) * nx + (y - py) * ny, s = (x - px) * -ny + (y - py) * nx;
  float far = expf(-r * r / (0.10f * g * g)) * MIN(g * 1.4f, 1), blur = 0.020f * far;
  b.x = (nx * 0.075f - ny * s * 0.35f) * far;
  b.y = (ny * 0.075f + nx * s * 0.35f) * far;
  if (ring > 0.002f) {
    float wide = 0.085f + 0.055f * MIN(R, 1.6f), v = (r - R) / wide, lens = expf(-v * v * 1.6f), in = ramp(0.6f, -1.2f, v), pull = ring * v * lens * 0.17f / MAX(r, 1e-4f);
    b.x += qx * pull;
    b.y += qy * pull;
    blur += ring * (0.0035f * lens + (in > 0 ? 0.009f * in * expf(-(R - r) * 4) : 0));
    b.white = ring * (0.42f * expf(-v * v * 9) + 0.16f * lens + (in > 0 ? 0.30f * in * expf(-(R - r) * 2.8f) : 0));
  }
  float edge = ramp(0, 0.16f, deep - u); // it ends within the surface, not at its end
  b.under = ramp(0.0012f, 0.0034f, sqrtf(b.x * b.x + b.y * b.y) + blur) * edge;
  b.white = MIN(b.white, 1) * edge;
  b.soft = MIN(blur / 0.014f, 1);
  return b;
}

static int mirrored(int v, int n) { v = ABS(v); if (v >= n) v = 2 * n - 2 - v; return CLAMP(v, 0, n - 1); }

// One colour (sh: its bits) of the still at (x, y) in 1/256 pixels, `soft` of 256 parts of it from the blurred one.
static int colour(const uint32_t *a, const uint32_t *b, int row, int w, int h, int x, int y, int sh, int soft) {
  int ix = x >> 8, iy = y >> 8, fx = x & 255, fy = y & 255, x0 = ix, x1 = ix + 1, y0 = iy, y1 = iy + 1;
  if (ix < 0 || iy < 0 || x1 >= w || y1 >= h) { x0 = mirrored(x0, w); x1 = mirrored(x1, w); y0 = mirrored(y0, h); y1 = mirrored(y1, h); }
  const uint32_t *p = a + y0 * row, *q = a + y1 * row;
  int top = (int)(p[x0] >> sh & 255) * (256 - fx) + (int)(p[x1] >> sh & 255) * fx, low = (int)(q[x0] >> sh & 255) * (256 - fx) + (int)(q[x1] >> sh & 255) * fx;
  int sharp = (top * (256 - fy) + low * fy) >> 16;
  return (sharp * (256 - soft) + (int)(b[y0 * row + x0] >> sh & 255) * soft) >> 8;
}

static void bend(void) {
  int w = Shot.tw, h = Shot.th, row = cairo_image_surface_get_stride(S.bent) / 4, from = cairo_image_surface_get_stride(Shot.sharp) / 4, cols = w / CELL + 2;
  const uint32_t *sharp = (const uint32_t *)(const void *)cairo_image_surface_get_data(Shot.sharp), *soft = (const uint32_t *)(const void *)cairo_image_surface_get_data(Shot.soft);
  uint32_t *out = (uint32_t *)(void *)cairo_image_surface_get_data(S.bent);
  double hx, hy, unit_ = S.k * S.short_;
  place(0, &hx, &hy);
  float px = (float)(hx / S.short_), py = (float)(hy / S.short_), g = (float)MAX(S.grow, 0.001), deep = (float)((across() ? S.W : S.H) / S.short_), to = (float)(unit_ * 256);
  Bend *grid = g_new(Bend, (size_t)cols * 2), *up = grid, *down = grid + cols;
  cairo_surface_flush(S.bent);
  for (int i = 0; i < cols; i++) down[i] = bend_at((float)(i * CELL / unit_), 0, px, py, g, (float)into_x(), (float)into_y(), deep);
  for (int y = 0; y < h; y += CELL) {
    Bend *was = up; up = down; down = was;
    for (int i = 0; i < cols; i++) down[i] = bend_at((float)(i * CELL / unit_), (float)((y + CELL) / unit_), px, py, g, (float)into_x(), (float)into_y(), deep);
    for (int i = 0; i * CELL < w; i++) {
      const Bend *a = up + i, *b = up + i + 1, *c = down + i, *d = down + i + 1;
      int left = i * CELL, wide = MIN(CELL, w - left), low = MIN(y + CELL, h);
      if (a->under + b->under + c->under + d->under + a->white + b->white + c->white + d->white < 0.004f) {
        for (int yy = y; yy < low; yy++) memset(out + yy * row + left, 0, (size_t)wide * 4);
        continue;
      }
      for (int yy = y; yy < low; yy++) {
        float v = (float)(yy - y) / CELL;
#define AT(f) float f##0 = a->f + (c->f - a->f) * v, f##d = (b->f + (d->f - b->f) * v - f##0) / CELL
        AT(x); AT(y); AT(soft); AT(under); AT(white);
#undef AT
        for (int xx = left; xx < left + wide; xx++) {
          float j = (float)(xx - left), mx = (x0 + xd * j) * to, my = (y0 + yd * j) * to, white = white0 + whited * j, un = (under0 + underd * j) * (1 - white);
          int bl = (int)((soft0 + softd * j) * 256), k = (int)(un * 256), wh = (int)(white * 255), X = xx * 256, Y = yy * 256;
          // red, green and blue are bent a little less and more: the fringe of colour
          int R = k ? colour(sharp, soft, from, w, h, X + (int)(mx * 0.88f), Y + (int)(my * 0.88f), 16, bl) : 0;
          int G = k ? colour(sharp, soft, from, w, h, X + (int)mx, Y + (int)my, 8, bl) : 0;
          int B = k ? colour(sharp, soft, from, w, h, X + (int)(mx * 1.12f), Y + (int)(my * 1.12f), 0, bl) : 0;
          int A = MIN(255, (255 * k >> 8) + wh);
          R = MIN(A, (R * k >> 8) + wh * 236 / 255); G = MIN(A, (G * k >> 8) + wh * 246 / 255); B = MIN(A, (B * k >> 8) + wh);
          out[yy * row + xx] = (uint32_t)A << 24 | (uint32_t)R << 16 | (uint32_t)G << 8 | (uint32_t)B;
        }
      }
    }
  }
  g_free(grid);
  cairo_surface_mark_dirty(S.bent);
}

// Made again only when it would look different.
static void bends(void) {
  int on = S.grow > 0.02 || S.ring > 0.002;
  if (on && S.ring <= 0.002 && S.bent_on == 1 && fabs(S.grow - S.bent_grow) < 0.004 && fabs(S.at - S.bent_at) < 0.0005) return;
  if (!on && !S.bent_on) return;
  if (on) bend();
  S.bent_on = !on ? 0 : S.ring > 0.002 ? 2 : 1;
  S.bent_grow = S.grow;
  S.bent_at = S.at;
  gtk_widget_queue_draw(S.w);
}

static void begun(double now) {
  double x, y, back = S.e.leaving ? (S.phase == GO ? -0.35 : 0) : 1.1; // it comes from over the edge
  S.t0 = S.since = S.last = now;
  S.W = gtk_widget_get_allocated_width(S.w);
  S.H = gtk_widget_get_allocated_height(S.w);
  S.scale = gtk_widget_get_scale_factor(S.w);
  S.size = 0.86;
  int along = across() ? S.H : S.W;
  S.glow = light_of(S.e.side, S.e.edge ? 260 : MIN(GLOW_L, along), S.e.edge);
  if (!S.e.edge) S.strip = light_of(S.e.side, along, 1);
  S.pile = pile_of(&S.e, S.scale);
  place(SIZE * 0.62, &x, &y);
  S.cx = x - into_x() * SIZE * back;
  S.cy = y - into_y() * SIZE * back;
}

// Carried over, not flicked: the edge lights up, and where they come in the file shows for a moment.
static int small(double t) {
  double x, y;
  place(50, &x, &y);
  S.grow = 0.9 * (t < 0.14 ? smooth(t / 0.14) : 1 - smooth((t - 0.14) / 0.4));
  S.cx = x + into_x() * (46 - (S.still ? 0 : 40 * (1 - smooth(t / 0.18))));
  S.cy = y + into_y() * (46 - (S.still ? 0 : 40 * (1 - smooth(t / 0.18))));
  S.size = 0.4;
  S.fade = S.e.leaving ? 0 : smooth(t / 0.18) * (1 - smooth((t - 0.65) / 0.25));
  if (S.phase == OFF) S.fade = S.grow = 0;
  return S.phase == OFF || t > (S.e.leaving ? 0.55 : 0.92);
}

static int flick(double t, double dt) {
  int held = S.phase == HOLD, off = S.phase == OFF, in = !S.e.leaving;
  if (held) S.grow = toward(S.grow, 0.85 + 0.05 * sin(S.last * 2.1), 5, dt);
  else if (off) S.grow = toward(S.grow, 0, 9, dt);
  else S.grow = toward(S.grow, t < 0.18 ? 1 : 0, t < 0.18 ? 16 : 5, dt);
  S.edge = toward(S.edge, held || (!off && t < 0.18) ? 1 : 0, held ? 4 : 7, dt);

  double ran = t - 0.19;
  S.ring = 0;
  if (S.bent && S.phase == GO && ran > 0) { S.R = 0.20 + 1.5 * ran + 1.9 * ran * ran; S.ring = (in ? 1 : 0.75) * smooth(ran / 0.07) * (1 - smooth((ran - 0.38) / 0.4)); }

  double ox, oy, dx = into_x(), dy = into_y(), w = 17, z = 0.86, size = 1, fade = 1;
  place(SIZE * 0.62, &ox, &oy);
  double x = ox, y = oy, land = MIN(520, (across() ? S.W : S.H) - SIZE * 0.75);
  if (off) { if (in) { x -= dx * SIZE; y -= dy * SIZE; } fade = 1 - smooth((t - (in ? 0.15 : 0)) / 0.2); }
  else if (!held && !in) { x -= dx * SIZE * 1.3; y -= dy * SIZE * 1.3; w = 13; z = 1; }
  else if (!held) { if (t > 0.14) { x += dx * land; y += dy * land; w = 11; } z = 0.8; size = t < 0.95 ? 1.04 : 0.6; fade = 1 - smooth((t - 1.05) / 0.3); }
  for (double left = dt; left > 0; left -= 1 / 240.0) { // on a spring
    double h = MIN(left, 1 / 240.0);
    S.vx += (w * w * (x - S.cx) - 2 * z * w * S.vx) * h; S.vy += (w * w * (y - S.cy) - 2 * z * w * S.vy) * h;
    S.cx += S.vx * h; S.cy += S.vy * h;
  }
  if (S.still) { S.cx = x; S.cy = y; S.vx = S.vy = 0; }
  S.size = toward(S.size, size, t > 0.85 ? 9 : 13, dt);
  S.fade = fade < 0.95 ? MIN(S.fade, fade) : toward(S.fade, fade, 26, dt);
  return off ? t > 0.4 && S.grow < 0.01 && S.edge < 0.01 : S.phase == GO && t > (in ? 1.4 : 1);
}

static gboolean frame(GtkWidget *w, GdkFrameClock *clock, gpointer none) {
  (void)none;
  double now = gdk_frame_clock_get_frame_time(clock) / 1e6;
  if (gtk_widget_get_allocated_width(w) < 2 || gtk_widget_get_allocated_height(w) < 2) return G_SOURCE_CONTINUE;
  if (!S.t0) { if (waits(now)) return G_SOURCE_CONTINUE; begun(now); }
  double dt = CLAMP(now - S.last, 0, 0.05), grow = S.grow, edge = S.edge;
  S.last = now;
  S.at = toward(S.at, S.e.at, 18, dt); // the hand comes over the network in steps
  if (S.e.edge ? small(now - S.since) : flick(now - S.since, dt)) { ends_in(0); return G_SOURCE_REMOVE; } // not from in here: it's GTK's own list of these
  if (S.bent) bends();
  if (fabs(grow - S.grow) > 0.0005 || S.lit.x != light_at().x || S.lit.y != light_at().y) redraw(&S.lit, light_at());
  if (S.strip && fabs(edge - S.edge) > 0.0005) {
    int sw = cairo_image_surface_get_width(S.strip), sh = cairo_image_surface_get_height(S.strip);
    gtk_widget_queue_draw_area(w, S.e.side == RIGHT ? S.W - sw : 0, S.e.side == BOTTOM ? S.H - sh : 0, sw, sh);
  }
  int r = (int)ceil(PILE / 2.0 * MAX(S.size, 0.1) * 1.1) + 2;
  redraw(&S.was, (cairo_rectangle_int_t){ (int)floor(S.cx) - r, (int)floor(S.cy) - r, 2 * r + 1, 2 * r + 1 });
  return G_SOURCE_CONTINUE;
}

static gboolean draw(GtkWidget *w, cairo_t *c, gpointer none) {
  (void)w; (void)none;
  cairo_set_operator(c, CAIRO_OPERATOR_CLEAR);
  cairo_paint(c);
  cairo_set_operator(c, CAIRO_OPERATOR_OVER);
  if (!S.glow) return TRUE;
  if (S.bent_on) {
    cairo_save(c);
    cairo_scale(c, (double)S.W / Shot.tw, (double)S.H / Shot.th);
    cairo_set_source_surface(c, S.bent, 0, 0);
    cairo_pattern_set_filter(cairo_get_source(c), CAIRO_FILTER_BILINEAR);
    cairo_paint(c);
    cairo_restore(c);
  }
  if (S.strip && S.edge > 0.002) {
    cairo_set_source_surface(c, S.strip, S.e.side == RIGHT ? S.W - cairo_image_surface_get_width(S.strip) : 0, S.e.side == BOTTOM ? S.H - cairo_image_surface_get_height(S.strip) : 0);
    cairo_paint_with_alpha(c, S.edge);
  }
  if (S.grow > 0.002) {
    cairo_rectangle_int_t g = light_at();
    cairo_set_source_surface(c, S.glow, g.x, g.y);
    cairo_paint_with_alpha(c, MIN(S.grow, 1));
  }
  if (S.fade > 0.002) {
    cairo_translate(c, S.cx, S.cy);
    cairo_rotate(c, CLAMP(S.vx * 0.004, -7, 7) * G_PI / 180);
    cairo_scale(c, S.size, S.size);
    cairo_set_source_surface(c, S.pile, -PILE / 2.0, -PILE / 2.0);
    cairo_paint_with_alpha(c, MIN(S.fade, 1));
  }
  return TRUE;
}

static void through(GtkWidget *w, gpointer none) { // clicks and drags go to what's under it
  (void)none;
  cairo_region_t *r = cairo_region_create();
  gtk_widget_input_shape_combine_region(w, r);
  cairo_region_destroy(r);
}

static void begin(Ev *e) {
  finish(0);
  S.e = *e; // the pictures are its own now
  memset(e, 0, sizeof *e);
  S.at = S.e.at;
  S.phase = !strcmp(S.e.what, "hold") ? HOLD : GO;
  gboolean moves = TRUE;
  g_object_get(gtk_settings_get_default(), "gtk-enable-animations", &moves, NULL);
  S.still = !moves;
  S.w = gtk_window_new(GTK_WINDOW_TOPLEVEL);
  GtkWindow *w = GTK_WINDOW(S.w);
  gtk_widget_set_app_paintable(S.w, TRUE);
  GdkVisual *v = gdk_screen_get_rgba_visual(gtk_widget_get_screen(S.w));
  if (v) gtk_widget_set_visual(S.w, v);
  // The screen isn't said: the compositor takes the one in use, which an app can't ask it for.
  L.init(w);
  L.ns(w, "twindesk-flick");
  L.layer(w, 3); // overlay
  L.zone(w, -1); // over the bars too
  if (L.keys) L.keys(w, 0);
  for (int i = 0; i < 4; i++) L.anchor(w, i, i == S.e.side || (i < TOP) != across()); // its side, and both ends of it
  int deep = S.e.edge ? EDGE_DEEP : DEEP;
  gtk_widget_set_size_request(S.w, across() ? deep : -1, across() ? -1 : deep);
  g_signal_connect(S.w, "draw", G_CALLBACK(draw), NULL);
  g_signal_connect(S.w, "realize", G_CALLBACK(through), NULL);
  gtk_widget_add_tick_callback(S.w, frame, NULL, NULL);
  gtk_widget_show_all(S.w);
  S.all = g_timeout_add(LAST_MS, gone, GINT_TO_POINTER(1));
  if (S.phase == HOLD) S.end = g_timeout_add(HOLD_MS, tired, NULL); else ends_in(MAX_MS);
}

static void told(Ev *e) {
  if (!strcmp(e->what, "hold") || (!strcmp(e->what, "go") && e->side >= 0)) { begin(e); return; }
  if (!S.w) return;
  if (!strcmp(e->what, "at")) S.e.at = e->at;
  else if (!strcmp(e->what, "go") && S.phase == HOLD) { phase(GO); ends_in(MAX_MS); }
  else if (!strcmp(e->what, "off") && S.phase != OFF) { phase(OFF); ends_in(1500); }
  else if (!strcmp(e->what, "pics")) {
    for (int i = 0; i < MIN(e->n, S.e.n); i++) if (e->f[i].pic) { g_clear_object(&S.e.f[i].pic); S.e.f[i].pic = e->f[i].pic; e->f[i].pic = NULL; }
    if (S.pile) { drop_surface(&S.pile); S.pile = pile_of(&S.e, S.scale); }
  }
}

// ---- its stdin ----

static int parse_only;

static void line_in(const char *s) {
  Ev e;
  int ok = ev_read(s, &e);
  if (parse_only) {
    if (!ok) puts("-");
    else {
      cairo_surface_destroy(pile_of(&e, 1));
      int pics = 0;
      for (int i = 0; i < SHOWN; i++) pics += e.f[i].pic != NULL;
      printf("%s side=%d at=%.2f count=%d files=%d pics=%d kind=%s\n", e.what, e.side, e.at, e.count, e.n, pics, e.f[0].kind);
    }
  } else if (ok) told(&e);
  ev_free(&e);
}

static int feed(int fd) { // 0: it's over
  static char b[LINE_MAX_ + 1];
  static size_t n;
  static int skip; // the rest of a line that's too long
  ssize_t r = read(fd, b + n, LINE_MAX_ - n);
  if (r < 0) return errno == EAGAIN || errno == EINTR;
  if (!r) return 0;
  n += (size_t)r;
  char *from = b, *nl;
  while ((nl = memchr(from, '\n', n - (size_t)(from - b)))) {
    *nl = 0;
    if (!skip && nl > from) line_in(from);
    skip = 0;
    from = nl + 1;
  }
  n -= (size_t)(from - b);
  memmove(b, from, n);
  if (n == LINE_MAX_) { n = 0; skip = 1; }
  return 1;
}

static gboolean readable(gint fd, GIOCondition c, gpointer none) {
  (void)c; (void)none;
  if (feed(fd)) return G_SOURCE_CONTINUE;
  gtk_main_quit();
  return G_SOURCE_REMOVE;
}

int main(int argc, char **argv) {
  if (argc > 1 && !strcmp(argv[1], "--parse")) {
    parse_only = 1;
    while (feed(0)) {}
    return 0;
  }
  gtk_disable_setlocale(); // a number has its point, whatever the language (json.c's strtod)
  gdk_set_allowed_backends("wayland"); // the app may run its own windows on X11
  if (!gtk_init_check(NULL, NULL) || !layer_load()) return 1;
  if (argc > 1 && !strcmp(argv[1], "--check")) return 0;
  shot_look();
  fcntl(0, F_SETFL, fcntl(0, F_GETFL) | O_NONBLOCK);
  g_unix_fd_add(0, G_IO_IN | G_IO_HUP | G_IO_ERR, readable, NULL);
  gtk_main();
  finish(0);
  return 0;
}
