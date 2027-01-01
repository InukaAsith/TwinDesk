// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// twindesk-shell [--app=<folder>] [arguments]: the windows here, the app's engine in a process beside it.
#include "shelfwindow.h"
#include "window.h"
#include <csignal>
#include <gdk/gdkx.h>
#include <glib-unix.h>

namespace td {

Window *Shell::window(const Json &id) const {
  const auto x = windows.find(id.i());
  return x == windows.end() ? nullptr : x->second.get();
}
GtkWindow *Shell::gtk(const Json &id) const {
  if (const auto s = shelves.find(id.i()); s != shelves.end()) return s->second->gtk();
  Window *w = window(id);
  return w ? w->gtk() : nullptr;
}

void Shell::answer(const Json &m, Json v) {
  if (m["s"]) engine->answer(std::move(v));
  else if (m["i"]) engine->result(m["i"], std::move(v));
}

static System *gSystem;

void Shell::on(const Json &m) {
  const std::string &op = m["op"].s();
  Json out;
  bool answered = false;
  if (op == "win.new") windows[m["id"].i()] = std::make_unique<Window>(*this, m);
  else if (op == "win.gone") windows.erase(m["id"].i());
  else if (op.rfind("win.", 0) == 0) {
    if (Window *w = window(m["id"])) {
      w->on(op, m, out);
      answered = op == "win.eval";
    } else if (m["i"]) answered = true, engine->failed(m["i"], "the window is gone");
  } else if (op == "shelf.new") shelves[m["id"].i()] = std::make_shared<ShelfWindow>(*this, m);
  else if (op == "shelf.gone") shelves.erase(m["id"].i());
  else if (op.rfind("shelf.", 0) == 0) {
    if (const auto s = shelves.find(m["id"].i()); s != shelves.end()) s->second->on(op, m);
  } else if (op == "windows") { // blind: where they are isn't known
    Json l = Json::List{};
    for (const auto &[id, w] : windows) l.push(w->told());
    out = Json{{"list", l}, {"blind", !GDK_IS_X11_DISPLAY(gdk_display_get_default())}};
  } else if (op == "bye") {
    code = m["code"].i(), again = m["again"];
    shelves.clear(), windows.clear(); // gone at once; the engine ends by itself
  } else if (!gSystem->on(op, m, out, answered) && g_getenv("TWINDESK_SHELL_LOG")) g_printerr("[shell] not here: %s\n", op.c_str());
  if (!answered) answer(m, std::move(out));
}

void Shell::finish(int status) {
  shelves.clear(), windows.clear();
  if (WIFEXITED(status)) code = WEXITSTATUS(status);
  else code = 1, g_printerr("[shell] the engine stopped (signal %d)\n", WTERMSIG(status));
  gtk_main_quit();
}

} // namespace td

int main(int argc, char **argv) {
  using namespace td;
  const std::string exe = text(g_file_read_link("/proc/self/exe", nullptr)), here = text(g_path_get_dirname(exe.c_str()));
  std::string app, node, own;
  std::vector<std::string> rest;
  for (int k = 1; k < argc; k++) {
    const std::string a = argv[k];
    if (a.rfind("--app=", 0) == 0) app = a.substr(6);
    else if (a.rfind("--engine=", 0) == 0) own = a.substr(9); // TwinDesk without Node.js (native/engine/app.cpp)
    else rest.push_back(a);
  }
  // A package: this program, node and app/ in one folder. A checkout: node/ here, any Node.js.
  // A release: resources/app, as the packages before have it, and the engine beside this program.
  const auto there = [](const std::string &f) { return bool(g_file_test(f.c_str(), G_FILE_TEST_EXISTS)); };
  const std::string root = here + (there(here + "/resources/app/linux/package.json") ? "/resources/app" : "/app");
  const bool packaged = app.empty() && there(root + "/linux/package.json");
  const bool given = !own.empty(); // else it's found again when it starts us again (an AppImage is somewhere else each time)
  if (!given && there(exe + "-engine")) own = exe + "-engine";
  const std::string js = packaged ? root + "/native/shell/node" : here + "/../node";
  node = g_file_test((here + "/node").c_str(), G_FILE_TEST_IS_EXECUTABLE) ? here + "/node" : g_getenv("TWINDESK_NODE") ? g_getenv("TWINDESK_NODE") : "node";
  // As Electron with ELECTRON_RUN_AS_NODE: what TwinDesk starts of itself (fullkvm, twindesk-notify).
  if (g_getenv("ELECTRON_RUN_AS_NODE")) {
    g_unsetenv("ELECTRON_RUN_AS_NODE");
    argv[0] = node.data();
    execvp(node.c_str(), argv);
    return 127;
  }
  if (packaged) app = root + "/linux";
  else if (app.empty() && !rest.empty() && rest[0][0] != '-') app = rest[0], rest.erase(rest.begin());
  if (app.empty()) return g_printerr("twindesk-shell --app=<folder>\n"), 2;

  g_set_prgname("twindesk"); // the window class its .desktop file names
  if (!gtk_init_check(&argc, &argv)) return g_printerr("TwinDesk: no display\n"), 1;
  int code;
  Json again;
  {
    Shell shell;
    System system(shell);
    gSystem = &system;
    std::vector<std::string> run = own.empty() ? std::vector<std::string>{node, js + "/start.js", app} : std::vector<std::string>{own, app};
    run.insert(run.end(), rest.begin(), rest.end());
    std::vector<std::string> env{"TWINDESK_SHELL=" + exe};
    if (packaged) env.push_back("TWINDESK_PACKAGED=1");
    else env.push_back("TWINDESK_SHELL_APP=" + app); // what we were started with, for when it starts us again
    if (given) env.push_back("TWINDESK_SHELL_ENGINE=" + own);
    Engine engine(run, env, [](std::function<void()> f) {
      g_idle_add_full(G_PRIORITY_DEFAULT, [](gpointer p) -> gboolean { return (*static_cast<std::function<void()> *>(p))(), G_SOURCE_REMOVE; }, new std::function<void()>(std::move(f)), [](gpointer p) { delete static_cast<std::function<void()> *>(p); });
    });
    if (!engine.ok()) return g_printerr("TwinDesk: %s didn't start\n", node.c_str()), 1;
    shell.engine = &engine;
    engine.on = [&](Json m) { shell.on(m); };
    engine.ended = [&](int s) { shell.finish(s); };
    // Asked to end (a logout, kill, a terminal closed): quit, as from the tray.
    std::vector<guint> asked;
    for (const int sig : {SIGTERM, SIGINT, SIGHUP}) asked.push_back(g_unix_signal_add(sig, [](gpointer p) -> gboolean { return static_cast<Shell *>(p)->event({{"e", "quit"}}), G_SOURCE_CONTINUE; }, &shell));
    gtk_main();
    for (const guint id : asked) g_source_remove(id);
    code = shell.code, again = shell.again;
    gSystem = nullptr;
  }
  if (again) {
    std::vector<std::string> a{again["exe"].s()};
    for (const Json &x : again["args"].list()) a.push_back(x.s());
    std::vector<char *> v;
    for (auto &x : a) v.push_back(x.data());
    v.push_back(nullptr);
    execv(v[0], v.data());
  }
  return code;
}
