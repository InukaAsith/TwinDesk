// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Shelf's window (../shelf.h) on Linux: GTK's window and drags, drawn with Cairo.
#include "../shelf.h"
#include "shelfwindow.h"
#include <gdk/gdkkeysyms.h>
#include <gio/gio.h>

namespace td {
namespace {

template <class F> void connect(gpointer o, const char *signal, F fn, gpointer d) { g_signal_connect(o, signal, G_CALLBACK(+fn), d); }

class Paint final : public ShelfPaint {
public:
  explicit Paint(cairo_t *c) : c_(c), l_(pango_cairo_create_layout(c)) {}
  void fill(const ShelfBox &b, double r, ShelfColour c) override { round(b, r), colour(c), cairo_fill(c_); }
  void stroke(const ShelfBox &b, double r, double w, ShelfColour c, bool dashed) override {
    round(b.in(w / 2), std::max(0.0, r - w / 2)), colour(c), cairo_set_line_width(c_, w);
    const double d[] = {w * 3, w * 3};
    cairo_set_dash(c_, d, dashed ? 2 : 0, 0), cairo_stroke(c_), cairo_set_dash(c_, nullptr, 0, 0);
  }
  void text(const ShelfBox &b, const std::string &s, double size, int weight, ShelfColour c, Align a, bool wrap, double line) override {
    set(s, size, weight), colour(c);
    pango_layout_set_width(l_.get(), int(std::max(0.0, b.w) * PANGO_SCALE));
    pango_layout_set_alignment(l_.get(), a == Middle ? PANGO_ALIGN_CENTER : PANGO_ALIGN_LEFT);
    if (!wrap) {
      pango_layout_set_ellipsize(l_.get(), PANGO_ELLIPSIZE_END), pango_layout_set_height(l_.get(), -1);
      int h = 0;
      pango_layout_get_size(l_.get(), nullptr, &h);
      cairo_move_to(c_, b.x, b.y + (b.h - double(h) / PANGO_SCALE) / 2), pango_cairo_show_layout(c_, l_.get());
      return;
    }
    pango_layout_set_wrap(l_.get(), PANGO_WRAP_WORD_CHAR);
    for (int k = 0; k < pango_layout_get_line_count(l_.get()); k++) {
      PangoLayoutLine *one = pango_layout_get_line_readonly(l_.get(), k);
      PangoRectangle r;
      pango_layout_line_get_extents(one, nullptr, &r);
      const double w = double(r.width) / PANGO_SCALE, h = double(r.height) / PANGO_SCALE;
      cairo_move_to(c_, b.x + (a == Middle ? (b.w - w) / 2 : 0), b.y + k * line + (line - h) / 2 - double(r.y) / PANGO_SCALE);
      pango_cairo_show_layout_line(c_, one);
    }
  }
  void path(const ShelfPath &p, const ShelfBox &b, ShelfColour c) override {
    cairo_save(c_), cairo_translate(c_, b.x, b.y), cairo_scale(c_, b.w / 24, b.h / 24), cairo_new_path(c_);
    for (const auto &s : p.steps) {
      if (s.k == 'M') cairo_move_to(c_, s.p[0], s.p[1]);
      else if (s.k == 'L') cairo_line_to(c_, s.p[0], s.p[1]);
      else if (s.k == 'C') cairo_curve_to(c_, s.p[0], s.p[1], s.p[2], s.p[3], s.p[4], s.p[5]);
      else cairo_close_path(c_);
    }
    cairo_restore(c_), colour(c), cairo_fill(c_);
  }
  void clip(const ShelfBox &b, double r) override { cairo_save(c_), round(b, r), cairo_clip(c_); }
  void unclip() override { cairo_restore(c_); }
  double width(const std::string &s, double size, int weight) override {
    set(s, size, weight);
    int w = 0;
    pango_layout_get_size(l_.get(), &w, nullptr);
    return double(w) / PANGO_SCALE;
  }
  int lines(const std::string &s, double size, int weight, double w) override {
    set(s, size, weight), pango_layout_set_width(l_.get(), int(w * PANGO_SCALE)), pango_layout_set_wrap(l_.get(), PANGO_WRAP_WORD_CHAR);
    return std::max(1, pango_layout_get_line_count(l_.get()));
  }

private:
  void colour(ShelfColour c) { cairo_set_source_rgba(c_, c.r, c.g, c.b, c.a); }
  void round(const ShelfBox &b, double r) {
    cairo_new_path(c_);
    r = std::min({r, b.w / 2, b.h / 2});
    if (r <= 0) return cairo_rectangle(c_, b.x, b.y, b.w, b.h);
    cairo_arc(c_, b.x + b.w - r, b.y + r, r, -G_PI_2, 0), cairo_arc(c_, b.x + b.w - r, b.y + b.h - r, r, 0, G_PI_2);
    cairo_arc(c_, b.x + r, b.y + b.h - r, r, G_PI_2, G_PI), cairo_arc(c_, b.x + r, b.y + r, r, G_PI, 3 * G_PI_2), cairo_close_path(c_);
  }
  void set(const std::string &s, double size, int weight) {
    PangoFontDescription *f = pango_font_description_from_string("sans-serif");
    pango_font_description_set_absolute_size(f, size * PANGO_SCALE), pango_font_description_set_weight(f, PangoWeight(weight));
    pango_layout_set_font_description(l_.get(), f), pango_font_description_free(f);
    pango_layout_set_width(l_.get(), -1), pango_layout_set_ellipsize(l_.get(), PANGO_ELLIPSIZE_NONE), pango_layout_set_alignment(l_.get(), PANGO_ALIGN_LEFT);
    pango_layout_set_text(l_.get(), s.c_str(), int(s.size()));
  }
  cairo_t *const c_;
  const Ref<PangoLayout> l_;
};

} // namespace

struct ShelfWindow::Data {
  Shell &shell;
  const int id;
  GtkWidget *win = nullptr, *area = nullptr;
  Shelf shelf{false};
  bool focus = true, shown = false;
  Json bounds;
  std::vector<std::string> dragging;
  std::unique_ptr<GdkEvent, void (*)(GdkEvent *)> press{nullptr, gdk_event_free};
  guint timer = 0, leaving = 0;
  int due = -1; // what the timer was set to

