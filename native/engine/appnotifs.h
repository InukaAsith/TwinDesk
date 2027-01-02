// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications (notifs.h) in TwinDesk without Node.js: the system's own through the window's program, TwinDesk's pop-ups, and reading
// this computer's.
#pragma once
#include "apppart.h"
#include "board.h"
#include "notifs.h"
#ifdef __linux__
#include "notifylinux.h"
#endif

namespace td {

class AppNotifs {
public:
  // click: {app, appName}, a phone's notification opened. fresh, cleared, removed: Notifs', for Keep history.
  AppNotifs(AppPart part, Board &board, std::function<void(const Json &)> click, std::function<void(const Json &)> fresh, std::function<void()> cleared, std::function<void(const Json &)> removed);
  ~AppNotifs();
  static bool ours(const std::string &t) { return t == "notif" || t.rfind("notif.", 0) == 0; }
  void message(const std::string &from, const Json &m) { all_->message(from, m); }
  void welcome(const std::string &id) { all_->welcome(id); }
  void closed(const std::string &id) { all_->closed(id); }
  bool noted(const Json &m);                 // the shell's {e: note, id, what, …}: true, it was one of these
  bool link(const Json &argv);               // twindesk:copy or twindesk:open, from one of Windows' own: true, it was one
  bool quiet(const std::string &text) { return codes_.quiet(text); } // the clipboard's
  bool waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer); // what the page asks
  Json view() const { return all_->view(); }
  Notifs &all() { return *all_; }
  std::function<void(const Json &)> web; // TwinDesk Web, once it wants them
  std::function<void(bool)> pill;        // TwinDesk's own pill (Pop-ups: capsule) is on the screen, or the last one went: for plugins there too
  bool pills() const { return pills_ > 0; }

private:
  void show(int id, const Json &n); // the system's own, through the shell
  void close(int id);
  const AppPart p_;
  const std::function<void(const Json &)> click_;
  const std::function<void(const std::string &)> copy_; // onto the clipboard
  notif::Codes codes_;
  std::map<int, int> shown_; // the shell's number: ours
  std::string icon_;         // TwinDesk's own
  int pills_ = 0;
  std::unique_ptr<NotifPop> pop_;
#ifdef __linux__
  std::unique_ptr<NotifyWatch> watch_;
  std::unique_ptr<NotifyButtons> buttons_;
#endif
  std::unique_ptr<Notifs> all_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
