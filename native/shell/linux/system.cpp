// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "shell.h"
#include <unistd.h>
#include <algorithm>
#include <X11/XKBlib.h>
#include <X11/extensions/scrnsaver.h>
#include <gdk/gdkx.h>
#include <gio/gio.h>
#include <gio/gunixfdlist.h>
#include <glib-unix.h>
#include <libayatana-appindicator/app-indicator.h>
#include <libsecret/secret.h>
#include <sys/un.h>

namespace td {

uint64_t xid(GdkWindow *w) { return GDK_IS_X11_WINDOW(w) ? uint64_t(GDK_WINDOW_XID(w)) : 0; }

std::string un64(const std::string &s) {
  if (s.empty()) return "";
  gsize n = 0;
  const std::unique_ptr<guchar, Free> b(g_base64_decode(s.c_str(), &n));
  return std::string(reinterpret_cast<char *>(b.get()), n);
}
std::string to64(const void *p, size_t n) { return n ? text(g_base64_encode(static_cast<const guchar *>(p), n)) : ""; }

Ref<GdkPixbuf> picture(const std::string &b) {
  if (b.empty()) return nullptr;
  const Ref<GdkPixbufLoader> l(gdk_pixbuf_loader_new());
  const bool ok = gdk_pixbuf_loader_write(l.get(), reinterpret_cast<const guchar *>(b.data()), b.size(), nullptr);
  if (!gdk_pixbuf_loader_close(l.get(), nullptr) || !ok) return nullptr;
  GdkPixbuf *p = gdk_pixbuf_loader_get_pixbuf(l.get());
  return Ref<GdkPixbuf>(p ? GDK_PIXBUF(g_object_ref(p)) : nullptr);
}

static std::string encoded(GdkPixbuf *p, const char *type, int quality = 0) {
  char *b = nullptr;
  gsize n = 0;
  const std::string q = std::to_string(std::max(1, std::min(100, quality)));
  const bool ok = quality ? gdk_pixbuf_save_to_buffer(p, &b, &n, type, nullptr, "quality", q.c_str(), nullptr) : gdk_pixbuf_save_to_buffer(p, &b, &n, type, nullptr, nullptr);
  const Str own(b);
  return ok ? std::string(b, n) : "";
}
std::string png(GdkPixbuf *p) { return encoded(p, "png"); }

namespace {

template <class F> gulong connect(gpointer o, const char *signal, F fn, gpointer d) { return g_signal_connect(o, signal, G_CALLBACK(+fn), d); }

struct Tray {
  int id;
  Ref<AppIndicator> icon;
  std::string file; // its picture: this kind of tray wants a name
  ~Tray() {
    if (!file.empty()) unlink(file.c_str());
  }
};
struct Note {
  int id;
  bool shown = false;
};
// What a callback of GIO's needs, freed by it.
struct Reply {
  Shell *shell;
  Json id;
  std::function<void(GObject *, GAsyncResult *)> then;
  static void done(GObject *o, GAsyncResult *r, gpointer p) {
    const std::unique_ptr<Reply> self(static_cast<Reply *>(p));
    self->then(o, r);
  }
};

} // namespace

struct System::Data {
  Shell &shell;
  std::map<int, std::unique_ptr<Tray>> trays;
  std::map<guint32, int> notes; // the desktop's number to ours
  std::map<int, guint32> numbers;
  Ref<GDBusConnection> bus, sys;
  std::vector<std::pair<GDBusConnection *, guint>> heard;
  std::map<int, int> awake; // logind's inhibitor for each
  GtkWidget *popup = nullptr;
  GMainLoop *loop = nullptr;
  int lock = -1;
  guint lockWatch = 0;
  std::string shown;
  guint soon = 0;
  std::vector<std::shared_ptr<GdkPixbuf>> shots; // of each display, for {shot: n} in `image`
  struct Key {
    int code = 0;
    unsigned mods = 0;
  };
  std::map<std::string, Key> keys; // the accelerator's, everywhere. X11 only: Wayland has nothing for it

  explicit Data(Shell &s) : shell(s) {}

  // ---- keys that work everywhere ----

  static Display *x11() {
    GdkDisplay *const d = gdk_display_get_default();
    return GDK_IS_X11_DISPLAY(d) ? GDK_DISPLAY_XDISPLAY(d) : nullptr;
  }
  static bool accelerator(Display *x, const std::string &s, Key &k) {
    static const std::map<std::string, const char *> names{{"space", "space"}, {"tab", "Tab"}, {"capslock", "Caps_Lock"}, {"numlock", "Num_Lock"}, {"scrolllock", "Scroll_Lock"}, {"backspace", "BackSpace"}, {"delete", "Delete"}, {"insert", "Insert"},
      {"return", "Return"}, {"enter", "Return"}, {"up", "Up"}, {"down", "Down"}, {"left", "Left"}, {"right", "Right"}, {"home", "Home"}, {"end", "End"}, {"pageup", "Page_Up"}, {"pagedown", "Page_Down"}, {"escape", "Escape"}, {"esc", "Escape"},
      {"volumeup", "XF86AudioRaiseVolume"}, {"volumedown", "XF86AudioLowerVolume"}, {"volumemute", "XF86AudioMute"}, {"medianexttrack", "XF86AudioNext"}, {"mediaprevioustrack", "XF86AudioPrev"}, {"mediastop", "XF86AudioStop"}, {"mediaplaypause", "XF86AudioPlay"},
      {"printscreen", "Print"}, {"plus", "plus"}, {"numdec", "KP_Decimal"}, {"numadd", "KP_Add"}, {"numsub", "KP_Subtract"}, {"nummult", "KP_Multiply"}, {"numdiv", "KP_Divide"}};
    guint sym = GDK_KEY_VoidSymbol;
    for (size_t at = 0; at <= s.size();) {
      const size_t end = std::min(s.find('+', at), s.size());
      std::string n = s.substr(at, end - at);
      at = end + 1;
      for (char &c : n) c = char(g_ascii_tolower(c));
      if (n == "ctrl" || n == "control" || n == "commandorcontrol" || n == "cmdorctrl") { k.mods |= ControlMask; continue; }
      if (n == "alt" || n == "option") { k.mods |= Mod1Mask; continue; }
      if (n == "altgr") { k.mods |= Mod5Mask; continue; }
      if (n == "shift") { k.mods |= ShiftMask; continue; }
      if (n == "super" || n == "meta" || n == "command" || n == "cmd") { k.mods |= Mod4Mask; continue; }
      if (sym != GDK_KEY_VoidSymbol || n.empty()) return false;
      const auto x = names.find(n);
      if (x != names.end()) sym = gdk_keyval_from_name(x->second);
      else if (n.size() == 1) sym = gdk_unicode_to_keyval(guint(uint8_t(n[0])));
      else if (n[0] == 'f' && n.size() <= 3 && atoi(&n[1]) >= 1 && atoi(&n[1]) <= 24) sym = guint(GDK_KEY_F1 + atoi(&n[1]) - 1);
      else if (n.size() == 4 && n.rfind("num", 0) == 0 && g_ascii_isdigit(n[3])) sym = guint(GDK_KEY_KP_0 + (n[3] - '0'));
      if (sym == GDK_KEY_VoidSymbol) return false;
    }
    k.code = sym == GDK_KEY_VoidSymbol ? 0 : XKeysymToKeycode(x, sym);
    if (k.code && XkbKeycodeToKeysym(x, KeyCode(k.code), 0, 0) != sym && XkbKeycodeToKeysym(x, KeyCode(k.code), 0, 1) == sym) k.mods |= ShiftMask;
    return k.code != 0;
  }
  // Caps Lock and Num Lock are no part of it.
  static void eachLock(unsigned mods, const std::function<void(unsigned)> &fn) { for (const unsigned l : {0u, unsigned(LockMask), unsigned(Mod2Mask), unsigned(LockMask | Mod2Mask)}) fn(mods | l); }
  static GdkFilterReturn pressed(GdkXEvent *e, GdkEvent *, gpointer p) {
    const auto *const x = static_cast<XEvent *>(e);
    if (x->type != KeyPress) return GDK_FILTER_CONTINUE;
    auto *const d = static_cast<Data *>(p);
    for (const auto &[a, k] : d->keys) if (unsigned(k.code) == x->xkey.keycode && k.mods == (x->xkey.state & (ShiftMask | ControlMask | Mod1Mask | Mod4Mask | Mod5Mask))) return d->shell.event({{"e", "key"}, {"a", a}}), GDK_FILTER_REMOVE;
    return GDK_FILTER_CONTINUE;
  }
  bool key(const std::string &a) {
    Display *const x = x11();
    Key k;
    if (!x || keys.count(a) || !accelerator(x, a, k)) return false;
    gdk_x11_display_error_trap_push(gdk_display_get_default());
    eachLock(k.mods, [&](unsigned m) { XGrabKey(x, k.code, m, DefaultRootWindow(x), False, GrabModeAsync, GrabModeAsync); });
    if (gdk_x11_display_error_trap_pop(gdk_display_get_default())) return letGo(k), false; // another has it
    if (keys.empty()) gdk_window_add_filter(gdk_get_default_root_window(), pressed, this);
    return keys[a] = k, true;
  }
  static void letGo(const Key &k) {
    Display *const x = x11();
    gdk_x11_display_error_trap_push(gdk_display_get_default());
    eachLock(k.mods, [&](unsigned m) { XUngrabKey(x, k.code, m, DefaultRootWindow(x)); });
    gdk_x11_display_error_trap_pop_ignored(gdk_display_get_default());
  }
  void keyOff(const std::string &a) {
    const auto x = keys.find(a);
    if (x == keys.end()) return;
    letGo(x->second), keys.erase(x);
    if (keys.empty()) gdk_window_remove_filter(gdk_get_default_root_window(), pressed, this);
  }

