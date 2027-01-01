// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The native shell on Linux: GTK 3 windows with WebKitGTK in them. What the engine asks (node/electron.js)
// comes to Shell::on; everything here runs on the GTK thread.
#pragma once
#include "../engine.h"
#include <gtk/gtk.h>
#include <map>
#include <memory>
#include <set>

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

class DrawnWindow;
class ShelfWindow;

class Shell {
public:
  Engine *engine = nullptr;
  std::string name = "TwinDesk", dataDir;

  virtual ~Shell() = default;
  void event(Json m) { engine->event(std::move(m)); }
  virtual GtkWindow *gtk(const Json &id) const = 0;

protected:
  void answer(const Json &m, Json v) {
    if (m["s"]) engine->answer(std::move(v));
    else if (m["i"]) engine->result(m["i"], std::move(v));
  }
};

// The program people start (main.cpp): the tray, the clipboard, notifications, File Shelf, and no page. Linking WebKit alone takes 11 MB,
// and what a page leaves behind some 20 more, so the windows with a page are in a program of their own, twindesk-pages (pages.cpp),
// there while one is open. What's asked of a window goes on to it, and what it says to the engine.
class Front : public Shell {
public:
  explicit Front(std::string exe) : exe_(std::move(exe)) {}
  ~Front() override;
  void on(const Json &m);
  GtkWindow *gtk(const Json &id) const override;
  void finish(int status);
  void begin(); // the pages' program, before it's asked for
  int code = 0;
  std::map<int, std::shared_ptr<ShelfWindow>> shelves; // File Shelf
  std::map<int, std::shared_ptr<DrawnWindow>> drawn;   // windows a plugin draws itself
  Json again; // start this once the engine has ended

private:
  void pass(const Json &m); // to the pages
  void said(const Json &m); // by the pages
  void lost();              // the pages' program is gone
  void spare();             // no window any more
  Json windows() const;     // the drawn ones, as `windows` tells them
  void drop();

  const std::string exe_;
  std::unique_ptr<Engine> pages_;
  std::shared_ptr<bool> here_; // false: that program was let go of
  std::set<int> open_;         // its windows
  std::set<int> waiting_;      // what was asked of it and not answered yet
  bool sync_ = false;          // the engine stands still until it answers
  Json theme_;
  guint soon_ = 0;
};

// system.cpp: the clipboard, menus, tray, notifications, dialogs, displays …
class System {
public:
  explicit System(Shell &s, bool pages = false); // pages: the menus and dialogs of its windows, nothing else
  ~System();
  bool on(const std::string &op, const Json &m, Json &out, bool &answered); // false: not one of its own
  GtkWidget *menu(const Json &items, std::function<void(int)> picked);

private:
  struct Data;
  std::unique_ptr<Data> d_;
};

} // namespace td
