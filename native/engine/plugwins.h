// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/plugin-windows.js: the windows plugins have (docs/plugins.md), all in one sandbox: only files of the plugin's own folder load, nothing
// from the network but what its plugin streams to it (plugstream.h), no permissions but full screen, a session of its own, and only
// plugin-page-preload.js between it and its plugin. The shells refuse the rest (native/shell: a window with a `root`).
// TwinDesk's own questions are AppPlugins'; cover() makes the floating ones give way to them.
#pragma once
#include "pages.h"
#include "plughost.h"
#include "plugstream.h"

namespace td {

class PluginWindows {
public:
  struct Hooks {
    std::filesystem::path app;                               // today's app folder
    std::function<plug::PluginHost *()> host;
    std::function<std::string(const std::string &id)> dir;   // a plugin's folder
    std::function<const Json &()> system;                    // displays
    std::function<std::vector<std::pair<std::string, std::string>>()> query; // language, accent
    std::function<std::string()> background;
    std::function<int()> main;                               // the main window, 0: closed
    std::function<void(const std::string &id, const Json &args)> said; // the event `win`: [n, name, …]
    std::function<void(const std::string &)> log;
  };
  PluginWindows(Loop &loop, WindowPipe &window, Pages &pages, Hooks h);
  ~PluginWindows();
  PluginWindows(const PluginWindows &) = delete;
  PluginWindows &operator=(const PluginWindows &) = delete;

  bool openPage(const std::string &id);                      // manifest page.html, in a window of its own
  bool view(const std::string &id, const std::string &page, const Json &rect); // a contributed page's html inside the main window's page; null: hidden
  void mainGone();                                           // those went with it
  // ctx.window.open(), its checks made (plugnode/host.inc): o also has placed, floats and files. then: "", or why not.
  void open(const std::string &id, int n, const Json &o, std::function<void(const std::string &why)> then);
  void act(const std::string &id, const Json &m);            // win: {n, a, …}
  void drag(const std::string &id, int n, const Json &files, std::function<void(bool)> then);
  bool scene(const std::string &id, const std::string &html, Pages::Want &o); // for Flick's window: what it loads. false: it's off
  Json displays() const;
  bool has(int win) const { return std::any_of(all_.begin(), all_.end(), [&](const OneP &x) { return x->win && x->win->id == win; }); }
  void displaysChanged();
  void refreshed(const std::string &id);                     // ctx.refresh()
  void cover(bool on);                                       // a question is open
  void stop(const std::string &id);

private:
  struct One {
    std::string id, page; // page: a contributed one's
    int n = 0;            // ctx.window's number, 0: none
    std::unique_ptr<Pages::Page> win;
    Json o, where, cut;
    std::string on;       // the display it's on
    int w = 0, h = 0;
    bool placed = false, floats = false, files = false, closable = false, draws = false, loaded = false, shown = false, want = true, covered = false, focusable = true, focused = false;
    std::vector<Json> first; // for its page, once that's there
  };
  using OneP = std::shared_ptr<One>;
  Pages::Want sandbox(const std::string &id, const std::string &html);
  OneP make(const std::string &id, Pages::Want w, OneP x);
  OneP find(const std::string &id, int n) const;
  void emit(const OneP &x, const char *name, const Json &v = Json());
  void tell(const OneP &x, const char *channel, const Json &v);
  void shows(const OneP &x, bool on, bool focus = false);
  void appear(const OneP &x);
  void gone(const OneP &x);
  Json nearest(const Json &p) const; // the display a point is on, or the nearest
  Pages::Box at(const One &x, const Json &pointer) const;
  void put(const OneP &x);
  void cursor(std::function<void(const Json &)> fn);

  Loop &loop_;
  WindowPipe &window_;
  Pages &pages_;
  const Hooks h_;
  std::vector<OneP> all_;
  std::set<std::pair<std::string, int>> coming_; // asked for, not made yet
  std::unique_ptr<PluginStreams> streams_;
  bool asking_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