  // ---- displays, theme ----

  Json displays() const {
    GdkDisplay *d = gdk_display_get_default();
    Json all = Json::List{};
    GdkMonitor *first = gdk_display_get_primary_monitor(d);
    const int n = gdk_display_get_n_monitors(d);
    for (int k = 0; k < n; k++) {
      GdkMonitor *m = gdk_display_get_monitor(d, k);
      GdkRectangle b, w;
      gdk_monitor_get_geometry(m, &b);
      gdk_monitor_get_workarea(m, &w);
      const int scale = gdk_monitor_get_scale_factor(m);
      const char *name = gdk_monitor_get_model(m), *maker = gdk_monitor_get_manufacturer(m);
      const std::string label = name ? name : maker ? maker : "";
      const auto rect = [](const GdkRectangle &r) { return Json{{"x", r.x}, {"y", r.y}, {"width", r.width}, {"height", r.height}}; };
      Json x{{"id", int(g_str_hash((label + std::to_string(k)).c_str()) & 0x7fffffff)}, {"label", label}, {"bounds", rect(b)}, {"workArea", rect(w)}, {"scaleFactor", scale}, {"rotation", 0},
             {"size", Json{{"width", b.width}, {"height", b.height}}}, {"workAreaSize", Json{{"width", w.width}, {"height", w.height}}}, {"native", rect({b.x * scale, b.y * scale, b.width * scale, b.height * scale})},
             {"internal", label.rfind("eDP", 0) == 0 || label.rfind("LVDS", 0) == 0}, {"displayFrequency", gdk_monitor_get_refresh_rate(m) / 1000.0}, {"primary", first ? m == first : k == 0},
             {"touchSupport", "unknown"}, {"monochrome", false}, {"colorDepth", 24}, {"depthPerComponent", 8}, {"colorSpace", "sRGB"}, {"detected", true}};
      all.push(x);
    }
    return all;
  }
  void displaysChanged() {
    if (soon) return;
    soon = g_timeout_add(150, [](gpointer p) -> gboolean { // a change comes as several
      auto *d = static_cast<Data *>(p);
      d->soon = 0;
      Json l = d->displays();
      if (l.list().empty()) return G_SOURCE_REMOVE; // between two
      std::string t = l.text();
      if (t != d->shown) d->shown = std::move(t), d->shell.event({{"e", "displays"}, {"list", l}});
      return G_SOURCE_REMOVE;
    }, this);
  }

  // org.freedesktop.appearance, which every desktop's settings portal has.
  Json portal(const char *key) const {
    if (!bus) return {};
    const Var r(g_dbus_connection_call_sync(bus.get(), "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop", "org.freedesktop.portal.Settings", "Read", g_variant_new("(ss)", "org.freedesktop.appearance", key), G_VARIANT_TYPE("(v)"), G_DBUS_CALL_FLAGS_NONE, 1000, nullptr, nullptr));
    if (!r) return {};
    Var v(g_variant_get_child_value(r.get(), 0));
    while (g_variant_is_of_type(v.get(), G_VARIANT_TYPE_VARIANT)) v.reset(g_variant_get_variant(v.get()));
    if (g_variant_is_of_type(v.get(), G_VARIANT_TYPE_UINT32)) return int(g_variant_get_uint32(v.get()));
    double c[3];
    if (!g_variant_is_of_type(v.get(), G_VARIANT_TYPE("(ddd)"))) return {};
    g_variant_get(v.get(), "(ddd)", &c[0], &c[1], &c[2]);
    char s[16];
    if (c[0] < 0 || c[0] > 1 || c[1] < 0 || c[1] > 1 || c[2] < 0 || c[2] > 1) return {}; // none set
    snprintf(s, sizeof s, "%02x%02x%02xff", int(c[0] * 255 + .5), int(c[1] * 255 + .5), int(c[2] * 255 + .5));
    return s;
  }
  Json theme() const {
    const Json scheme = portal("color-scheme"), accent = portal("accent-color");
    bool dark = scheme.i() == 1;
    if (!scheme) {
      gboolean prefer = FALSE;
      char *name = nullptr;
      g_object_get(gtk_settings_get_default(), "gtk-application-prefer-dark-theme", &prefer, "gtk-theme-name", &name, nullptr);
      const std::string t = text(name);
      dark = prefer || t.find("dark") != std::string::npos || t.find("Dark") != std::string::npos;
    }
    return {{"dark", dark}, {"accent", accent.s()}};
  }

  // ---- the clipboard ----

