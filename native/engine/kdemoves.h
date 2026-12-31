// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// KDE's own moving of windows on Wayland: a window dragged by its title bar to the screen's edge goes on at the other
// computer. linux/kde/{moves,component,geometry}.js. What runs in KWin (kwin.js) and what installs its part (component.py)
// stay as they are, bridge.py between; the pictures are native/screen/kdeframes.h. engine/test/kde.js holds it against today's.
#pragma once
#include "appwindows.h"
#include "kvmparts.h"

namespace td {
class Loop;
namespace apps {

struct Target { // the monitor over there it comes onto, in its pixels
  double width = 0, height = 0, scale = 1;
};
struct Size {
  double width = 0, height = 0;
};
using Crossing = WindowTo; // where the pointer would come out
Target target(const Crossing &c, const std::string &side, const Json &drag);
Size fit(double width, double height, const Target &t);

class KdeMoves {
public:
  struct Kvm { // as it last was: it lives on input's thread
    std::string mode, partner; // home, driving, driven
    bool locked = false, keyboard = true, keyboardOnly = false;
  };
  struct Bridge { // bridge.py
    virtual ~Bridge() = default;
    virtual void say(const std::string &line) = 0;
    virtual void end() = 0; // its stdin: KWin puts the windows back, and it ends
    virtual void kill() = 0;
  };
  using Line = std::function<void(const std::string &)>;
  struct Hooks {
    std::function<Json()> settings; // all of them: pcApps, pcScreen
    std::function<Kvm()> kvm;
    // May a window go over at that place, and to whom: KvmInput::windowTo.
    std::function<void(const std::string &side, double offset, std::function<void(std::optional<Crossing>)>)> cross;
    // The helper takes the mouse (capture {on, mouse, keyboard}), and the edge is crossed as if it had said so: KvmInput::windowGo. false: it couldn't.
    std::function<void(const std::string &side, double offset, std::function<void(bool)>)> go;
    std::function<bool()> helper; // it runs
    std::function<AppWindows *(const std::string &id)> apps; // that device's
    std::function<bool(double pid)> ours; // is it this app's own?
    std::function<bool(const std::string &id)> returnFocused; // the copy in front, of that device's window, goes home
    std::function<std::shared_ptr<Bridge>(Line said, Line closed)> bridge; // closed: once, and why
    std::function<void(const std::string &binary, std::function<void(const std::string &why, const std::string &out)>)> check; // <binary> --check
    std::function<void(const std::string &action, std::function<void(const std::string &why, const Json &info)>)> component; // none: it's there
    std::function<void()> changed;
    std::function<void(const std::string &)> log;
  };
  KdeMoves(Clock &clock, std::string binary, Hooks hooks); // binary: kde-capture; KWin's part may bring another
  ~KdeMoves();
  KdeMoves(const KdeMoves &) = delete;

  static bool eligible(const std::string &session, const std::string &desktop); // XDG_SESSION_TYPE, XDG_CURRENT_DESKTOP; and kde-capture is there

  void apply(); // a setting changed
  void suspend(bool on); // the screen is locked, or the computer sleeps
  void shutdown();
  void quit() { closed_ = true, shutdown(); }
  void modeChanged(); // the mouse's
  void act(const std::string &action); // check, deps, install, remove: the settings page's, never a plugin's

  bool ready() const { return component_ ? available() && busy_.s().empty() : true; }
  Json view() const; // the settings page's kwin
  const std::string &error() const { return error_; }
  const std::string &binary() const { return binary_; }

