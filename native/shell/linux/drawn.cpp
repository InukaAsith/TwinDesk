// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "drawn.h"

namespace td {
namespace {

template <class F> void connect(gpointer o, const char *signal, F fn, gpointer d) { g_signal_connect(o, signal, G_CALLBACK(+fn), d); }

Ref<PangoLayout> line(PangoLayout *of, const std::string &s, const DrawPaint::Font &t) { // one line of it
  Ref<PangoLayout> l(of);
  PangoFontDescription *f = pango_font_description_from_string("sans-serif");
  pango_font_description_set_absolute_size(f, t.size * PANGO_SCALE), pango_font_description_set_weight(f, PangoWeight(t.weight));
  pango_layout_set_font_description(of, f), pango_font_description_free(f);
  if (t.even) {
    PangoAttrList *a = pango_attr_list_new();
    pango_attr_list_insert(a, pango_attr_font_features_new("tnum=1")), pango_layout_set_attributes(of, a), pango_attr_list_unref(a);
  }
  pango_layout_set_text(of, s.c_str(), int(s.size())), pango_layout_set_single_paragraph_mode(of, TRUE);
  return l;
}

} // namespace

class DrawnWindow::Paint final : public DrawPaint {
public:
  Paint(cairo_t *c, std::map<std::string, Ref<GdkPixbuf>> &images) : c_(c), images_(images) {}
  void save(const double *m) override {
    cairo_save(c_);
    if (!m) return;
    const cairo_matrix_t t{m[0], m[1], m[2], m[3], m[4], m[5]};
    cairo_transform(c_, &t);
  }
  void restore() override { cairo_restore(c_); }
  void clip(const ShelfPath &p) override { path(p), cairo_clip(c_); }
  void fill(const ShelfPath &p, const Ink &i, double seen) override { path(p), ink(i, seen), cairo_fill(c_); }
  void stroke(const ShelfPath &p, const Ink &i, const Pen &w, double seen) override {
    path(p), ink(i, seen), cairo_set_line_width(c_, w.width);
    cairo_set_line_join(c_, CAIRO_LINE_JOIN_ROUND), cairo_set_line_cap(c_, w.flat ? CAIRO_LINE_CAP_BUTT : CAIRO_LINE_CAP_ROUND);
    const double d[] = {w.on, w.off};
    cairo_set_dash(c_, d, w.on + w.off > 0 ? 2 : 0, 0), cairo_stroke(c_);
  }
  void text(const ShelfBox &b, const std::string &s, const Font &f, ShelfColour c, Align a) override {
    const Ref<PangoLayout> l = line(pango_cairo_create_layout(c_), s, f);
    pango_layout_set_width(l.get(), int(b.w * PANGO_SCALE)), pango_layout_set_ellipsize(l.get(), PANGO_ELLIPSIZE_END);
    pango_layout_set_alignment(l.get(), a == Middle ? PANGO_ALIGN_CENTER : a == Right ? PANGO_ALIGN_RIGHT : PANGO_ALIGN_LEFT);
    int h = 0;
    pango_layout_get_size(l.get(), nullptr, &h);
    cairo_set_source_rgba(c_, c.r, c.g, c.b, c.a), cairo_move_to(c_, b.x, b.y + (b.h - double(h) / PANGO_SCALE) / 2), pango_cairo_show_layout(c_, l.get());
  }
  void image(const std::string &name, const std::string &bytes, const ShelfBox &b, double seen) override {
    auto &i = images_[name];
    if (!i) i = picture(bytes);
    if (!i) return;
    cairo_save(c_), cairo_translate(c_, b.x, b.y), cairo_scale(c_, b.w / gdk_pixbuf_get_width(i.get()), b.h / gdk_pixbuf_get_height(i.get()));
    gdk_cairo_set_source_pixbuf(c_, i.get(), 0, 0);
    cairo_pattern_set_filter(cairo_get_source(c_), CAIRO_FILTER_GOOD), cairo_pattern_set_extend(cairo_get_source(c_), CAIRO_EXTEND_PAD);
    cairo_rectangle(c_, 0, 0, gdk_pixbuf_get_width(i.get()), gdk_pixbuf_get_height(i.get())), cairo_clip(c_);
    cairo_paint_with_alpha(c_, seen), cairo_restore(c_);
  }
  void forget(const std::string &name) override { images_.erase(name); }
  double dense() const override {
    double x = 1, y = 0, sx = 1, sy = 1;
    return cairo_user_to_device_distance(c_, &x, &y), cairo_surface_get_device_scale(cairo_get_target(c_), &sx, &sy), std::hypot(x, y) * sx;
  }
  lens::Pixels pixels(const std::string &bytes) override {
    lens::Pixels o;
    const Ref<GdkPixbuf> i = picture(bytes);
    if (!i) return o;
    const int n = gdk_pixbuf_get_n_channels(i.get()), row = gdk_pixbuf_get_rowstride(i.get());
    const guchar *from = gdk_pixbuf_read_pixels(i.get());
    o.w = gdk_pixbuf_get_width(i.get()), o.h = gdk_pixbuf_get_height(i.get()), o.px.resize(size_t(o.w) * size_t(o.h) * 4);
    for (int y = 0; y < o.h; y++) for (int x = 0; x < o.w; x++) {
      const guchar *a = from + y * row + x * n;
      uint8_t *b = &o.px[(size_t(y) * size_t(o.w) + size_t(x)) * 4];
      b[0] = a[2], b[1] = a[1], b[2] = a[0], b[3] = 255;
    }
    return o;
  }
  void pixels(const lens::Pixels &p, const ShelfBox &b) override { // (cairo reads it as it is: blue first)
    cairo_surface_t *s = cairo_image_surface_create_for_data(const_cast<uint8_t *>(p.px.data()), CAIRO_FORMAT_RGB24, p.w, p.h, p.w * 4);
    cairo_save(c_), cairo_translate(c_, b.x, b.y), cairo_scale(c_, b.w / p.w, b.h / p.h), cairo_set_source_surface(c_, s, 0, 0);
    cairo_pattern_set_filter(cairo_get_source(c_), CAIRO_FILTER_BILINEAR), cairo_pattern_set_extend(cairo_get_source(c_), CAIRO_EXTEND_PAD);
    cairo_rectangle(c_, 0, 0, p.w, p.h), cairo_fill(c_), cairo_restore(c_), cairo_surface_destroy(s);
  }

private:
  void path(const ShelfPath &p) {
    cairo_new_path(c_);
    for (const auto &s : p.steps) {
      if (s.k == 'M') cairo_move_to(c_, s.p[0], s.p[1]);
      else if (s.k == 'L') cairo_line_to(c_, s.p[0], s.p[1]);
      else if (s.k == 'C') cairo_curve_to(c_, s.p[0], s.p[1], s.p[2], s.p[3], s.p[4], s.p[5]);
      else cairo_close_path(c_);
    }
  }
  void ink(const Ink &i, double seen) {
    if (i.kind == Ink::Plain) return cairo_set_source_rgba(c_, i.c.r, i.c.g, i.c.b, i.c.a * seen);
    cairo_pattern_t *p = i.kind == Ink::Line ? cairo_pattern_create_linear(i.p[0], i.p[1], i.p[2], i.p[3]) : cairo_pattern_create_radial(i.p[0], i.p[1], 0, i.p[0], i.p[1], i.p[2]);
    for (const auto &[at, c] : i.stops) cairo_pattern_add_color_stop_rgba(p, at, c.r, c.g, c.b, c.a * seen);
    cairo_set_source(c_, p), cairo_pattern_destroy(p);
  }
  cairo_t *const c_;
  std::map<std::string, Ref<GdkPixbuf>> &images_;
};

DrawnWindow::DrawnWindow(Shell &s, const Json &o) : Frame(s, o), area_(gtk_drawing_area_new()) {
  drawing_.redraw = [this] { gtk_widget_queue_draw(area_); };
  drawing_.say = [this](Json m) { m.set("e", "draw"), m.set("id", id_), all_.event(std::move(m)); };
  drawing_.wide = [this](const std::string &s, const DrawPaint::Font &f) {
    int w = 0;
    return pango_layout_get_size(line(gtk_widget_create_pango_layout(area_, nullptr), s, f).get(), &w, nullptr), double(w) / PANGO_SCALE;
  };
  gtk_widget_add_events(area_, GDK_BUTTON_PRESS_MASK | GDK_BUTTON_RELEASE_MASK | GDK_POINTER_MOTION_MASK | GDK_ENTER_NOTIFY_MASK | GDK_LEAVE_NOTIFY_MASK | GDK_SCROLL_MASK | GDK_SMOOTH_SCROLL_MASK);
  gtk_container_add(GTK_CONTAINER(win_), area_), gtk_widget_show(area_);

  connect(win_, "draw", [](GtkWidget *, cairo_t *c, gpointer p) -> gboolean { // what isn't drawn shows what's behind
    auto *w = static_cast<DrawnWindow *>(p);
    cairo_save(c), cairo_set_operator(c, CAIRO_OPERATOR_SOURCE), cairo_set_source_rgba(c, 0, 0, 0, 0), cairo_paint(c), cairo_restore(c);
    Paint paint(c, w->images_);
    w->drawing_.paint(paint), w->arm();
    return TRUE;
  }, this);
  connect(area_, "button-press-event", [](GtkWidget *, GdkEventButton *e, gpointer p) -> gboolean {
    if (e->type == GDK_3BUTTON_PRESS || e->button > 3) return TRUE;
    auto *w = static_cast<DrawnWindow *>(p);
    if (e->type == GDK_BUTTON_PRESS) w->drawing_.button(true, int(e->button) - 1, e->x, e->y); // a second one comes as itself first
    return TRUE;
  }, this);
  connect(area_, "button-release-event", [](GtkWidget *, GdkEventButton *e, gpointer p) -> gboolean {
    if (e->button <= 3) static_cast<DrawnWindow *>(p)->drawing_.button(false, int(e->button) - 1, e->x, e->y);
    return TRUE;
  }, this);
  const auto moved = [](GtkWidget *, GdkEventMotion *e, gpointer p) -> gboolean {
    auto *w = static_cast<DrawnWindow *>(p);
    return w->drawing_.move(e->x, e->y, e->state & (GDK_BUTTON1_MASK | GDK_BUTTON2_MASK | GDK_BUTTON3_MASK)), w->arm(), TRUE;
  };
  connect(area_, "motion-notify-event", moved, this);
  connect(area_, "enter-notify-event", [](GtkWidget *, GdkEventCrossing *e, gpointer p) -> gboolean {
    auto *w = static_cast<DrawnWindow *>(p);
    if (e->mode != GDK_CROSSING_GRAB) w->drawing_.move(e->x, e->y, false), w->arm();
    return TRUE;
  }, this);
  connect(area_, "leave-notify-event", [](GtkWidget *, GdkEventCrossing *e, gpointer p) -> gboolean { return e->mode != GDK_CROSSING_GRAB ? static_cast<DrawnWindow *>(p)->drawing_.leave() : void(), TRUE; }, this);
  connect(area_, "scroll-event", [](GtkWidget *, GdkEventScroll *e, gpointer p) -> gboolean {
    double x = e->direction == GDK_SCROLL_LEFT ? -1 : e->direction == GDK_SCROLL_RIGHT ? 1 : 0, y = e->direction == GDK_SCROLL_UP ? -1 : e->direction == GDK_SCROLL_DOWN ? 1 : 0;
    if (e->direction == GDK_SCROLL_SMOOTH) gdk_event_get_scroll_deltas(reinterpret_cast<GdkEvent *>(e), &x, &y);
    return static_cast<DrawnWindow *>(p)->drawing_.wheel(e->x, e->y, x * 53, y * 53), TRUE;
  }, this);

  // Files over it.
  GtkTargetList *t = gtk_target_list_new(nullptr, 0);
  gtk_target_list_add_uri_targets(t, 0);
  gtk_drag_dest_set(area_, GtkDestDefaults(0), nullptr, 0, GDK_ACTION_COPY), gtk_drag_dest_set_target_list(area_, t);
  gtk_target_list_unref(t);
  connect(area_, "drag-motion", [](GtkWidget *w, GdkDragContext *c, int x, int y, guint time, gpointer p) -> gboolean {
    if (gtk_drag_dest_find_target(w, c, nullptr) == GDK_NONE) return FALSE;
    auto *d = static_cast<DrawnWindow *>(p);
    d->left(false), d->drawing_.over(x, y);
    return gdk_drag_status(c, gdk_drag_context_get_actions(c) & GDK_ACTION_COPY ? GDK_ACTION_COPY : gdk_drag_context_get_suggested_action(c), time), TRUE;
  }, this);
  connect(area_, "drag-leave", [](GtkWidget *, GdkDragContext *, guint, gpointer p) { static_cast<DrawnWindow *>(p)->left(true); }, this);
  connect(area_, "drag-drop", [](GtkWidget *w, GdkDragContext *c, int, int, guint time, gpointer p) -> gboolean {
    static_cast<DrawnWindow *>(p)->left(false);
    const GdkAtom a = gtk_drag_dest_find_target(w, c, nullptr);
    return a == GDK_NONE ? FALSE : (gtk_drag_get_data(w, c, a, time), TRUE);
  }, this);
  connect(area_, "drag-data-received", [](GtkWidget *, GdkDragContext *c, int, int, GtkSelectionData *s, guint, guint time, gpointer p) {
    Json l = Json::List{};
    if (char **uris = gtk_selection_data_get_uris(s)) {
      for (char **u = uris; *u; u++) if (const std::string f = text(g_filename_from_uri(*u, nullptr, nullptr)); !f.empty()) l.push(f);
      g_strfreev(uris);
    }
    static_cast<DrawnWindow *>(p)->drawing_.drop(std::move(l)), gtk_drag_finish(c, TRUE, FALSE, time);
  }, this);
}

DrawnWindow::~DrawnWindow() {
  if (timer_) g_source_remove(timer_);
  if (leaving_) g_source_remove(leaving_);
  g_signal_handlers_disconnect_by_data(win_, this), g_signal_handlers_disconnect_by_data(area_, this);
}

void DrawnWindow::arm() {
  const int ms = drawing_.wait();
  if (timer_) g_source_remove(std::exchange(timer_, 0));
  if (ms >= 0) timer_ = g_timeout_add(guint(ms), [](gpointer p) -> gboolean { auto *d = static_cast<DrawnWindow *>(p); return d->timer_ = 0, d->drawing_.tick(), d->arm(), G_SOURCE_REMOVE; }, this);
}
void DrawnWindow::left(bool now) { // GTK says a drag has left just before it's dropped
  if (leaving_) g_source_remove(std::exchange(leaving_, 0));
  if (now) leaving_ = g_timeout_add(40, [](gpointer p) -> gboolean { auto *d = static_cast<DrawnWindow *>(p); return d->leaving_ = 0, d->drawing_.away(), G_SOURCE_REMOVE; }, this);
}

void DrawnWindow::on(const std::string &op, const Json &m, Json &out) {
  if (op == "win.draw") drawing_.set(m["list"]);
  else if (op == "win.image") drawing_.image(m["name"].s(), m["data"]);
  else if (op == "win.measure") drawing_.measure(m["n"], m["list"]);
  else Frame::on(op, m, out);
  if (op == "win.show") drawing_.seen(shown_), arm(), shown_ ? drawing_.redraw() : void();
}

} // namespace td