  Json clip(const Json &m) const {
    GtkClipboard *c = gtk_clipboard_get(m["sel"] ? GDK_SELECTION_PRIMARY : GDK_SELECTION_CLIPBOARD);
    const std::string &what = m["what"].s();
    if (what == "text") return text(gtk_clipboard_wait_for_text(c));
    if (what == "image") {
      const Ref<GdkPixbuf> p(gtk_clipboard_wait_for_image(c));
      return p ? Json([&] { const std::string b = png(p.get()); return to64(b.data(), b.size()); }()) : Json();
    }
    if (what == "formats") {
      GdkAtom *t = nullptr;
      gint n = 0;
      Json l = Json::List{};
      if (!gtk_clipboard_wait_for_targets(c, &t, &n)) return l;
      const std::unique_ptr<GdkAtom, Free> own(t);
      bool plain = false;
      for (int k = 0; k < n; k++) {
        const std::string name = text(gdk_atom_name(t[k]));
        if (name.find('/') != std::string::npos) {
          plain |= name == "text/plain";
          if (name != "text/plain;charset=utf-8") l.push(name);
        } else if (name == "UTF8_STRING" || name == "STRING") plain ? void() : (plain = true, l.push("text/plain"));
        else if (name.find("GNOME") != std::string::npos || name.find("copied-files") != std::string::npos || name.rfind("application", 0) == 0 || name.rfind("x-", 0) == 0) l.push(name); // x-kde-passwordManagerHint
      }
      return l;
    }
    if (what == "html" || what == "data") {
      const std::string f = what == "html" ? "text/html" : m["format"].s();
      // Only what's there: some programs hand over what they have, whatever they're asked for.
      GdkAtom *t = nullptr;
      gint count = 0;
      const GdkAtom want = gdk_atom_intern(f.c_str(), FALSE);
      if (!gtk_clipboard_wait_for_targets(c, &t, &count)) return "";
      const std::unique_ptr<GdkAtom, Free> own(t);
      if (std::find(t, t + count, want) == t + count) return "";
      GtkSelectionData *d = gtk_clipboard_wait_for_contents(c, want);
      if (!d) return "";
      gint n = 0;
      const guchar *b = gtk_selection_data_get_data_with_length(d, &n);
      const std::string s(reinterpret_cast<const char *>(b), size_t(std::max(0, n)));
      gtk_selection_data_free(d);
      return what == "html" ? Json(s) : Json(to64(s.data(), s.size()));
    }
    if (what == "clear") return gtk_clipboard_clear(c), Json();
    if (what == "write") write(c, m);
    return {};
  }
  // Several kinds of the same thing at once; ours until something else is copied, then freed.
  struct Held {
    std::string text;
    std::vector<std::pair<std::string, std::string>> data;
    Ref<GdkPixbuf> image;
  };
  static void write(GtkClipboard *c, const Json &m) {
    auto h = std::make_unique<Held>();
    h->text = m["text"].s(), h->image = picture(un64(m["image"].s()));
    if (m["html"]) h->data.emplace_back("text/html", m["html"].s());
    for (const Json &d : m["data"].list()) h->data.emplace_back(d.at(0).s(), un64(d.at(1).s()));
    GtkTargetList *l = gtk_target_list_new(nullptr, 0);
    if (m["text"].kind() == Json::String) gtk_target_list_add_text_targets(l, 1);
    if (h->image) gtk_target_list_add_image_targets(l, 2, TRUE);
    for (size_t k = 0; k < h->data.size(); k++) gtk_target_list_add(l, gdk_atom_intern(h->data[k].first.c_str(), FALSE), 0, guint(10 + k));
    gint n = 0;
    GtkTargetEntry *t = gtk_target_table_new_from_list(l, &n);
    if (n && gtk_clipboard_set_with_data(c, t, guint(n), [](GtkClipboard *, GtkSelectionData *d, guint info, gpointer p) {
          const Held &x = *static_cast<Held *>(p);
          if (info == 1) gtk_selection_data_set_text(d, x.text.c_str(), int(x.text.size()));
          else if (info == 2) gtk_selection_data_set_pixbuf(d, x.image.get());
          else if (info - 10 < x.data.size()) {
            const std::string &b = x.data[info - 10].second;
            gtk_selection_data_set(d, gtk_selection_data_get_target(d), 8, reinterpret_cast<const guchar *>(b.data()), int(b.size()));
          }
        }, [](GtkClipboard *, gpointer p) { delete static_cast<Held *>(p); }, h.get())) {
      h.release();
      gtk_clipboard_set_can_store(c, nullptr, 0); // stays when TwinDesk ends
    }
    gtk_target_table_free(t, n);
    gtk_target_list_unref(l);
  }

  // ---- pictures ----

  // A picture of each display, in their order; they stay here, as `image` with {shot: its number}, until `off`. X11 alone.
  Json shoot(bool off) {
    shots.clear();
    Json l = Json::List{};
    GdkDisplay *d = gdk_display_get_default();
    if (off || !GDK_IS_X11_DISPLAY(d)) return l;
    GdkWindow *root = gdk_get_default_root_window();
    for (int k = 0; k < gdk_display_get_n_monitors(d); k++) {
      GdkRectangle b;
      gdk_monitor_get_geometry(gdk_display_get_monitor(d, k), &b);
      const std::shared_ptr<GdkPixbuf> p(gdk_pixbuf_get_from_window(root, b.x, b.y, b.width, b.height), [](GdkPixbuf *x) { if (x) g_object_unref(x); });
      shots.push_back(p);
      l.push(Json{{"w", p ? gdk_pixbuf_get_width(p.get()) : 0}, {"h", p ? gdk_pixbuf_get_height(p.get()) : 0}});
    }
    return l;
  }
  static Json image(const Json &m, const std::shared_ptr<GdkPixbuf> &shot = nullptr) {
    Ref<GdkPixbuf> p;
    if (shot) p.reset(GDK_PIXBUF(g_object_ref(shot.get())));
    else if (m["raw"]) {
      std::string b = un64(m["raw"].s());
      const int w = m["w"].i(), h = m["h"].i();
      if (w < 1 || h < 1 || b.size() < size_t(w) * size_t(h) * 4) return {};
      for (size_t k = 0; k + 3 < b.size(); k += 4) std::swap(b[k], b[k + 2]);
      const Bytes g(g_bytes_new(b.data(), b.size()));
      p.reset(gdk_pixbuf_new_from_bytes(g.get(), GDK_COLORSPACE_RGB, TRUE, 8, w, h, w * 4));
    } else if (m["path"]) p.reset(gdk_pixbuf_new_from_file(m["path"].c(), nullptr));
    else p = picture(un64(m["data"].s()));
    if (!p) return {};
    for (const Json &o : m["ops"].list()) {
      if (const Json &r = o["resize"]) p.reset(gdk_pixbuf_scale_simple(p.get(), r.at(0).i(), r.at(1).i(), GDK_INTERP_BILINEAR));
      else if (const Json &c = o["crop"]) {
        const int pw = gdk_pixbuf_get_width(p.get()), ph = gdk_pixbuf_get_height(p.get()), x = c.at(0).i(), y = c.at(1).i(), w = std::min(pw - x, c.at(2).i()), h = std::min(ph - y, c.at(3).i());
        if (x < 0 || y < 0 || w < 1 || h < 1) return {};
        const Ref<GdkPixbuf> part(gdk_pixbuf_new_subpixbuf(p.get(), x, y, w, h));
        p.reset(gdk_pixbuf_copy(part.get()));
      }
      if (!p) return {};
    }
    const std::string &out = m["out"].s();
    if (out == "size") return {{"w", gdk_pixbuf_get_width(p.get())}, {"h", gdk_pixbuf_get_height(p.get())}};
    std::string b;
    if (out == "png") b = png(p.get());
    else if (out == "jpeg") b = encoded(p.get(), "jpeg", m["quality"].i(80));
    else {
      const Ref<GdkPixbuf> a(gdk_pixbuf_add_alpha(p.get(), FALSE, 0, 0, 0));
      const int w = gdk_pixbuf_get_width(a.get()), h = gdk_pixbuf_get_height(a.get()), stride = gdk_pixbuf_get_rowstride(a.get());
      const guchar *px = gdk_pixbuf_read_pixels(a.get());
      b.resize(size_t(w) * size_t(h) * 4);
      for (int y = 0; y < h; y++)
        for (int x = 0; x < w; x++) {
          const guchar *s = px + y * stride + x * 4;
          char *t = &b[(size_t(y) * size_t(w) + size_t(x)) * 4];
          t[0] = char(s[2]), t[1] = char(s[1]), t[2] = char(s[0]), t[3] = char(s[3]);
        }
    }
    return to64(b.data(), b.size());
  }