  // AppWindows'.
  bool active(const Json &pcApps) const;
  size_t moved(const AppWindows *pc) const;
  std::string uuid(const AppWindows *pc, Id wid) const; // a moved window's; empty: it isn't one
  std::string popup(const AppWindows *pc, Id wid) const; // a menu's
  void back(AppWindows *pc, std::optional<Id> wid = {});
  void state(AppWindows *pc, Id wid, const std::string &status, const std::string &error);
  void resize(AppWindows *pc, Id wid, double w, double h);
  void input(AppWindows *pc, const Json &m);
  void gone(AppWindows *pc); // it ends

private:
  struct Menu {
    Id wid = 0;
    std::string owner;
    Json info; // KWin's
    std::optional<double> pressed;
    bool retried = false, failed = false;
    bool local() const;
  };
  using MenuPtr = std::shared_ptr<Menu>;
  struct Window {
    AppWindows *pc = nullptr;
    Id wid = 0;
    std::string uuid;
    Json info; // KWin's last word about it
    std::vector<MenuPtr> menus;
    Target target;
    Size size;
    std::shared_ptr<Window> parent;
    int timer = 0, settled = 0, pressTimer = 0;
    int64_t resizeUntil = 0;
    Json press;
    bool claimed = false, live = false;
  };
  using W = std::shared_ptr<Window>;

  bool available() const { return info_["state"].is("installed") || info_["state"].is("external"); }
  W find(const std::string &uuid) const;
  W find(const AppWindows *pc, Id wid) const;
  MenuPtr menu(const AppWindows *pc, Id wid) const;
  void said(int proc, const std::string &line);
  void bridgeClosed(int proc, const std::string &why);
  void fail(const std::string &why);
  void event(const Json &m);
  void drag(const Json &m);
  void crossed(const Json &m, const std::optional<Crossing> &c);
  void child(const Json &m);
  W track(AppWindows *pc, const Json &m, const Target &t, W parent);
  void command(const std::string &uuid, const char *cmd, const Json &args = Json());
  void put(const W &w, Json input) { command(w->uuid, "input", Json{{"input", std::move(input)}}); }
  void sync(AppWindows *pc);
  void menuFailed(const MenuPtr &m, const std::string &why);
  void lost(const W &w, const std::string &why);
  bool canControl(const W &w) const;
  void cancel(const W &w);
  void geometry(const W &w);
  void settle(const W &w);
  void clearPress(const W &w);
  bool dialogClick(const W &w, const Json &input);
  void run(const std::string &action);
  void finished(const std::string &action, const std::string &why, const Json *info);
  void changed() const { if (on_.changed) on_.changed(); }
  void log(const std::string &s) const { if (on_.log) on_.log("[KDE windows] " + s); }

  Clock &clock_;
  std::string binary_;
  Hooks on_;
  const bool component_;
  std::vector<W> windows_;
  Id counter_ = 0;
  W receiver_; // what the other computer's mouse and keys go to
  std::string error_, detail_;
  Json info_{{"state", "checking"}}, busy_;
  bool suspended_ = false, closed_ = false;
  std::map<int, std::shared_ptr<Bridge>> bridges_; // proc_ and those that still end
  int proc_ = 0, procs_ = 0, startup_ = 0, stopping_ = 0; // stopping_: act() waits for that one
  int stopTimer_ = 0;
  std::string action_;
  std::shared_ptr<char> alive_ = std::make_shared<char>();
};

#ifdef __linux__
namespace kde { // the real ones; folder: where bridge.py and component.py are
std::shared_ptr<KdeMoves::Bridge> piped(Loop &loop, const std::vector<std::string> &command, KdeMoves::Line said, KdeMoves::Line closed); // closed: what it said on stderr
std::vector<std::string> mayAsk(const std::vector<std::string> &command); // shared/pkexec.js
std::shared_ptr<KdeMoves::Bridge> bridge(Loop &loop, const std::string &folder, KdeMoves::Line said, KdeMoves::Line closed);
void check(Loop &loop, const std::string &binary, std::function<void(const std::string &why, const std::string &out)> done);
void component(Loop &loop, const std::string &folder, const std::string &action, std::function<void(const std::string &why, const Json &info)> done);
} // namespace kde
#endif

} // namespace apps
} // namespace td
