// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's apps on another one: the list it may open (shared/apps-offer.js), every window of an app opened that way sent
// on its own, menus over their windows, what's typed and clicked in one, and Move windows, a window taken across the edge and
// kept out of sight here meanwhile (shared/movewin.js, mac/movewin.js). Windows and Linux: */pcapps.js; the Mac: mac/appsend.js.
#pragma once
#include "json.h"
#include "loop.h"
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace td::apps {

using Done = std::function<void(const std::string &why, const Json &v)>; // why: empty when it worked
using Request = std::function<void(const char *cmd, Json args, Done)>;
using Send = std::function<void(const Json &)>;
using Id = double; // a window's, or a process's, as the helper numbers them

std::vector<std::string> hiddenIds(const Json &v); // normHidden

// Which apps are offered, and the list again to a device that has one when that changes.
class Offer {
public:
  struct Hooks {
    std::function<Json()> hidden;
    std::function<bool()> allowed, connected;
    std::function<void()> list;
  };
  Offer(Clock &clock, Hooks hooks) : clock_(clock), on_(std::move(hooks)) {}
  ~Offer() { clock_.cancel(timer_); }
  Offer(const Offer &) = delete;
  Json shown(const Json &apps) const;
  bool has(const std::string &id) const;
  void asked() { told_ = key(); }
  void changed();
  void reset();

private:
  std::string key() const;
  Clock &clock_;
  Hooks on_;
  std::optional<std::string> told_; // none: it hasn't asked
  int timer_ = 0;
};

// An app followed: the other computer opened it, or ReZume sent it (rz).
struct Followed {
  std::string id, exe, cls;
  std::set<Id> pids, before, beforePids, skip;
  int64_t since = 0, lastSeen = 0;
  bool had = false, rz = false, noSnapshot = false;
  std::optional<std::pair<Id, Id>> folder; // Windows' Explorer: one window and its process
};
struct Moved { // where it was
  Id wid = 0, pid = 0;
  double x = 0, y = 0, w = 0, h = 0;
  bool out = false; // on a screen while it's used from over there
  int timer = 0;
};

class KdeMoves;

// Windows and Linux.
class AppWindows {
public:
  enum System { Linux, Windows };
  struct Hooks {
    Request request;                                             // the helper
    std::function<void(const char *cmd, Json args)> helper;      // … without an answer
    Send send;                                                   // to the other computer
    std::function<bool()> connected, bluetooth, allowed, inputAllowed;
    std::function<Json()> settings;                              // all of them: pcApps, pcScreen, monitor
    std::function<void(Done)> list;                              // Linux: desktopapps' list; Windows: Get-StartApps' answer
    std::function<void(const Json &app, std::function<void(const std::string &)>)> icon; // Linux
    std::function<void(const Json &app, Done)> launch;           // {pid, exe}
    std::function<std::pair<Id, std::string>(Id pid)> process;   // Linux: its parent and program
    std::function<Json(const Json &w)> area;                     // {maxW, maxH} of the monitor it's on; null: unknown
    std::function<std::pair<double, double>()> cursor;           // in the helper's pixels
    std::function<double()> fps;
    std::function<int(const Json &opts)> start;                  // Sender's
    std::function<void(int session)> stop;
    std::function<void(int session, const Json &inset)> inset;
    // RemoteInput's: move and raise (none: not raised) are for this window; force: a moved one
    std::function<void(const Json &m, std::function<void(double, double)> move, std::function<void()> raise, bool force)> input;
    std::function<void()> release, changed;
    // KDE's own moving on Wayland (kdemoves.h), which outlives this; what it needs of a device.
    KdeMoves *kde = nullptr;
    std::function<std::string()> device;                         // its id
    std::function<void(int session, const Json &info)> geometry; // of what's captured: WindowSender's
  };
  AppWindows(Clock &clock, System system, bool wayland, Hooks hooks);
  ~AppWindows();
  AppWindows(const AppWindows &) = delete;

  void welcome();
  void closed();
  bool message(const Json &m); // papp.*, papps.list and in.* with a wid; whether it was one of ours
  void shown();       // the helper: a window came or went
  void helperReady(); // … it's there (again)
  void state(int session, const std::string &status, const std::string &error = {});
  void accept(bool yes) { accepts_ = yes; } // MeshMoves
  void apply(); // a setting changed
  void own(Done done); // all apps, also the hidden
  void moveOut(Id wid, std::optional<std::pair<double, double>> from, std::function<void(bool)> done);
  void bringBack(std::optional<Id> wid = {}, bool home = false);
  bool canAdopt() const { return !wayland_; }
  bool adopt(const std::string &app); // Windows: its program; Linux: its WM_CLASS
  void unadopt(const std::string &app = {});
  void shutdown();
  Json view() const;
  size_t moved() const;

private:
  friend class KdeMoves;
  using A = std::shared_ptr<Followed>;
  using M = std::shared_ptr<Moved>;
  bool windows() const { return system_ == Windows; }
  bool rezumes() const;
  bool current(int64_t generation) const;
  Json setting(const char *k) const { return on_.settings()["pcApps"][k]; }
  KdeMoves *kde() const; // while it does the moving
  bool movable() const; // a window may go there: KdeMoves'
  std::string device() const { return on_.device ? on_.device() : ""; }
  void geometry(Id wid, const Json &info);
  void letGo() { on_.release(); }
  void moveKey();
  A followed(const std::string &id) const;
  void follow(A a);
  void drop(const std::string &id);
  M movedOne(Id wid) const;
  bool movedHere(Id wid) const; // KDE's too
  const Json *window(Id wid) const;
  bool popup(Id wid) const;
  bool unfollow(Id wid);
  void raise(Id wid);
  void apps(Done done);
  void build(Done done);
  void icons(size_t from);
  void built(const std::string &why);
  void sendList();
  void launch(const std::string &id);
  void launchNow(const std::string &id, bool hid, const Json &app, int64_t generation, const Json &now, const Json &min);
  void answer(const std::string &id, bool ok, const std::string &why = {});
  void poll(bool now = false);
  void tick();
  void look();
  void looked();
  void match(Json all);
  void touch(Id wid);
  void sync(Json list);
  void input(const Json &m);
  std::function<void(const std::string &, const Json &)> safe(Done d) const;

  Clock &clock_;
  const System system_;
  const bool wayland_;
  Hooks on_;
  Offer offer_;
  bool accepts_ = false, stopped_ = false, ticking_ = false, again_ = false;
  int64_t generation_ = 0, appsAt_ = 0;
  Json apps_;
  std::map<std::string, std::string> icons_;
  std::vector<Done> building_;
  std::vector<A> launched_;
  std::vector<M> moved_;
  Json windows_ = Json::List{};
  std::vector<std::pair<Id, int>> streams_;
  std::set<Id> failed_;
  std::set<std::string> pending_;
  Id raised_ = -1;
  int timer_ = 0;
  std::string sent_, message_;
  std::shared_ptr<char> alive_ = std::make_shared<char>();
};

// The Start menu's apps from Get-StartApps' answer: no uninstallers, help or websites. folder: what a known folder's id
// stands for ("": it's not on this computer).
Json startApps(const Json &raw, const std::function<std::string(const std::string &id)> &folder);

// The Mac. Sizes are points; a list entry's are pixels.
class MacApps {
public:
  struct Hooks {
    Request request;
    std::function<void(const char *cmd, Json args)> helper;
    Send send;
    std::function<bool()> connected, bluetooth, allowed;
    std::function<bool()> swap;     // Ctrl and Cmd change places
    std::function<Json()> settings; // all of them: apps, bitrateMbps
    std::function<Json()> displays; // [{x, y, w, h, main, scale, workW, workH}]
    std::function<Json()> virtualBounds; // the virtual display's {x, y}; null: there's none
    std::function<void(bool want, std::function<void()>)> hold; // the virtual display for moved windows; may be missing
    std::function<std::pair<double, double>()> cursor;
    std::function<double()> fps; // the main display's
    std::function<int(const Json &opts)> start;
    std::function<void(int session)> stop;
    std::function<void()> changed;
  };
  MacApps(Clock &clock, Hooks hooks);
  ~MacApps();
  MacApps(const MacApps &) = delete;

  void client(); // a device is there
  void closed(); // … gone, and none came after it
  bool message(const Json &m);
  void helperReady() { moveKey(); }
  void state(int session, const std::string &status);
  void accept(bool yes) { accepts_ = yes; }
  void apply();
  void own(std::function<void(const Json &)> done);
  void moveOut(Id wid, Id pid, std::function<void(bool)> done);
  void bringBack(std::optional<Id> wid = {}, bool home = false);
  void adopt(const std::string &id, std::function<void(bool)> done);
  void unadopt(const std::string &app = {});
  void shutdown();
  Json view() const;

private:
  using A = std::shared_ptr<Followed>;
  bool rezumes() const;
  Json setting(const char *k) const { return on_.settings()["apps"][k]; }
  void moveKey();
  A followed(const std::string &id) const;
  void drop(const std::string &id);
  Moved *movedOne(Id wid);
  const Json *window(Id wid) const;
  bool popup(Id wid) const;
  bool unfollow(Id wid);
  void focus(Id wid);
  void quiet(const char *cmd, Json args);
  void sendList();
  void launch(const std::string &id);
  void poll();
  void tick();
  void match(const Json &all);
  Json entry(const Json &w, const std::string &id);
  void holdDisplay();
  void sync(Json list);
  void input(const Json &m);
  std::function<void(const std::string &, const Json &)> safe(Done d) const;

  Clock &clock_;
  Hooks on_;
  Offer offer_;
  bool accepts_ = false, holding_ = false, held_ = true; // held_: the display is as it was last asked for
  std::vector<std::function<void()>> onHeld_;
  std::vector<A> launched_;
  std::vector<Moved> moved_;
  Json windows_ = Json::List{};
  std::map<Id, Json> bounds_;
  std::vector<std::pair<Id, int>> streams_;
  std::set<Id> failed_;
  Id front_ = -1;
  int timer_ = 0, holdTicket_ = 0;
  std::string sent_;
  std::shared_ptr<char> alive_ = std::make_shared<char>();
};

// Move windows in Multi-device: shared/mesh-movewin.js. The window goes to the device the pointer went to, and what each said
// about taking windows is known, also from before it was the selected one.
class MeshMoves {
public:
  struct Hooks {
    std::function<std::string()> selected;
    std::function<bool(const std::string &id)> select;
  };
  explicit MeshMoves(Hooks h) : on_(std::move(h)) {}
  void policy(const std::string &from, const Json &m) { accepts_[from] = m["accept"].yes(); }
  void closed(const std::string &id) { accepts_.erase(id); }
  bool accepts(const std::string &id) const { const auto a = accepts_.find(id); return a != accepts_.end() && a->second; }
  // to: where the pointer crossed to, "": the selected one. It's selected, then told what it said. false: it isn't connected.
  bool ready(const std::string &to, const std::function<void(bool)> &set) {
    const std::string now = on_.selected(), id = to.empty() ? now : to;
    if (id.empty() || (id != now && !on_.select(id))) return false;
    if (const auto a = accepts_.find(id); a != accepts_.end()) set(a->second);
    return true;
  }

private:
  const Hooks on_;
  std::map<std::string, bool> accepts_;
};

} // namespace td::apps