  // ---- notifications ----

  void note(const Json &m) {
    if (!bus) return shell.event({{"e", "note"}, {"id", m["id"]}, {"what", "failed"}, {"why", "no desktop session"}});
    const int id = m["id"].i();
    GVariantBuilder actions, hints;
    g_variant_builder_init(&actions, G_VARIANT_TYPE("as"));
    g_variant_builder_add(&actions, "s", "default"), g_variant_builder_add(&actions, "s", "");
    int n = 0;
    for (const Json &a : m["actions"].list()) g_variant_builder_add(&actions, "s", ("a" + std::to_string(n++)).c_str()), g_variant_builder_add(&actions, "s", a.c());
    if (m["reply"]) g_variant_builder_add(&actions, "s", "inline-reply"), g_variant_builder_add(&actions, "s", "Reply");
    g_variant_builder_init(&hints, G_VARIANT_TYPE("a{sv}"));
    g_variant_builder_add(&hints, "{sv}", "desktop-entry", g_variant_new_string("twindesk"));
    if (m["silent"]) g_variant_builder_add(&hints, "{sv}", "suppress-sound", g_variant_new_boolean(TRUE));
    if (m["urgency"]) g_variant_builder_add(&hints, "{sv}", "urgency", g_variant_new_byte(m["urgency"].s() == "critical" ? 2 : m["urgency"].s() == "low" ? 0 : 1));
    if (const Ref<GdkPixbuf> p = picture(un64(m["icon"].s()))) {
      const Ref<GdkPixbuf> a(gdk_pixbuf_add_alpha(p.get(), FALSE, 0, 0, 0));
      const guchar *px = gdk_pixbuf_read_pixels(a.get());
      g_variant_builder_add(&hints, "{sv}", "image-data", g_variant_new("(iiibii@ay)", gdk_pixbuf_get_width(a.get()), gdk_pixbuf_get_height(a.get()), gdk_pixbuf_get_rowstride(a.get()), TRUE, 8, 4, g_variant_new_fixed_array(G_VARIANT_TYPE_BYTE, px, gdk_pixbuf_get_byte_length(a.get()), 1)));
    }
    const auto was = numbers.find(id);
    GVariant *args = g_variant_new("(susssasa{sv}i)", shell.name.c_str(), was == numbers.end() ? 0 : was->second, "twindesk", m["title"].c(), text(g_markup_escape_text(m["body"].c(), -1)).c_str(), &actions, &hints, m["stay"] ? 0 : -1);
    g_dbus_connection_call(bus.get(), "org.freedesktop.Notifications", "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "Notify", args, G_VARIANT_TYPE("(u)"), G_DBUS_CALL_FLAGS_NONE, 5000, nullptr, Reply::done,
                           new Reply{&shell, id, [this, id](GObject *o, GAsyncResult *r) {
                             Fail e;
                             const Var v(g_dbus_connection_call_finish(G_DBUS_CONNECTION(o), r, &e.e));
                             if (!v) return shell.event({{"e", "note"}, {"id", id}, {"what", "failed"}, {"why", e.why()}});
                             guint32 number;
                             g_variant_get(v.get(), "(u)", &number);
                             notes[number] = id, numbers[id] = number;
                             shell.event({{"e", "note"}, {"id", id}, {"what", "show"}});
                           }});
  }
  void noteSaid(const char *signal, GVariant *v) {
    guint32 number;
    Var first(g_variant_get_child_value(v, 0));
    number = g_variant_get_uint32(first.get());
    const auto x = notes.find(number);
    if (x == notes.end()) return;
    const int id = x->second;
    const std::string_view s(signal);
    if (s == "NotificationClosed") notes.erase(x), numbers.erase(id), shell.event({{"e", "note"}, {"id", id}, {"what", "close"}});
    else {
      const Var second(g_variant_get_child_value(v, 1));
      const std::string a = g_variant_get_string(second.get(), nullptr);
      if (s == "NotificationReplied") shell.event({{"e", "note"}, {"id", id}, {"what", "reply"}, {"text", a}});
      else if (a == "default") shell.event({{"e", "note"}, {"id", id}, {"what", "click"}});
      else if (a[0] == 'a') shell.event({{"e", "note"}, {"id", id}, {"what", "action"}, {"index", atoi(a.c_str() + 1)}});
    }
  }

  // ---- dialogs ----

