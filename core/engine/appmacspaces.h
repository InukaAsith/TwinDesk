// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A Mac's desktops (Spaces) and displays for who watches its screen, joined to the app: what screen.state says of them, screen.space,
// screen.desktops, screen.preview.want and a display picked there (mac/main.js and mac/mesh/main.js sendScreenState, previewSample,
// onPreviewWant, mirrorDisplay; mac/services.js). The work itself is macspaces.h's and displayshots.h's.
#pragma once
#include "displayshots.h"
#include "macspaces.h"
#include <map>

namespace td::mac {

// mac/console-lock.js: each who's at the screen, {kCGSSessionOnConsoleKey, kCGSSessionUserIDKey, kCGSessionLoginDoneKey, CGSSessionScreenIsLocked}.
Json lockedConsole(const Json &users, double uid); // true, false, or null: can't tell, and nothing is taken then
Json consoleLocked(); // now, read from the system

class Spaces {
public:
  struct Raw { // one connection as the session has it. of: what it belongs to, the same while it only moves to another socket
    std::shared_ptr<const void> of;
    const void *ws = nullptr, *alt = nullptr;
    bool authed = false, released = false, open = false;
  };
  struct Line { // link: we went there; ctx: it came here
    Raw link, ctx;
    bool linkUp = false, hostUp = false;
  };
  struct Hooks {
    std::function<void(const char *cmd, Json args, int ms, spaces::Done)> request; // the helper. ms 0: its usual wait
    std::function<std::vector<std::string>()> ids;       // the connected ones
    std::function<std::optional<Line>(const std::string &id)> line;
    std::function<Json(const std::string &id)> screen;   // PcScreen::seen; null: it has none
    std::function<Json()> displays;                      // [{id, label, primary, virtual, w, h}]
    std::function<bool()> held;                          // this Mac's apps are on the virtual display
    std::function<bool()> remote, input, home, sharing;  // input: theirs is let in; home: our pointer is here
    std::function<void(const std::string &id, const Json &)> send;
    std::function<Json()> locked;
    std::function<void()> change;
    std::function<void(const std::string &id)> again;    // its screen.state once more: its list is old
    std::function<void(const Json &displayId, bool start)> mirror; // that display, for the one who watches; start: nothing is shared yet
  };
  Spaces(Clock &clock, Hooks h, bool several);

  void state(const std::string &id, Json &m); // screen.state's own
  void sent() { shots_.kick(); }              // … is out, or nothing of it changed
  bool message(const std::string &id, const Json &m, const void *ws); // true: it was for us
  void came(const std::string &id), gone(const std::string &id);
  void locked() { shots_.cancel(true); }

private:
  Json viewed(const std::string &id);
  Json offer() const;
  std::shared_ptr<spaces::Session> session(const std::string &id);
  spaces::Who conn(const std::string &id, const Raw &r);
  spaces::Who from(const std::string &id, const void *ws);
  spaces::Still gate(const spaces::Who &c);
  std::optional<DisplayShots::Sample> sample(const std::string &id);
  void want(const std::string &id, const Json &m, const void *ws);
  bool pick(const std::string &id, const Json &m);

  struct Known {
    std::weak_ptr<const void> of;
    spaces::Who conn;
  };
  const Hooks on_;
  const bool several_;
  std::map<const void *, Known> conns_;
  std::map<std::string, std::shared_ptr<spaces::Session>> sessions_;
  std::map<std::string, spaces::Slot> views_;
  std::string sheet_; // whose sheet asked for pictures last: one at a time
  bool asked_ = false;
  spaces::SpaceLook look_;
  spaces::SpaceSwitch switch_;
  spaces::DesktopRefresh refresh_;
  DisplayShots shots_;
};

} // namespace td::mac
