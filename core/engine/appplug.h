// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins in TwinDesk without Node.js (plugins.h): the Plugins window (General › Plugins & Modules), TwinDesk's own questions, their
// notifications, their messages over the session, the mesh and TwinDesk Web, and what they ask of the app (plugapp.h). Each one's script runs in a
// program of its own; the store and the disk are on threads of theirs. Their own windows and pages: plugwins.h.
#pragma once
#include "apppart.h"
#include "plugapp.h"
#include "plugins.h"
#include "plugwins.h"
#include <deque>

namespace td {

class WebHub;

class AppPlugins {
public:
  struct Hooks {
    std::string version;
    bool mesh = false;
    std::string id;                                      // this device's
    std::function<Json()> here;                          // name, me, language, received
    std::function<std::string()> language, accent;
    std::function<std::string(const std::string &)> seal, unseal;
    std::function<int()> window;                         // the main one, 0: closed
    std::function<void(const char *channel, const Json &)> page; // to it
    std::function<void(const std::string &tab)> go;
    std::function<void(const Json &skins)> skins;        // the themes there are
    std::function<void(const Json &)> look;              // setLook
    std::function<void(std::function<void(const std::string &)>)> readClip;
    std::function<void(const std::string &)> writeClip;
    std::function<void(const std::string &name, const Json &args, std::function<void(bool ok, const Json &)>)> call; // as the page calls it
    std::function<Json()> state;                         // the window's
    std::function<void()> relaunch;
    Disk *disk = nullptr;
    WebHub *web = nullptr;
    std::function<Decks *()> decks;
    std::function<void(const Json &)> shelf;             // {view, add}: File Shelf, files put on it
    DeckSys *sys = nullptr;
    std::vector<std::string> gives;                      // what a script can have beside what is here
    std::function<void(plug::PluginApp &)> answers;      // what else they ask of the app: once one asks
    bool flash = false;                                  // crossing's animation is ours to draw (Linux)
    std::function<void(const std::string &what, bool on)> watching; // the first listens for it; the last stopped
  };
  AppPlugins(AppPart part, Hooks h);
  ~AppPlugins();
  AppPlugins(const AppPlugins &) = delete;
  AppPlugins &operator=(const AppPlugins &) = delete;

  Json query() { return plugins_->query(); } // for the main window's address
  void ask(const Json &a, plug::Plugins::Answer answer) { plugins_->fromMain(a, std::move(answer)); } // its "plugins"
  void up(const std::string &id) { plugins_->up(id); }
  void down(const std::string &id) { plugins_->down(id); }
  bool message(const Json &m, const std::string &from); // true: theirs alone
  void event(const char *name, const Json &args) { if (watched_.count(name) && plugins_->host()) plugins_->host()->event(name, args); }
  bool watched(const char *name) const { return watched_.count(name); }
  bool noted(const Json &m);
  void mainGone() { wins_->mainGone(); }              // the main window closed
  void displaysChanged() { wins_->displaysChanged(); }
  bool scene(const Json &s, Pages::Want &o) { return wins_->scene(s["id"].s(), s["html"].s(), o); } // for Flick's window; false: it's off
  void pressed(const std::string &accelerator) { if (app_) app_->pressed(accelerator); }
  bool its(int win) const { return wins_->has(win); } // a window of a plugin's own
  bool argv(const Json &l);                          // twindesk --plugin=<id>/<name>: true, it was one
  void quit(std::function<void()> gone) { plugins_->quit(std::move(gone)); }

private:
  struct Ask { // a question of TwinDesk's, one at a time
    int n = 0;
    std::string id;
    Json ask;
    std::function<void(const std::string &)> done;
    std::unique_ptr<Pages::Page> page;
    int64_t at = 0;
    int ms = 0, timer = 0;
  };
  void open(const Json &a); // the Plugins window
  void act(const std::string &id, const Json &m, const plug::Reply &r);
  void theirs(); // what they ask of the app
  std::string background(bool window) const;
  std::vector<std::pair<std::string, std::string>> asked() const;
  int queue(const std::string &id, Json ask, int ms, std::function<void(const std::string &)> done);
  void next();
  void answer(int n, const std::string &how);

  const AppPart p_;
  const Hooks h_;
  std::unique_ptr<plug::PluginApp> app_; // once one asks
  std::unique_ptr<plug::Plugins> plugins_;
  std::unique_ptr<PluginWindows> wins_;
  std::unique_ptr<Pages::Page> page_;
  std::deque<std::unique_ptr<Ask>> asks_;
  std::map<std::string, int> confirms_; // plugin and its number: the question
  std::map<int, std::pair<std::string, int>> notes_; // a notification: whose, which
  std::set<std::string> watched_;
  int seq_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