  void dialog(const Json &m) {
    const std::string &kind = m["kind"].s();
    bool folder = false, many = false, files = false;
    for (const Json &p : m["props"].list()) folder |= p.s() == "openDirectory", many |= p.s() == "multiSelections", files |= p.s() == "openFile";
    const GtkFileChooserAction a = kind == "save" ? GTK_FILE_CHOOSER_ACTION_SAVE : folder && !files ? GTK_FILE_CHOOSER_ACTION_SELECT_FOLDER : GTK_FILE_CHOOSER_ACTION_OPEN;
    GtkFileChooserNative *d = gtk_file_chooser_native_new(m["title"] ? m["title"].c() : nullptr, shell.gtk(m["win"]), a, m["button"] ? m["button"].c() : nullptr, nullptr);
    GtkFileChooser *f = GTK_FILE_CHOOSER(d);
    gtk_file_chooser_set_select_multiple(f, many);
    if (kind == "save") gtk_file_chooser_set_do_overwrite_confirmation(f, TRUE);
    if (const std::string &at = m["at"].s(); !at.empty()) {
      if (g_file_test(at.c_str(), G_FILE_TEST_IS_DIR)) gtk_file_chooser_set_current_folder(f, at.c_str());
      else {
        const std::string dir = text(g_path_get_dirname(at.c_str())), base = text(g_path_get_basename(at.c_str()));
        if (at[0] == '/') gtk_file_chooser_set_current_folder(f, dir.c_str());
        if (kind == "save") gtk_file_chooser_set_current_name(f, base.c_str());
      }
    }
    for (const Json &x : m["filters"].list()) {
      GtkFileFilter *t = gtk_file_filter_new();
      gtk_file_filter_set_name(t, x["name"].c());
      for (const Json &e : x["extensions"].list()) gtk_file_filter_add_pattern(t, e.s() == "*" ? "*" : ("*." + e.s()).c_str());
      gtk_file_chooser_add_filter(f, t);
    }
    connect(d, "response", [](GtkNativeDialog *d, int r, gpointer p) {
      const std::unique_ptr<Reply> self(static_cast<Reply *>(p));
      Json l = Json::List{};
      if (r == GTK_RESPONSE_ACCEPT) {
        GSList *names = gtk_file_chooser_get_filenames(GTK_FILE_CHOOSER(d));
        for (GSList *n = names; n; n = n->next) l.push(static_cast<const char *>(n->data));
        g_slist_free_full(names, g_free);
      }
      self->shell->engine->result(self->id, l);
      g_object_unref(d);
    }, new Reply{&shell, m["i"], {}});
    gtk_native_dialog_show(GTK_NATIVE_DIALOG(d));
  }
  void message(const Json &m) {
    const std::string &t = m["type"].s();
    GtkWidget *d = gtk_message_dialog_new(shell.gtk(m["win"]), GTK_DIALOG_MODAL, t == "error" ? GTK_MESSAGE_ERROR : t == "warning" ? GTK_MESSAGE_WARNING : t == "question" ? GTK_MESSAGE_QUESTION : GTK_MESSAGE_INFO, GTK_BUTTONS_NONE, "%s", m["message"].c());
    gtk_window_set_title(GTK_WINDOW(d), m["title"] ? m["title"].c() : shell.name.c_str());
    if (m["detail"]) gtk_message_dialog_format_secondary_text(GTK_MESSAGE_DIALOG(d), "%s", m["detail"].c());
    int n = 0;
    for (const Json &b : m["buttons"].list()) gtk_dialog_add_button(GTK_DIALOG(d), b.c(), n++);
    gtk_dialog_set_default_response(GTK_DIALOG(d), m["def"].i());
    if (m["check"]) {
      GtkWidget *c = gtk_check_button_new_with_label(m["check"].c());
      gtk_toggle_button_set_active(GTK_TOGGLE_BUTTON(c), bool(m["checked"]));
      gtk_container_add(GTK_CONTAINER(gtk_message_dialog_get_message_area(GTK_MESSAGE_DIALOG(d))), c);
      gtk_widget_show(c);
      g_object_set_data(G_OBJECT(d), "check", c);
    }
    const int cancel = m["cancel"].i(-1) >= 0 ? m["cancel"].i() : n == 1 ? 0 : n - 1;
    g_object_set_data(G_OBJECT(d), "cancel", GINT_TO_POINTER(cancel));
    connect(d, "response", [](GtkDialog *d, int r, gpointer p) {
      const std::unique_ptr<Reply> self(static_cast<Reply *>(p));
      auto *c = static_cast<GtkToggleButton *>(g_object_get_data(G_OBJECT(d), "check"));
      self->shell->engine->result(self->id, Json{{"button", r >= 0 ? r : GPOINTER_TO_INT(g_object_get_data(G_OBJECT(d), "cancel"))}, {"checked", c && gtk_toggle_button_get_active(c)}});
      gtk_widget_destroy(GTK_WIDGET(d));
    }, new Reply{&shell, m["i"], {}});
    gtk_window_present(GTK_WINDOW(d));
  }

  // ---- one TwinDesk ----

  // The kernel frees the name when we end, however that was.
  static sockaddr_un address(const std::string &name, socklen_t &len) {
    sockaddr_un a{};
    a.sun_family = AF_UNIX;
    const std::string s = "twindesk-" + std::to_string(getuid()) + "-" + text(g_compute_checksum_for_string(G_CHECKSUM_SHA256, name.c_str(), -1)).substr(0, 32);
    memcpy(a.sun_path + 1, s.data(), s.size());
    len = socklen_t(offsetof(sockaddr_un, sun_path) + 1 + s.size());
    return a;
  }
  bool only(const Json &m) {
    if (lock >= 0) return true;
    socklen_t len;
    const sockaddr_un a = address(m["name"].s(), len);
    const int s = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (s < 0) return true;
    if (!bind(s, reinterpret_cast<const sockaddr *>(&a), len) && !listen(s, 8)) {
      lock = s;
      lockWatch = g_unix_fd_add(s, G_IO_IN, [](int fd, GIOCondition, gpointer p) -> gboolean {
        const int c = accept4(fd, nullptr, nullptr, SOCK_CLOEXEC);
        if (c < 0) return G_SOURCE_CONTINUE;
        ucred who{};
        socklen_t n = sizeof who;
        std::string b;
        timeval t{1, 0}; // a stuck one doesn't hold us
        setsockopt(c, SOL_SOCKET, SO_RCVTIMEO, &t, sizeof t);
        if (!getsockopt(c, SOL_SOCKET, SO_PEERCRED, &who, &n) && who.uid == getuid()) {
          char part[4096];
          for (ssize_t got; b.size() < 1 << 20 && (got = read(c, part, sizeof part)) > 0;) b.append(part, size_t(got));
        }
        close(c);
        Json m;
        if (Json::parse(b, m)) static_cast<Data *>(p)->shell.event({{"e", "second"}, {"argv", m["argv"]}, {"cwd", m["cwd"]}, {"data", m["data"]}});
        return G_SOURCE_CONTINUE;
      }, this);
      return true;
    }
    if (!connect_(s, a, len)) {
      const std::string t = m.text();
      for (size_t at = 0; at < t.size();) {
        const ssize_t n = ::write(s, t.data() + at, t.size() - at);
        if (n <= 0) break;
        at += size_t(n);
      }
    }
    close(s);
    return false;
  }
  static int connect_(int s, const sockaddr_un &a, socklen_t len) { return ::connect(s, reinterpret_cast<const sockaddr *>(&a), len); }
  void unlock() {
    if (lockWatch) g_source_remove(lockWatch), lockWatch = 0;
    if (lock >= 0) close(lock), lock = -1;
  }

  // ---- power ----

  double idle() const {
    GdkDisplay *d = gdk_display_get_default();
    if (GDK_IS_X11_DISPLAY(d)) {
      XScreenSaverInfo i{};
      if (XScreenSaverQueryInfo(gdk_x11_display_get_xdisplay(d), gdk_x11_get_default_root_xwindow(), &i)) return double(i.idle) / 1000;
    }
    if (!bus) return 0;
    const Var v(g_dbus_connection_call_sync(bus.get(), "org.gnome.Mutter.IdleMonitor", "/org/gnome/Mutter/IdleMonitor/Core", "org.gnome.Mutter.IdleMonitor", "GetIdletime", nullptr, G_VARIANT_TYPE("(t)"), G_DBUS_CALL_FLAGS_NONE, 500, nullptr, nullptr));
    guint64 ms = 0;
    if (v) g_variant_get(v.get(), "(t)", &ms);
    return double(ms) / 1000;
  }
  void stayAwake(const Json &m) {
    const int id = m["id"].i();
    if (m["off"]) {
      if (const auto x = awake.find(id); x != awake.end()) close(x->second), awake.erase(x);
      return;
    }
    if (!sys) return;
    GUnixFDList *l = nullptr;
    const char *what = m["type"].s() == "prevent-display-sleep" ? "idle:sleep" : "sleep";
    const Var v(g_dbus_connection_call_with_unix_fd_list_sync(sys.get(), "org.freedesktop.login1", "/org/freedesktop/login1", "org.freedesktop.login1.Manager", "Inhibit", g_variant_new("(ssss)", what, shell.name.c_str(), "In use", "block"), G_VARIANT_TYPE("(h)"), G_DBUS_CALL_FLAGS_NONE, 1000, nullptr, &l, nullptr, nullptr));
    const Ref<GUnixFDList> own(l);
    if (!v || !l) return;
    const int fd = g_unix_fd_list_get(l, 0, nullptr);
    if (fd >= 0) awake[id] = fd;
  }

  // ---- the keyring ----

