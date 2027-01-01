// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// twindesk-pages: the windows with a page in them, started by twindesk-shell (Front in shell.h) while one is open. It's asked what the
// engine asks of a window, and says what the engine hears, over the same two pipes the engine has.
#include "window.h"
#include <gdk/gdkx.h>
#include <glib-unix.h>

namespace td {

Window *Pages::window(const Json &id) const {
  const auto x = windows.find(id.i());
  return x == windows.end() ? nullptr : x->second.get();
}
GtkWindow *Pages::gtk(const Json &id) const {
  Window *w = window(id);
  return w ? w->gtk() : nullptr;
}

static System *gSystem;

// What was copied on a page is with us until somebody copies something else, or a clipboard's keeper has it.
static bool copied() {
  GdkDisplay *d = gdk_display_get_default();
  for (const GdkAtom a : {GDK_SELECTION_CLIPBOARD, GDK_SELECTION_PRIMARY}) if (gdk_selection_owner_get_for_display(d, a)) return true;
  return false;
}
static guint gWaits = 0; // for that

void Pages::on(const Json &m) {
  const std::string &op = m["op"].s();
  Json out;
  bool answered = false;
  if (gWaits) g_source_remove(std::exchange(gWaits, 0));
  if (op == "begin") {
    name = m["name"].s(), dataDir = m["dir"].s();
    g_set_application_name(name.c_str());
    if (m["theme"]) gSystem->on("theme", Json{{"v", m["theme"]}}, out, answered);
    return;
  } else if (op == "spare") {
    gtk_clipboard_store(gtk_clipboard_get(GDK_SELECTION_CLIPBOARD));
    if (!copied()) return event({{"free", 1}});
    gWaits = g_timeout_add_seconds(5, [](gpointer p) -> gboolean {
      if (copied()) return G_SOURCE_CONTINUE;
      return gWaits = 0, static_cast<Pages *>(p)->event({{"free", 1}}), G_SOURCE_REMOVE;
    }, this);
    return;
  } else if (op == "data") return void(dataDir = m["dir"].s());
  else if (op == "win.new") windows[m["id"].i()] = std::make_unique<Window>(*this, m);
  else if (op == "win.gone") windows.erase(m["id"].i());
  else if (op.rfind("win.", 0) == 0) {
    if (Window *w = window(m["id"])) {
      w->on(op, m, out);
      answered = op == "win.eval";
    } else if (m["i"]) answered = true, engine->failed(m["i"], "the window is gone");
  } else if (op == "windows") { // blind: where they are isn't known
    Json l = Json::List{};
    for (const auto &[id, w] : windows) l.push(w->told());
    out = Json{{"list", l}, {"blind", !GDK_IS_X11_DISPLAY(gdk_display_get_default())}};
  } else gSystem->on(op, m, out, answered);
  if (!answered) answer(m, std::move(out));
}

} // namespace td

int main(int argc, char **argv) {
  using namespace td;
  if (fcntl(3, F_GETFD) < 0 || fcntl(4, F_GETFD) < 0) return g_printerr("twindesk-pages is started by twindesk-shell\n"), 2;
  // No graphics chip: the pages are drawn without one (window.cpp), yet WebKit and GTK would each try the processor's stand-in for it
  // first, 30 MB here and 20 in the page's program.
  if (!td::Window::graphics()) g_setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1", FALSE), g_setenv("GDK_GL", "disable", FALSE);
  g_set_prgname("twindesk"); // the window class its .desktop file names
  if (!gtk_init_check(&argc, &argv)) return 1;
  // At a logout everybody is asked to end: the engine is first, and then we do.
  for (const int sig : {SIGTERM, SIGINT, SIGHUP}) g_unix_signal_add(sig, [](gpointer) -> gboolean { return G_SOURCE_CONTINUE; }, nullptr);
  {
    Pages pages;
    System system(pages, true);
    gSystem = &system;
    Engine up([](std::function<void()> f) {
      g_idle_add_full(G_PRIORITY_DEFAULT, [](gpointer p) -> gboolean { return (*static_cast<std::function<void()> *>(p))(), G_SOURCE_REMOVE; }, new std::function<void()>(std::move(f)), [](gpointer p) { delete static_cast<std::function<void()> *>(p); });
    });
    pages.engine = &up;
    up.on = [&](Json m) { pages.on(m); };
    up.ended = [](int) { gtk_main_quit(); }; // the shell is done with us
    gtk_main();
    pages.windows.clear();
    gSystem = nullptr;
  }
  return 0;
}
