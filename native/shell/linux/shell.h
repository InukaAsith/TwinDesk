// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The native shell on Linux: GTK 3 windows with WebKitGTK in them. What the engine asks (node/electron.js)
// comes to Shell::on; everything here runs on the GTK thread.
#pragma once
#include "../engine.h"
#include <gtk/gtk.h>
#include <map>
#include <memory>
#include <webkit2/webkit2.h>

namespace td {

// GLib's things, given back when they go out of scope.
struct Unref {
  void operator()(void *p) const { g_object_unref(p); }
};
struct Free {
  void operator()(void *p) const { g_free(p); }
};
struct Fail { // a GError to pass as &e.e
  GError *e = nullptr;
  ~Fail() { g_clear_error(&e); }
  std::string why() const { return e ? e->message : ""; }
};
template <class T> using Ref = std::unique_ptr<T, Unref>;
using Str = std::unique_ptr<char, Free>;
struct FreeVariant {
  void operator()(GVariant *v) const { g_variant_unref(v); }
};
using Var = std::unique_ptr<GVariant, FreeVariant>;
struct FreeBytes {
  void operator()(GBytes *b) const { g_bytes_unref(b); }
};
using Bytes = std::unique_ptr<GBytes, FreeBytes>;

inline std::string text(char *s) { // takes it
  const Str own(s);
  return s ? s : "";
}
std::string un64(const std::string &s);
std::string to64(const void *p, size_t n);
Ref<GdkPixbuf> picture(const std::string &bytes); // null when it isn't one
std::string png(GdkPixbuf *p);

uint64_t xid(GdkWindow *w); // 0 on Wayland

class Window;
class ShelfWindow;

class Shell {
public:
  Engine *engine = nullptr;
  std::string name = "TwinDesk", dataDir;
  std::vector<std::string> own; // what starts us

  void on(const Json &m);
  void event(Json m) { engine->event(std::move(m)); }
  Window *window(const Json &id) const;
  GtkWindow *gtk(const Json &id) const;
  void finish(int status);
  int code = 0;

  std::map<int, std::unique_ptr<Window>> windows;
  std::map<int, std::shared_ptr<ShelfWindow>> shelves; // File Shelf
  Json again; // start this once the engine has ended

private:
  void answer(const Json &m, Json v);
};

// system.cpp: the clipboard, menus, tray, notifications, dialogs, displays …
class System {
public:
  explicit System(Shell &s);
  ~System();
  bool on(const std::string &op, const Json &m, Json &out, bool &answered); // false: not one of its own
  GtkWidget *menu(const Json &items, std::function<void(int)> picked);

private:
  struct Data;
  std::unique_ptr<Data> d_;
};

} // namespace td