  // Chromium's passwords for os_crypt: Electron's own is one of them, ours (made if none) the first.
  Json secrets(bool make) const {
    Json l = Json::List{};
    static const SecretSchema kOurs{"chrome_libsecret_os_crypt_password_v2", SECRET_SCHEMA_DONT_MATCH_NAME, {{"application", SECRET_SCHEMA_ATTRIBUTE_STRING}, {nullptr, SecretSchemaAttributeType(0)}}, 0, 0, 0, 0, 0, 0, 0, 0};
    const auto mine = [&]() -> std::string {
      char *p = secret_password_lookup_sync(&kOurs, nullptr, nullptr, "application", shell.name.c_str(), nullptr);
      const std::string s = p ? p : "";
      if (p) secret_password_free(p);
      return s;
    };
    std::string first = mine();
    if (first.empty() && make) {
      guint32 r[4];
      if (getentropy(r, sizeof r) == 0 && secret_password_store_sync(&kOurs, SECRET_COLLECTION_DEFAULT, (shell.name + " Safe Storage").c_str(), to64(r, sizeof r).c_str(), nullptr, nullptr, "application", shell.name.c_str(), nullptr)) first = mine();
    }
    if (!first.empty()) l.push(first);
    for (const char *other : {"macshare-linux", "twindesk", "TwinDesk", "chromium", "Electron"}) { // the names Electron may have used
      if (shell.name == other) continue;
      char *p = secret_password_lookup_sync(&kOurs, nullptr, nullptr, "application", other, nullptr);
      if (p) l.push(p), secret_password_free(p);
    }
    return l;
  }

  // ---- processes ----

  static Json procs() {
    std::map<int, std::vector<int>> children;
    std::map<int, std::pair<std::string, std::pair<double, double>>> info;
    GDir *d = g_dir_open("/proc", 0, nullptr);
    if (!d) return {};
    const double tick = double(sysconf(_SC_CLK_TCK)), page = double(sysconf(_SC_PAGESIZE)) / 1024;
    while (const char *n = g_dir_read_name(d)) {
      const int pid = atoi(n);
      char *b = nullptr;
      if (!pid || !g_file_get_contents(("/proc/" + std::string(n) + "/stat").c_str(), &b, nullptr, nullptr)) continue;
      const std::string s = text(b);
      const size_t open = s.find('('), end = s.rfind(')');
      int parent = 0;
      unsigned long user = 0, system = 0;
      long rss = 0;
      if (end == std::string::npos || sscanf(s.c_str() + end + 1, " %*c %d %*d %*d %*d %*d %*u %*u %*u %*u %*u %lu %lu %*d %*d %*d %*d %*d %*d %*u %*u %ld", &parent, &user, &system, &rss) != 4) continue;
      children[parent].push_back(pid);
      info[pid] = {s.substr(open + 1, end - open - 1), {double(user + system) / tick, double(rss) * page}};
    }
    g_dir_close(d);
    Json l = Json::List{};
    std::vector<int> next{getpid()};
    while (!next.empty()) {
      const int pid = next.back();
      next.pop_back();
      const auto &x = info[pid];
      l.push(Json{{"pid", pid}, {"name", x.first}, {"type", x.first.rfind("WebKitWeb", 0) == 0 ? "Tab" : x.first.rfind("WebKit", 0) == 0 ? "Utility" : pid == getpid() ? "GPU" : "Utility"}, {"cpu", x.second.first}, {"kb", x.second.second}});
      // The engine's children are helpers, not web views.
      if (pid == getpid()) for (int c : children[pid]) next.push_back(c);
    }
    return l;
  }
};

// ---- menus ----

GtkWidget *System::menu(const Json &items, std::function<void(int)> picked) {
  GtkWidget *menu = gtk_menu_new();
  auto shared = std::make_shared<std::function<void(int)>>(std::move(picked));
  std::function<void(GtkWidget *, const Json &)> fill = [&](GtkWidget *to, const Json &l) {
    GSList *group = nullptr;
    for (const Json &i : l.list()) {
      const std::string &type = i["type"].s();
      std::string label = i["label"].s();
      for (size_t at = 0; (at = label.find('_', at)) != std::string::npos; at += 2) label.insert(at, 1, '_');
      for (size_t at = 0; (at = label.find('&', at)) != std::string::npos; at++) label[at + 1] == '&' ? (void)label.erase(at, 1) : (void)(label[at] = '_');
      GtkWidget *w = type == "separator" ? gtk_separator_menu_item_new() : type == "checkbox" ? gtk_check_menu_item_new_with_mnemonic(label.c_str()) : type == "radio" ? gtk_radio_menu_item_new_with_mnemonic(group, label.c_str()) : nullptr;
      if (type == "radio") group = gtk_radio_menu_item_get_group(GTK_RADIO_MENU_ITEM(w));
      else group = nullptr;
      if (!w) {
        const Ref<GdkPixbuf> p = picture(un64(i["icon"].s()));
        G_GNUC_BEGIN_IGNORE_DEPRECATIONS
        if (p) {
          w = gtk_image_menu_item_new_with_mnemonic(label.c_str());
          gtk_image_menu_item_set_image(GTK_IMAGE_MENU_ITEM(w), gtk_image_new_from_pixbuf(p.get()));
          gtk_image_menu_item_set_always_show_image(GTK_IMAGE_MENU_ITEM(w), TRUE);
        } else w = gtk_menu_item_new_with_mnemonic(label.c_str());
        G_GNUC_END_IGNORE_DEPRECATIONS
      }
      if (GTK_IS_CHECK_MENU_ITEM(w)) gtk_check_menu_item_set_active(GTK_CHECK_MENU_ITEM(w), bool(i["checked"]));
      gtk_widget_set_sensitive(w, bool(i["enabled"]));
      if (type == "submenu") {
        GtkWidget *sub = gtk_menu_new();
        fill(sub, i["items"]);
        gtk_menu_item_set_submenu(GTK_MENU_ITEM(w), sub);
      } else if (type != "separator") {
        struct Pick {
          std::shared_ptr<std::function<void(int)>> fn;
          int id;
        };
        g_signal_connect_data(w, "activate", G_CALLBACK(+[](GtkMenuItem *, gpointer p) {
                                const auto *x = static_cast<Pick *>(p);
                                (*x->fn)(x->id);
                              }),
                              new Pick{shared, i["id"].i()}, [](gpointer p, GClosure *) { delete static_cast<Pick *>(p); }, GConnectFlags(0));
      }
      gtk_menu_shell_append(GTK_MENU_SHELL(to), w);
    }
  };
  fill(menu, items);
  gtk_widget_show_all(menu);
  return menu;
}

System::System(Shell &s, bool pages) : d_(std::make_unique<Data>(s)) {
  Data *d = d_.get();
  if (pages) return;
  d->bus.reset(g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, nullptr));
  d->sys.reset(g_bus_get_sync(G_BUS_TYPE_SYSTEM, nullptr, nullptr));
  const auto hear = [d](GDBusConnection *c, const char *from, const char *face, const char *what, GDBusSignalCallback fn) {
    if (c) d->heard.emplace_back(c, g_dbus_connection_signal_subscribe(c, from, face, what, nullptr, nullptr, G_DBUS_SIGNAL_FLAGS_NONE, fn, d, nullptr));
  };
  hear(d->bus.get(), nullptr, "org.freedesktop.Notifications", nullptr, [](GDBusConnection *, const char *, const char *, const char *, const char *signal, GVariant *v, gpointer p) { if (g_variant_n_children(v) == 2 && std::string_view(signal) != "ActivationToken") static_cast<Data *>(p)->noteSaid(signal, v); });
  hear(d->bus.get(), nullptr, "org.freedesktop.portal.Settings", "SettingChanged", [](GDBusConnection *, const char *, const char *, const char *, const char *, GVariant *v, gpointer p) {
    const Var area(g_variant_get_child_value(v, 0));
    if (std::string_view(g_variant_get_string(area.get(), nullptr)) != "org.freedesktop.appearance") return;
    Json m = static_cast<Data *>(p)->theme();
    m.set("e", "theme");
    static_cast<Data *>(p)->shell.event(m);
  });
  hear(d->sys.get(), "org.freedesktop.login1", "org.freedesktop.login1.Manager", "PrepareForSleep", [](GDBusConnection *, const char *, const char *, const char *, const char *, GVariant *v, gpointer p) {
    gboolean on;
    g_variant_get(v, "(b)", &on);
    static_cast<Data *>(p)->shell.event({{"e", "power"}, {"what", on ? "suspend" : "resume"}});
  });
  for (const char *face : {"org.freedesktop.ScreenSaver", "org.gnome.ScreenSaver"})
    hear(d->bus.get(), nullptr, face, "ActiveChanged", [](GDBusConnection *, const char *, const char *, const char *, const char *, GVariant *v, gpointer p) {
      gboolean on;
      g_variant_get(v, "(b)", &on);
      static_cast<Data *>(p)->shell.event({{"e", "power"}, {"what", on ? "lock-screen" : "unlock-screen"}});
    });
  GdkScreen *screen = gdk_screen_get_default();
  connect(screen, "monitors-changed", [](GdkScreen *, gpointer p) { static_cast<Data *>(p)->displaysChanged(); }, d);
  connect(screen, "size-changed", [](GdkScreen *, gpointer p) { static_cast<Data *>(p)->displaysChanged(); }, d);
}

