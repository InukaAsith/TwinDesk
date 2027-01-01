// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "frame.h"

namespace td {
namespace {

template <class F> void connect(gpointer o, const char *signal, F fn, gpointer d) { g_signal_connect(o, signal, G_CALLBACK(+fn), d); }

} // namespace

Frame::Frame(Shell &s, const Json &o) : all_(s), id_(o["id"].i()) {
  const std::string &type = o["type"].s();
  win_ = gtk_window_new(GTK_WINDOW_TOPLEVEL); // one that lies in another never shows this
  g_object_ref_sink(win_);
  transparent_ = bool(o["transparent"]), resizable_ = bool(o["resizable"]);
  x_ = o["x"].i(), y_ = o["y"].i(), w_ = std::max(1, o["width"].i()), h_ = std::max(1, o["height"].i());
  minW_ = o["min"].at(0).i(), minH_ = o["min"].at(1).i(), maxW_ = o["max"].at(0).i(), maxH_ = o["max"].at(1).i();
  gtk_window_set_title(gtk(), o["title"].c());
  gtk_window_set_decorated(gtk(), bool(o["frame"]));
  gtk_window_set_type_hint(gtk(), type == "notification" ? GDK_WINDOW_TYPE_HINT_NOTIFICATION : type == "toolbar" ? GDK_WINDOW_TYPE_HINT_TOOLBAR : type == "dock" ? GDK_WINDOW_TYPE_HINT_DOCK : GDK_WINDOW_TYPE_HINT_NORMAL);
  if (o["skipTaskbar"]) set("skipTaskbar", true);
  if (!o["focusable"]) set("focusable", false);
  if (o["top"]) set("top", Json{{"on", true}});
  if (o["icon"]) set("icon", o["icon"]);
  if (GtkWindow *parent = all_.gtk(o["parent"])) gtk_window_set_transient_for(gtk(), parent), gtk_window_set_modal(gtk(), bool(o["modal"]));
  if (transparent_) {
    if (GdkVisual *v = gdk_screen_get_rgba_visual(gtk_widget_get_screen(win_))) gtk_widget_set_visual(win_, v);
    gtk_widget_set_app_paintable(win_, TRUE);
  }

  connect(win_, "delete-event", [](GtkWidget *, GdkEvent *, gpointer p) -> gboolean {
    auto *w = static_cast<Frame *>(p);
    w->all_.event({{"e", "close"}, {"id", w->id_}}); // the engine closes it, or not
    return TRUE;
  }, this);
  connect(win_, "configure-event", [](GtkWidget *, GdkEvent *, gpointer p) -> gboolean { return static_cast<Frame *>(p)->state(), FALSE; }, this);
  connect(win_, "window-state-event", [](GtkWidget *, GdkEventWindowState *e, gpointer p) -> gboolean { return static_cast<Frame *>(p)->flags_ = e->new_window_state, static_cast<Frame *>(p)->state(), FALSE; }, this);
  connect(win_, "focus-in-event", [](GtkWidget *, GdkEvent *, gpointer p) -> gboolean { return static_cast<Frame *>(p)->state(), FALSE; }, this);
  connect(win_, "focus-out-event", [](GtkWidget *, GdkEvent *, gpointer p) -> gboolean { return static_cast<Frame *>(p)->state(), FALSE; }, this);
  connect(win_, "realize", [](GtkWidget *, gpointer p) { static_cast<Frame *>(p)->shapes(); }, this);
  gtk_window_set_default_size(gtk(), w_, h_);
  hints();
  gtk_window_move(gtk(), x_, y_);
}

Frame::~Frame() {
  g_signal_handlers_disconnect_by_data(win_, this); // first: destroying sends some, and the engine is done with this window
  gtk_widget_destroy(win_);
  g_object_unref(win_);
}

void Frame::on(const std::string &op, const Json &m, Json &out) {
  if (op == "win.set") set(m["k"].s(), m["v"]);
  else if (op == "win.show") show(bool(m["on"]), bool(m["focus"]));
  else if (op == "win.focus") gtk_window_present_with_time(gtk(), gtk_get_current_event_time());
  else if (op == "win.blur") { if (gdk()) gdk_window_lower(gdk()); }
  else if (op == "win.raise") { if (gdk()) gdk_window_raise(gdk()); }
  else if (op == "win.handle") out = gdk() ? Json(xid(gdk())) : Json(0);
}

void Frame::set(const std::string &k, const Json &v) {
  if (k == "bounds") bounds(v);
  else if (k == "title") gtk_window_set_title(gtk(), v.c());
  else if (k == "top") gtk_window_set_keep_above(gtk(), bool(v["on"]));
  else if (k == "desktop") gtk_window_set_keep_below(gtk(), bool(v)); // under every window
  else if (k == "max") v ? gtk_window_maximize(gtk()) : gtk_window_unmaximize(gtk());
  else if (k == "min") v ? gtk_window_iconify(gtk()) : gtk_window_deiconify(gtk());
  else if (k == "full") v ? gtk_window_fullscreen(gtk()) : gtk_window_unfullscreen(gtk());
  else if (k == "skipTaskbar") gtk_window_set_skip_taskbar_hint(gtk(), bool(v)), gtk_window_set_skip_pager_hint(gtk(), bool(v));
  else if (k == "focusable") gtk_window_set_accept_focus(gtk(), bool(v)), gtk_window_set_focus_on_map(gtk(), bool(v));
  else if (k == "resizable") resizable_ = bool(v), hints();
  else if (k == "minSize") minW_ = v.at(0).i(), minH_ = v.at(1).i(), hints();
  else if (k == "maxSize") maxW_ = v.at(0).i(), maxH_ = v.at(1).i(), hints();
  else if (k == "aspect") aspect_ = v.num(), hints();
  else if (k == "opacity") gtk_widget_set_opacity(win_, v.num(1));
  else if (k == "everywhere") bool(v["on"]) ? gtk_window_stick(gtk()) : gtk_window_unstick(gtk());
  else if (k == "flash") gtk_window_set_urgency_hint(gtk(), bool(v));
  else if (k == "parent") gtk_window_set_transient_for(gtk(), all_.gtk(v));
  else if (k == "through") through_ = bool(v["on"]), shapes();
  else if (k == "shape") {
    shape_.clear();
    for (const Json &r : v.list()) shape_.push_back({r["x"].i(), r["y"].i(), r["width"].i(), r["height"].i()});
    shaped_ = !shape_.empty();
    shapes();
  } else if (k == "icon") {
    if (const Ref<GdkPixbuf> p = picture(un64(v.s()))) gtk_window_set_icon(gtk(), p.get());
  }
}

// What of it is drawn, and what of it the mouse finds.
void Frame::shapes() {
  if (!gdk()) return;
  cairo_region_t *r = shaped_ ? cairo_region_create_rectangles(shape_.data(), int(shape_.size())) : nullptr;
  gdk_window_shape_combine_region(gdk(), r, 0, 0);
  if (through_) {
    if (r) cairo_region_destroy(r);
    r = cairo_region_create();
  }
  gdk_window_input_shape_combine_region(gdk(), r, 0, 0);
  if (r) cairo_region_destroy(r);
}

// One that can't be resized still changes size when the engine says so: its limits are its size.
void Frame::hints() {
  GdkGeometry g{};
  int flags = GDK_HINT_MIN_SIZE;
  if (!resizable_) g.min_width = g.max_width = w_, g.min_height = g.max_height = h_, flags |= GDK_HINT_MAX_SIZE;
  else {
    g.min_width = std::max(1, minW_), g.min_height = std::max(1, minH_);
    if (maxW_ || maxH_) g.max_width = maxW_ ? maxW_ : G_MAXSHORT, g.max_height = maxH_ ? maxH_ : G_MAXSHORT, flags |= GDK_HINT_MAX_SIZE;
    if (aspect_ > 0) g.min_aspect = g.max_aspect = aspect_, flags |= GDK_HINT_ASPECT;
  }
  gtk_window_set_geometry_hints(gtk(), nullptr, &g, GdkWindowHints(flags));
}

void Frame::bounds(const Json &b) {
  x_ = b["x"].i(), y_ = b["y"].i();
  if (b["size"]) {
    w_ = std::max(1, b["width"].i()), h_ = std::max(1, b["height"].i());
    if (!resizable_) hints();
    int fw = 0, fh = 0;
    if (gdk() && gtk_window_get_decorated(gtk())) {
      GdkRectangle f;
      gdk_window_get_frame_extents(gdk(), &f);
      fw = f.width - gdk_window_get_width(gdk()), fh = f.height - gdk_window_get_height(gdk());
    }
    gtk_window_resize(gtk(), std::max(1, w_ - fw), std::max(1, h_ - fh));
  }
  if (b["move"]) gtk_window_move(gtk(), x_, y_);
}

void Frame::show(bool on, bool focus) {
  if (!on) return shown_ = false, gtk_widget_hide(win_);
  if (!shown_) {
    shown_ = true;
    gtk_window_set_focus_on_map(gtk(), focus);
    gtk_widget_show(win_);
    gtk_window_move(gtk(), x_, y_); // a window manager may have placed it elsewhere
  }
  if (focus) gtk_window_present_with_time(gtk(), gtk_get_current_event_time());
  state();
}

Json Frame::told() const {
  Json m = now_ ? now_ : Json{{"id", id_}};
  m.set("shown", shown_), m.set("focusable", bool(gtk_window_get_accept_focus(gtk())));
  return m;
}

void Frame::state() {
  if (!gdk() || !shown_) return;
  GdkRectangle f;
  gdk_window_get_frame_extents(gdk(), &f);
  int x, y;
  gdk_window_get_origin(gdk(), &x, &y);
  const int w = gdk_window_get_width(gdk()), h = gdk_window_get_height(gdk());
  if (!gtk_window_get_decorated(gtk())) f = {x, y, w, h};
  const Json m{{"e", "state"}, {"id", id_}, {"bounds", Json{{"x", f.x}, {"y", f.y}, {"width", f.width}, {"height", f.height}}},
               {"inset", Json{{"x", x - f.x}, {"y", y - f.y}, {"width", f.width - w}, {"height", f.height - h}}},
               {"focused", bool(gtk_window_is_active(gtk()))}, {"max", bool(flags_ & GDK_WINDOW_STATE_MAXIMIZED)}, {"min", bool(flags_ & GDK_WINDOW_STATE_ICONIFIED)}, {"full", bool(flags_ & GDK_WINDOW_STATE_FULLSCREEN)}};
  now_ = m;
  std::string s = m.text();
  if (s == last_) return;
  last_ = std::move(s);
  if (!(flags_ & (GDK_WINDOW_STATE_MAXIMIZED | GDK_WINDOW_STATE_FULLSCREEN | GDK_WINDOW_STATE_ICONIFIED))) x_ = f.x, y_ = f.y, w_ = f.width, h_ = f.height;
  all_.event(m);
}

} // namespace td