  Data(Shell &s, int n) : shell(s), id(n) {}
  void arm() {
    const int ms = shelf.wait();
    if (ms < 0 && !timer) return;
    if (timer) g_source_remove(timer), timer = 0;
    if (ms >= 0) timer = g_timeout_add(guint(ms), [](gpointer p) -> gboolean { auto *d = static_cast<Data *>(p); return d->timer = 0, d->shelf.tick(), d->arm(), G_SOURCE_REMOVE; }, this);
  }
  void cursor(double x, double y) {
    static const char *const names[] = {"default", "pointer", "grab", "grabbing"};
    GdkWindow *w = gtk_widget_get_window(area);
    if (!w) return;
    const Ref<GdkCursor> c(gdk_cursor_new_from_name(gtk_widget_get_display(area), names[shelf.hand(x, y)]));
    gdk_window_set_cursor(w, c.get());
  }
  void left(bool now) { // GTK says a drag has left just before it's dropped
    if (leaving) g_source_remove(leaving), leaving = 0;
    if (now) leaving = g_timeout_add(40, [](gpointer p) -> gboolean { auto *d = static_cast<Data *>(p); return d->leaving = 0, d->shelf.dragLeave(), d->arm(), G_SOURCE_REMOVE; }, this);
  }
};

ShelfWindow::ShelfWindow(Shell &s, const Json &m) : d_(new Data(s, m["id"].i())) {
  Data *const d = d_.get();
  d->bounds = m["bounds"], d->focus = m["focus"].yes();
  d->shelf.say = [d](Json x) { x.set("e", "shelf"), x.set("id", d->id), d->shell.event(std::move(x)); };
  d->win = gtk_window_new(GTK_WINDOW_TOPLEVEL), d->area = gtk_drawing_area_new();
  g_object_ref_sink(d->win);
  gboolean moves = TRUE;
  g_object_get(gtk_settings_get_default(), "gtk-enable-animations", &moves, nullptr);
  d->shelf.calm = !moves;
  d->shelf.redraw = [d] { gtk_widget_queue_draw(d->area); };
  GtkWindow *w = GTK_WINDOW(d->win);
  gtk_window_set_title(w, m["title"].c()), gtk_window_set_type_hint(w, GDK_WINDOW_TYPE_HINT_UTILITY);
  gtk_window_set_skip_taskbar_hint(w, TRUE), gtk_window_set_skip_pager_hint(w, TRUE), gtk_window_set_keep_above(w, TRUE);
  gtk_widget_set_size_request(d->area, d->bounds["width"].i(280), d->bounds["height"].i(360));
  gtk_window_set_resizable(w, FALSE);
  gtk_widget_set_can_focus(d->area, TRUE), gtk_widget_set_has_tooltip(d->area, TRUE);
  gtk_widget_add_events(d->area, GDK_BUTTON_PRESS_MASK | GDK_BUTTON_RELEASE_MASK | GDK_POINTER_MOTION_MASK | GDK_LEAVE_NOTIFY_MASK | GDK_SCROLL_MASK | GDK_SMOOTH_SCROLL_MASK);
  gtk_container_add(GTK_CONTAINER(d->win), d->area), gtk_widget_show(d->area);

  connect(d->win, "delete-event", [](GtkWidget *, GdkEvent *, gpointer p) -> gboolean { return static_cast<Data *>(p)->shelf.say(Json{{"do", "close"}}), TRUE; }, d);
  connect(d->area, "draw", [](GtkWidget *w, cairo_t *c, gpointer p) -> gboolean {
    Paint paint(c);
    static_cast<Data *>(p)->shelf.draw(paint, gtk_widget_get_allocated_width(w), gtk_widget_get_allocated_height(w));
    return TRUE;
  }, d);
  connect(d->area, "button-press-event", [](GtkWidget *w, GdkEventButton *e, gpointer p) -> gboolean {
    auto *d = static_cast<Data *>(p);
    if (e->type == GDK_3BUTTON_PRESS) return TRUE;
    if (e->button == 3 && e->type == GDK_BUTTON_PRESS) d->shelf.right(e->x, e->y);
    if (e->button != 1) return TRUE;
    gtk_widget_grab_focus(w);
    if (e->type == GDK_BUTTON_PRESS) d->press.reset(gdk_event_copy(reinterpret_cast<GdkEvent *>(e)));
    d->shelf.down(e->x, e->y, e->type == GDK_2BUTTON_PRESS ? 2 : 1), d->cursor(e->x, e->y), d->arm();
    return TRUE;
  }, d);
  connect(d->area, "button-release-event", [](GtkWidget *, GdkEventButton *e, gpointer p) -> gboolean {
    auto *d = static_cast<Data *>(p);
    if (e->button == 1) d->shelf.up(e->x, e->y), d->cursor(e->x, e->y);
    return TRUE;
  }, d);
  connect(d->area, "motion-notify-event", [](GtkWidget *, GdkEventMotion *e, gpointer p) -> gboolean {
    auto *d = static_cast<Data *>(p);
    return d->shelf.move(e->x, e->y, e->state & GDK_BUTTON1_MASK), d->cursor(e->x, e->y), d->arm(), TRUE;
  }, d);
  connect(d->area, "leave-notify-event", [](GtkWidget *, GdkEventCrossing *e, gpointer p) -> gboolean { return e->mode == GDK_CROSSING_NORMAL ? static_cast<Data *>(p)->shelf.left() : void(), TRUE; }, d);
  connect(d->area, "scroll-event", [](GtkWidget *, GdkEventScroll *e, gpointer p) -> gboolean {
    double x = 0, y = e->direction == GDK_SCROLL_UP ? -1 : e->direction == GDK_SCROLL_DOWN ? 1 : 0;
    if (e->direction == GDK_SCROLL_SMOOTH) gdk_event_get_scroll_deltas(reinterpret_cast<GdkEvent *>(e), &x, &y);
    return static_cast<Data *>(p)->shelf.wheel(y * 53), TRUE;
  }, d);
  connect(d->area, "query-tooltip", [](GtkWidget *, int x, int y, gboolean, GtkTooltip *t, gpointer p) -> gboolean {
    const std::string s = static_cast<Data *>(p)->shelf.tip(x, y);
    return gtk_tooltip_set_text(t, s.c_str()), !s.empty();
  }, d);
  connect(d->win, "key-press-event", [](GtkWidget *, GdkEventKey *e, gpointer p) -> gboolean {
    static const std::map<guint, Shelf::Key> keys{{GDK_KEY_Tab, Shelf::Tab}, {GDK_KEY_ISO_Left_Tab, Shelf::BackTab}, {GDK_KEY_Return, Shelf::Enter}, {GDK_KEY_KP_Enter, Shelf::Enter}, {GDK_KEY_space, Shelf::Space}, {GDK_KEY_Delete, Shelf::Delete}, {GDK_KEY_KP_Delete, Shelf::Delete}, {GDK_KEY_BackSpace, Shelf::Delete},
      {GDK_KEY_Escape, Shelf::Escape}, {GDK_KEY_Up, Shelf::UpKey}, {GDK_KEY_Down, Shelf::DownKey}, {GDK_KEY_Page_Up, Shelf::PageUp}, {GDK_KEY_Page_Down, Shelf::PageDown}, {GDK_KEY_Home, Shelf::Home}, {GDK_KEY_End, Shelf::End}};
    auto *d = static_cast<Data *>(p);
    if (e->state & (GDK_CONTROL_MASK | GDK_SUPER_MASK)) return gdk_keyval_to_lower(e->keyval) == GDK_KEY_v && d->shelf.key(Shelf::Paste);
    const auto k = keys.find(e->keyval);
    if (k == keys.end()) return FALSE;
    const bool did = d->shelf.key(k->second == Shelf::Tab && (e->state & GDK_SHIFT_MASK) ? Shelf::BackTab : k->second);
    return d->arm(), did;
  }, d);

  // Files over it, from here or elsewhere.
  GtkTargetList *t = gtk_target_list_new(nullptr, 0);
  gtk_target_list_add_uri_targets(t, 0);
  gtk_drag_dest_set(d->area, GtkDestDefaults(0), nullptr, 0, GDK_ACTION_COPY), gtk_drag_dest_set_target_list(d->area, t);
  gtk_target_list_unref(t);
  connect(d->area, "drag-motion", [](GtkWidget *w, GdkDragContext *c, int x, int y, guint time, gpointer p) -> gboolean {
    auto *d = static_cast<Data *>(p);
    if (gtk_drag_dest_find_target(w, c, nullptr) == GDK_NONE) return FALSE;
    int ox = 0, oy = 0;
    gdk_window_get_origin(gtk_widget_get_window(w), &ox, &oy);
    d->left(false), d->shelf.dragOver(x, y, ox + x, oy + y), d->arm();
    return gdk_drag_status(c, gdk_drag_context_get_actions(c) & GDK_ACTION_COPY ? GDK_ACTION_COPY : gdk_drag_context_get_suggested_action(c), time), TRUE;
  }, d);
  connect(d->area, "drag-leave", [](GtkWidget *, GdkDragContext *, guint, gpointer p) { static_cast<Data *>(p)->left(true); }, d);
  connect(d->area, "drag-drop", [](GtkWidget *w, GdkDragContext *c, int, int, guint time, gpointer p) -> gboolean {
    static_cast<Data *>(p)->left(false);
    const GdkAtom a = gtk_drag_dest_find_target(w, c, nullptr);
    return a == GDK_NONE ? FALSE : (gtk_drag_get_data(w, c, a, time), TRUE);
  }, d);
  connect(d->area, "drag-data-received", [](GtkWidget *, GdkDragContext *c, int x, int y, GtkSelectionData *s, guint, guint time, gpointer p) {
    auto *d = static_cast<Data *>(p);
    Json l = Json::List{};
    if (char **uris = gtk_selection_data_get_uris(s)) {
      for (char **u = uris; *u; u++) if (const std::string f = text(g_filename_from_uri(*u, nullptr, nullptr)); !f.empty()) l.push(f);
      g_strfreev(uris);
    }
    d->shelf.drop(x, y, l), d->arm(), gtk_drag_finish(c, TRUE, FALSE, time);
  }, d);
  // Files dragged from it.
  connect(d->area, "drag-data-get", [](GtkWidget *, GdkDragContext *, GtkSelectionData *s, guint, guint, gpointer p) {
    std::vector<Str> uris;
    std::vector<char *> l;
    for (const auto &f : static_cast<Data *>(p)->dragging) if (char *u = g_filename_to_uri(f.c_str(), nullptr, nullptr)) uris.emplace_back(u), l.push_back(u);
    l.push_back(nullptr), gtk_selection_data_set_uris(s, l.data());
  }, d);
  connect(d->area, "drag-end", [](GtkWidget *, GdkDragContext *, gpointer p) { auto *d = static_cast<Data *>(p); d->shelf.dragEnded(), d->arm(); }, d);
}

ShelfWindow::~ShelfWindow() {
  if (d_->timer) g_source_remove(d_->timer);
  if (d_->leaving) g_source_remove(d_->leaving);
  g_signal_handlers_disconnect_by_data(d_->area, d_.get()), g_signal_handlers_disconnect_by_data(d_->win, d_.get());
  gtk_widget_destroy(d_->win), g_object_unref(d_->win);
}

GtkWindow *ShelfWindow::gtk() const { return GTK_WINDOW(d_->win); }

void ShelfWindow::on(const std::string &op, const Json &m) {
  Data &d = *d_;
  if (op == "shelf.state") {
    d.shelf.state(m["state"]), d.arm();
    if (d.shown) return;
    d.shown = true; // the first: it has something to show
    gtk_window_set_focus_on_map(gtk(), d.focus), gtk_window_move(gtk(), d.bounds["x"].i(), d.bounds["y"].i());
    gtk_widget_show(d.win), gtk_window_move(gtk(), d.bounds["x"].i(), d.bounds["y"].i()); // a window manager may have placed it elsewhere
    if (GdkWindow *w = gtk_widget_get_window(d.win)) gdk_window_set_functions(w, GdkWMFunction(GDK_FUNC_MOVE | GDK_FUNC_CLOSE));
    if (d.focus) gtk_window_present_with_time(gtk(), GDK_CURRENT_TIME);
  } else if (op == "shelf.show") {
    if (d.shown) gtk_window_present_with_time(gtk(), gtk_get_current_event_time());
    d.focus = true;
  } else if (op == "shelf.drag") {
    d.dragging.clear();
    for (const Json &f : m["files"].list()) d.dragging.push_back(f.s());
    GdkModifierType held = GdkModifierType(0);
    if (GdkWindow *w = gtk_widget_get_window(d.area)) gdk_window_get_device_position(w, gdk_seat_get_pointer(gdk_display_get_default_seat(gtk_widget_get_display(d.area))), nullptr, nullptr, &held);
    if (!d.press || d.dragging.empty() || !(held & GDK_BUTTON1_MASK)) return d.shelf.dragEnded(), d.arm();
    GtkTargetList *t = gtk_target_list_new(nullptr, 0);
    gtk_target_list_add_uri_targets(t, 0);
    GdkDragContext *c = gtk_drag_begin_with_coordinates(d.area, t, GDK_ACTION_COPY, 1, d.press.get(), -1, -1);
    gtk_target_list_unref(t);
    const Ref<GdkPixbuf> icon = picture(un64(m["icon"].s()));
    if (!c) return d.shelf.dragEnded(), d.arm();
    if (const Ref<GdkPixbuf> i(icon ? gdk_pixbuf_scale_simple(icon.get(), 48, 48, GDK_INTERP_BILINEAR) : nullptr); i) gtk_drag_set_icon_pixbuf(c, i.get(), 0, 0);
  }
}

} // namespace td