System::~System() {
  g_signal_handlers_disconnect_by_data(gdk_screen_get_default(), d_.get());
  for (auto &[c, n] : d_->heard) g_dbus_connection_signal_unsubscribe(c, n);
  if (d_->soon) g_source_remove(d_->soon);
  if (d_->popup) gtk_widget_destroy(d_->popup), g_object_unref(d_->popup);
  for (auto &x : d_->awake) close(x.second);
  while (!d_->keys.empty()) d_->keyOff(d_->keys.begin()->first);
  d_->unlock();
}

bool System::on(const std::string &op, const Json &m, Json &out, bool &answered) {
  Data &d = *d_;
  Shell &shell = d.shell;
  if (op == "hello") {
    shell.name = m["name"].s();
    g_set_application_name(shell.name.c_str());
    out = d.theme();
    out.set("pid", int(getpid()));
    out.set("displays", d.displays());
    d.shown = out["displays"].text();
    const char *const *l = g_get_language_names();
    std::string name = l && l[0] && std::string_view(l[0]) != "C" ? l[0] : "en-US";
    name = name.substr(0, name.find_first_of(".@"));
    std::replace(name.begin(), name.end(), '_', '-');
    out.set("locale", name);
  } else if (op == "cursor") {
    int x = 0, y = 0;
    gdk_device_get_position(gdk_seat_get_pointer(gdk_display_get_default_seat(gdk_display_get_default())), nullptr, &x, &y);
    out = Json{{"x", x}, {"y", y}};
  } else if (op == "clip") out = d.clip(m);
  else if (op == "shots") out = d.shoot(m["off"].yes());
  else if (op == "image" && m["shot"]) { // a whole screen: away from here
    const size_t n = size_t(m["shot"].i() - 1);
    if (n >= d.shots.size() || !d.shots[n]) return true;
    answered = true;
    std::thread([&shell, m, p = d.shots[n]] {
      g_idle_add_full(G_PRIORITY_DEFAULT, [](gpointer f) -> gboolean { return (*static_cast<std::function<void()> *>(f))(), G_SOURCE_REMOVE; },
        new std::function<void()>([&shell, i = m["i"], v = Data::image(m, p)] { shell.engine->result(i, v); }), [](gpointer f) { delete static_cast<std::function<void()> *>(f); });
    }).detach();
  } else if (op == "image") out = Data::image(m);
  else if (op == "thumb" || op == "icon") {
    Json x{{"path", m["path"]}, {"out", "png"}};
    if (op == "thumb") { // a big picture takes a while: away from here
      answered = true;
      std::thread([&shell, i = m["i"], path = m["path"].s(), w = m["w"].i(), h = m["h"].i()] {
        const Ref<GdkPixbuf> p(gdk_pixbuf_new_from_file_at_scale(path.c_str(), w, h, TRUE, nullptr));
        const std::string b = p ? png(p.get()) : "", o = to64(b.data(), b.size());
        g_idle_add_full(G_PRIORITY_DEFAULT, [](gpointer p) -> gboolean { return (*static_cast<std::function<void()> *>(p))(), G_SOURCE_REMOVE; },
          new std::function<void()>([&shell, i, o] { o.empty() ? shell.engine->failed(i, "no picture") : shell.engine->result(i, o); }), [](gpointer p) { delete static_cast<std::function<void()> *>(p); });
      }).detach();
      return true;
    } else {
      const Ref<GFile> f(g_file_new_for_path(m["path"].c()));
      const Ref<GFileInfo> i(g_file_query_info(f.get(), "standard::icon", G_FILE_QUERY_INFO_NONE, nullptr, nullptr));
      GIcon *g = i ? g_file_info_get_icon(i.get()) : nullptr;
      GtkIconInfo *found = g ? gtk_icon_theme_lookup_by_gicon(gtk_icon_theme_get_default(), g, 32, GTK_ICON_LOOKUP_FORCE_SIZE) : nullptr;
      const Ref<GdkPixbuf> p(found ? gtk_icon_info_load_icon(found, nullptr) : nullptr);
      if (found) g_object_unref(found);
      const std::string b = p ? png(p.get()) : "";
      if (p) return out = to64(b.data(), b.size()), true;
    }
    answered = true;
    shell.engine->failed(m["i"], "no picture");
  } else if (op == "idle") out = d.idle();
  else if (op == "procs") out = Data::procs();
  else if (op == "secrets") out = d.secrets(bool(m["make"]));
  else if (op == "battery") {
    if (d.sys) {
      const Var v(g_dbus_connection_call_sync(d.sys.get(), "org.freedesktop.UPower", "/org/freedesktop/UPower", "org.freedesktop.DBus.Properties", "Get", g_variant_new("(ss)", "org.freedesktop.UPower", "OnBattery"), G_VARIANT_TYPE("(v)"), G_DBUS_CALL_FLAGS_NONE, 500, nullptr, nullptr));
      if (v) {
        GVariant *in = nullptr;
        g_variant_get(v.get(), "(v)", &in);
        const Var own(in);
        out = bool(g_variant_get_boolean(in));
      }
    }
  } else if (op == "awake") d.stayAwake(m);
  else if (op == "lock") out = d.only(m);
  else if (op == "unlock") d.unlock();
  else if (op == "data") shell.dataDir = m["dir"].s();
  else if (op == "theme") {
    const std::string &v = m["v"].s();
    g_object_set(gtk_settings_get_default(), "gtk-application-prefer-dark-theme", v == "dark" || (v == "system" && d.theme()["dark"]), nullptr);
  } else if (op == "beep") gdk_display_beep(gdk_display_get_default());
  else if (op == "note") d.note(m);
  else if (op == "note.close") {
    const auto x = d.numbers.find(m["id"].i());
    if (x != d.numbers.end() && d.bus) g_dbus_connection_call(d.bus.get(), "org.freedesktop.Notifications", "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "CloseNotification", g_variant_new("(u)", x->second), nullptr, G_DBUS_CALL_FLAGS_NONE, -1, nullptr, nullptr, nullptr);
  } else if (op == "dialog") answered = true, d.dialog(m);
  else if (op == "message") answered = true, d.message(m);
  else if (op == "open") {
    answered = true;
    std::string uri = m["url"].s();
    if (m["path"]) uri = text(g_filename_to_uri(m["path"].c(), nullptr, nullptr));
    if (m["path"] && !g_file_test(m["path"].c(), G_FILE_TEST_EXISTS)) shell.engine->failed(m["i"], "Path does not exist");
    else g_app_info_launch_default_for_uri_async(uri.c_str(), nullptr, nullptr, Reply::done, new Reply{&shell, m["i"], [&shell, id = m["i"]](GObject *, GAsyncResult *r) {
      Fail e;
      g_app_info_launch_default_for_uri_finish(r, &e.e) ? shell.engine->result(id, true) : shell.engine->failed(id, e.why());
    }});
  } else if (op == "reveal") {
    const std::string uri = text(g_filename_to_uri(m["path"].c(), nullptr, nullptr)), dir = text(g_filename_to_uri(text(g_path_get_dirname(m["path"].c())).c_str(), nullptr, nullptr));
    const char *list[] = {uri.c_str(), nullptr};
    if (!d.bus || uri.empty()) g_app_info_launch_default_for_uri(dir.c_str(), nullptr, nullptr);
    else g_dbus_connection_call(d.bus.get(), "org.freedesktop.FileManager1", "/org/freedesktop/FileManager1", "org.freedesktop.FileManager1", "ShowItems", g_variant_new("(^ass)", list, ""), nullptr, G_DBUS_CALL_FLAGS_NONE, 5000, nullptr, Reply::done, new Reply{&shell, {}, [dir](GObject *o, GAsyncResult *r) {
      const Var v(g_dbus_connection_call_finish(G_DBUS_CONNECTION(o), r, nullptr));
      if (!v) g_app_info_launch_default_for_uri(dir.c_str(), nullptr, nullptr);
    }});
  } else if (op == "trash") {
    answered = true;
    const Ref<GFile> f(g_file_new_for_path(m["path"].c()));
    g_file_trash_async(f.get(), G_PRIORITY_DEFAULT, nullptr, Reply::done, new Reply{&shell, m["i"], [&shell, id = m["i"]](GObject *o, GAsyncResult *r) {
      Fail e;
      g_file_trash_finish(G_FILE(o), r, &e.e) ? shell.engine->result(id, true) : shell.engine->failed(id, e.why());
    }});
  } else if (op == "menu") {
    answered = true;
    if (d.popup) gtk_menu_shell_cancel(GTK_MENU_SHELL(d.popup)), gtk_widget_destroy(d.popup), g_object_unref(d.popup), d.popup = nullptr;
    // Which one comes just after the menu has closed.
    struct Open {
      Shell *shell;
      Json id;
      int item = 0;
    };
    auto *o = new Open{&shell, m["i"]};
    GtkWidget *w = d.popup = menu(m["items"], [o](int id) { o->item = id; });
    g_object_ref_sink(w);
    g_object_set_data_full(G_OBJECT(w), "open", o, [](gpointer p) { delete static_cast<Open *>(p); });
    connect(w, "selection-done", [](GtkMenuShell *, gpointer p) { auto *o = static_cast<Open *>(p); o->shell->engine->result(o->id, o->item); }, o);
    GtkWindow *win = shell.gtk(m["win"]);
    if (win) gtk_menu_attach_to_widget(GTK_MENU(w), GTK_WIDGET(win), nullptr);
    if (win && m["x"].kind() == Json::Number && gtk_widget_get_window(GTK_WIDGET(win))) {
      const GdkRectangle r{m["x"].i(), m["y"].i(), 1, 1};
      gtk_menu_popup_at_rect(GTK_MENU(w), gtk_widget_get_window(GTK_WIDGET(win)), &r, GDK_GRAVITY_NORTH_WEST, GDK_GRAVITY_NORTH_WEST, nullptr);
    } else if (GdkWindow *at = win ? gtk_widget_get_window(GTK_WIDGET(win)) : nullptr) { // under the pointer: no event of its own led here
      int x = 0, y = 0;
      gdk_window_get_device_position(at, gdk_seat_get_pointer(gdk_display_get_default_seat(gdk_window_get_display(at))), &x, &y, nullptr);
      const GdkRectangle r{x, y, 1, 1};
      gtk_menu_popup_at_rect(GTK_MENU(w), at, &r, GDK_GRAVITY_NORTH_WEST, GDK_GRAVITY_NORTH_WEST, nullptr);
    } else gtk_menu_popup_at_pointer(GTK_MENU(w), nullptr);
  } else if (op == "key") out = d.key(m["a"].s());
  else if (op == "key.off") d.keyOff(m["a"].s());
  else if (op == "menu.close") {
    if (d.popup) gtk_menu_shell_cancel(GTK_MENU_SHELL(d.popup));
  } else if (op.rfind("tray.", 0) == 0) {
    const int id = m["id"].i();
    if (op == "tray.gone") return d.trays.erase(id), true;
    if (op == "tray.new") {
      auto t = std::make_unique<Tray>();
      t->id = id;
      G_GNUC_BEGIN_IGNORE_DEPRECATIONS
      t->icon.reset(app_indicator_new(("twindesk-" + std::to_string(id)).c_str(), "twindesk", APP_INDICATOR_CATEGORY_APPLICATION_STATUS));
      G_GNUC_END_IGNORE_DEPRECATIONS
      app_indicator_set_status(t->icon.get(), APP_INDICATOR_STATUS_ACTIVE);
      app_indicator_set_title(t->icon.get(), shell.name.c_str());
      d.trays[id] = std::move(t);
      out = true;
    }
    const auto x = d.trays.find(id);
    if (x == d.trays.end()) return true;
    Tray &t = *x->second;
    if (op == "tray.new" || op == "tray.icon") {
      const std::string b = un64(m["icon"].s()), was = t.file;
      if (b.empty()) return true;
      char *name = nullptr;
      const int fd = g_file_open_tmp("twindesk-tray-XXXXXX.png", &name, nullptr);
      t.file = text(name);
      if (fd >= 0) close(fd), g_file_set_contents(t.file.c_str(), b.data(), gssize(b.size()), nullptr), app_indicator_set_icon_full(t.icon.get(), t.file.c_str(), shell.name.c_str());
      if (!was.empty()) unlink(was.c_str());
    } else if (op == "tray.tip") app_indicator_set_title(t.icon.get(), m["text"].c());
    else if (op == "tray.title") app_indicator_set_label(t.icon.get(), m["text"].c(), "");
    else if (op == "tray.menu") app_indicator_set_menu(t.icon.get(), GTK_MENU(menu(m["items"], [&shell, id](int item) { shell.event({{"e", "tray"}, {"id", id}, {"item", item}}); })));
  } else return false;
  return true;
}

} // namespace td
