// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The other computer's apps here (shared/papps-mesh.js, {linux,windows}/peerapps.js): each of their windows, and each menu of one, is a
// window of Share screen's viewer (`tdscreen view app`), so it's shown, controlled and falls back as a shared screen is (screens.h).
// Selecting another device leaves the windows there are with theirs.
#pragma once
#include "apppart.h"
#include "child.h"
#include "peerapps.h"

namespace td {
class AppPeerApps {
public:
  using Done = std::function<void(const Json &)>;
  struct Hooks {
    std::function<void()> front; // one of the windows has the keys, or no longer: focused(). May be missing
    std::string os, program; // program: tdscreen
    std::function<std::string()> selected;
    std::function<std::string(const std::string &)> name, address;
    std::function<void(const std::string &, const Json &)> popup;
    std::function<std::string(const std::string &, const Json &)> text;
    std::function<void(std::function<void(const Json &)>)> pointer; // where it is, in the desktop's points
    std::function<void(Done)> ownApps;
    std::function<void(const std::string &, const Json &)> dock; // a Mac's
  };
  AppPeerApps(AppPart p, Hooks h) : p_(std::move(p)), h_(std::move(h)) {}
  AppPeerApps(const AppPeerApps &) = delete;
  ~AppPeerApps();
  void welcome(const std::string &id, const std::string &os);
  void closed(const std::string &id);
  bool message(const Json &, const std::string &from); // false: not for one of these windows
  bool call(const std::string &, const Json &, Done);
  void launch(const Json &app); // on the selected one
  void apply();
  void acceptReZume(bool);
  void driven(bool);
  bool focused() const;
  bool returnFocused(const std::string &id);
  bool returnWindow(double window); // the system's number of one
  int open() const;
  Json docked() const; // a Mac's Dock: each app with windows here, {key, id, name, icon, titles}
  void docked(const std::string &key, const std::string &what, int n); // its icon said: activate, focus, quit
  Json view() const;

private:
  using S = std::string;
  using Id = PeerApps::Id;
  struct Window {
    std::unique_ptr<Child> child;
    Json info, title;
    int number = 0;           // which program
    Json at;                  // as it says: `place`
    double system = 0;        // the system's number
    Json session, n;          // WebRTC's or TdStream's, now, and which try of it
    int line = 0;             // the viewer's number for it
    S app, icon;              // whose icon it has
    int64_t front = 0;        // when it was last
  };
  struct Unit {
    S id, os;
    std::map<Id, Window> windows;
    std::unique_ptr<PeerApps> apps;
  };
  AppPart p_;
  Hooks h_;
  std::list<Unit> units_;
  int number_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  Unit *unit(const S &);
  const Unit *unit(const S &id) const { return const_cast<AppPeerApps *>(this)->unit(id); }
  Unit *ensure(const S &);
  void window(Unit &, Id, const S &, const Json &);
  void open(Unit &, Id, Window &, const Json &at);
  void tell(Window &, const Json &);
  void said(Unit &, Id, const Json &);
  void limit(Window &);
  void dress(Unit &, Window &);
  Json display(const Json &at, bool pixels) const; // the monitor there; none: the main one
};
} // namespace td
