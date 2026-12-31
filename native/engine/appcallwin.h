// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The small window for a phone's call (shared/callwin.js) in TwinDesk without Node.js: who's calling with Answer and Decline, then the
// time, Mute, End and where the sound is. Made when a call starts, closed a moment after it ends. One for both kinds of phone: it shows
// the call it was given last.
#pragma once
#include "apppart.h"

namespace td {

class AppCallWin {
public:
  struct From {
    std::function<Json()> view;             // AncsCalls::view, PhoneHub's
    std::function<void(const Json &)> act;  // its buttons
    std::string page;                       // a click on the caller opens this one
    std::function<bool()> quiet = [] { return false; }; // the phone's Do Not Disturb, followed here
  };
  explicit AppCallWin(AppPart part) : p_(std::move(part)) {}
  ~AppCallWin() { p_.loop.cancel(timer_); }
  void update(const From &from); // a call started, changed or ended
  void close();
  bool open() const { return bool(page_); }

private:
  Json view() const;
  void make();
  const AppPart p_;
  From from_;
  std::unique_ptr<Pages::Page> page_;
  int timer_ = 0;
};

} // namespace td
