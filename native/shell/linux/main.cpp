// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// twindesk-shell [--app=<folder>] [arguments]: the tray and the rest of the desktop here, the app's engine in a process beside it, and the
// windows in another while one is open (Front in shell.h).
#include "drawn.h"
#include "shelfwindow.h"
#include <malloc.h>
#include <csignal>
#include <gdk/gdkx.h>
#include <glib-unix.h>

namespace td {

static System *gSystem;

static void later(std::function<void()> f) {
  g_idle_add_full(G_PRIORITY_DEFAULT, [](gpointer p) -> gboolean { return (*static_cast<std::function<void()> *>(p))(), G_SOURCE_REMOVE; }, new std::function<void()>(std::move(f)), [](gpointer p) { delete static_cast<std::function<void()> *>(p); });
}

Front::~Front() {
  if (soon_) g_source_remove(soon_);
}
GtkWindow *Front::gtk(const Json &id) const {
  if (const auto d = drawn.find(id.i()); d != drawn.end()) return d->second->gtk();
  const auto s = shelves.find(id.i());
  return s == shelves.end() ? nullptr : s->second->gtk();
}

// ---- the windows' program ----

void Front::begin() {
  if (soon_) g_source_remove(std::exchange(soon_, 0));
  if (pages_) return;
  here_ = std::make_shared<bool>(true);
  pages_ = std::make_unique<Engine>(std::vector<std::string>{exe_ + "-pages"}, std::vector<std::string>{}, [here = here_](std::function<void()> f) { later([here, f = std::move(f)] { if (*here) f(); }); });
  if (!pages_->ok()) return g_printerr("[shell] %s-pages didn't start\n", exe_.c_str()), drop();
  pages_->on = [this](const Json &m) { said(m); };
  pages_->ended = [this](int) { lost(); };
  pages_->event({{"op", "begin"}, {"name", name}, {"dir", dataDir}, {"theme", theme_}});
}
void Front::pass(const Json &m) {
  if (m["s"]) sync_ = true;
  else if (m["i"]) waiting_.insert(m["i"].i());
  pages_->event(m);
}
void Front::said(const Json &m) {
  if (m.has("free")) { // nothing keeps it: it goes, unless a window was asked for meanwhile
    if (open_.empty() && waiting_.empty() && !sync_) drop();
    return;
  }
  if (m.has("a")) return sync_ = false, engine->answer(m["a"]);
  if (m.has("r")) waiting_.erase(m["r"].i());
  if (!drawn.empty() && m["v"].has("blind")) { // `windows`: ours too
    Json all = m["v"], l = all["list"];
    const Json mine = windows();
    for (const Json &w : mine.list()) l.push(w);
    all.set("list", std::move(l)), engine->result(m["r"], std::move(all));
  } else engine->event(m);
  if (m.has("r") && open_.empty()) spare(); // a dialog outlived its window
}
Json Front::windows() const {
  Json l = Json::List{};
  for (const auto &[id, w] : drawn) l.push(w->told());
  return l;
}
void Front::spare() {
  if (!pages_ || soon_) return;
  soon_ = g_timeout_add(3000, [](gpointer p) -> gboolean { // one often follows another
    auto *f = static_cast<Front *>(p);
    f->soon_ = 0;
    if (f->pages_ && f->open_.empty() && f->waiting_.empty()) f->pages_->event({{"op", "spare"}});
    return G_SOURCE_REMOVE;
  }, this);
}
void Front::drop() {
  if (soon_) g_source_remove(std::exchange(soon_, 0));
  if (here_) *here_ = false;
  if (pages_) std::thread([p = std::shared_ptr<Engine>(std::move(pages_))]() mutable { p.reset(); }).detach(); // it waits for its end
  malloc_trim(0); // what its windows were sent goes back to the system
}
void Front::lost() { // by itself: its windows are closed, as if the person had
  g_printerr("[shell] the windows' program stopped\n");
  drop();
  if (std::exchange(sync_, false)) engine->answer({});
  for (const int i : std::exchange(waiting_, {})) engine->failed(i, "the window is gone");
  for (const int id : open_) event({{"e", "close"}, {"id", id}});
}

// ---- what the engine asks ----

void Front::on(const Json &m) {
  const std::string &op = m["op"].s();
  Json out;
  bool answered = false;
  if (op == "win.new" && m["draw"]) drawn[m["id"].i()] = std::make_shared<DrawnWindow>(*this, m);
  else if (const auto d = op.rfind("win.", 0) == 0 ? drawn.find(m["id"].i()) : drawn.end(); d != drawn.end()) op == "win.gone" ? void(drawn.erase(d)) : d->second->on(op, m, out);
  else if (op == "win.new") {
    begin();
    if (pages_) open_.insert(m["id"].i()), answered = true, pass(m);
  } else if (op == "win.gone") {
    if (pages_ && open_.count(m["id"].i())) answered = true, pass(m);
    open_.erase(m["id"].i());
    if (open_.empty()) spare();
  } else if (op.rfind("win.", 0) == 0) {
    if (pages_ && open_.count(m["id"].i())) answered = true, pass(m);
    else if (m["i"]) answered = true, engine->failed(m["i"], "the window is gone");
  } else if (op == "windows" && pages_) answered = true, pass(m);
  else if (op == "windows") out = Json{{"list", windows()}, {"blind", !GDK_IS_X11_DISPLAY(gdk_display_get_default())}};
  else if ((op == "menu" || op == "dialog" || op == "message") && pages_ && open_.count(m["win"].i())) answered = true, pass(m);
  else if (op == "shelf.new") shelves[m["id"].i()] = std::make_shared<ShelfWindow>(*this, m);
  else if (op == "shelf.gone") shelves.erase(m["id"].i());
  else if (op.rfind("shelf.", 0) == 0) {
    if (const auto s = shelves.find(m["id"].i()); s != shelves.end()) s->second->on(op, m);
  } else if (op == "bye") {
    code = m["code"].i(), again = m["again"];
    shelves.clear(), drawn.clear(), open_.clear(), drop(); // gone at once; the engine ends by itself
  } else {
    if (op == "theme") theme_ = m["v"];
    if (pages_ && (op == "theme" || op == "data" || op == "menu.close")) pages_->event(m);
    if (!gSystem->on(op, m, out, answered) && g_getenv("TWINDESK_SHELL_LOG")) g_printerr("[shell] not here: %s\n", op.c_str());
  }
  if (!answered) answer(m, std::move(out));
}

void Front::finish(int status) {
  shelves.clear(), drawn.clear(), open_.clear(), drop();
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

  // Who started us says by these that the window may come to the front; GTK forgets them, and the window is in another program.
  std::map<std::string, std::string> front;
  for (const char *k : {"DESKTOP_STARTUP_ID", "XDG_ACTIVATION_TOKEN"}) if (const char *v = g_getenv(k)) front[k] = v;
  g_set_prgname("twindesk"); // the window class its .desktop file names
  // GTK asks the graphics driver which one it is as it starts, and Mesa's takes 8 MB for the answer. Nothing here is drawn with it;
  // the windows' program and all else we start have it as ever.
  const char *gl = g_getenv("GDK_GL");
  const std::string was = gl ? gl : "";
  g_setenv("GDK_GL", "disable", TRUE);
  const bool display = gtk_init_check(&argc, &argv);
  gl ? void(g_setenv("GDK_GL", was.c_str(), TRUE)) : g_unsetenv("GDK_GL");
  if (!display) return g_printerr("TwinDesk: no display\n"), 1;
  int code;
  Json again;
  {
    Front shell(exe);
    System system(shell);
    gSystem = &system;
    std::vector<std::string> run = own.empty() ? std::vector<std::string>{node, js + "/start.js", app} : std::vector<std::string>{own, app};
    run.insert(run.end(), rest.begin(), rest.end());
    std::vector<std::string> env{"TWINDESK_SHELL=" + exe};
    if (packaged) env.push_back("TWINDESK_PACKAGED=1");
    else env.push_back("TWINDESK_SHELL_APP=" + app); // what we were started with, for when it starts us again
    if (given) env.push_back("TWINDESK_SHELL_ENGINE=" + own);
    Engine engine(run, env, later);
    if (!engine.ok()) return g_printerr("TwinDesk: %s didn't start\n", node.c_str()), 1;
    shell.engine = &engine;
    engine.on = [&](Json m) { shell.on(m); };
    engine.ended = [&](int s) { shell.finish(s); };
    for (const auto &[k, v] : front) g_setenv(k.c_str(), v.c_str(), TRUE);
    if (std::find(rest.begin(), rest.end(), "--hidden") == rest.end()) shell.begin(); // its window comes: ready by then
    for (const auto &[k, v] : front) g_unsetenv(k.c_str());
    // Asked to end (a logout, kill, a terminal closed): quit, as from the tray.
    std::vector<guint> asked;
    for (const int sig : {SIGTERM, SIGINT, SIGHUP}) asked.push_back(g_unix_signal_add(sig, [](gpointer p) -> gboolean { return static_cast<Front *>(p)->event({{"e", "quit"}}), G_SOURCE_CONTINUE; }, &shell));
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
