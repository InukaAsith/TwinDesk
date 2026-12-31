// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Receive AirPlay in TwinDesk without Node.js (shared/airplay/viewer.js): the receiver (airplayhost.h) with today's window, viewer.html.
// Pictures and sound go from the receiver's thread into the window's pipe, never through the main thread. The Mac has its own receiver.
#pragma once
#include "airplayhost.h"
#include "apppart.h"

namespace td {

class AppAirplay {
public:
  using T = std::function<std::string(const std::string &key, const Json &vars)>;
  AppAirplay(AppPart part, std::function<std::string()> name, T t);
  AirPlayHost &host() { return *host_; }

private:
  class Win;
  const AppPart p_;
  Win *win_ = nullptr; // the host's
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  std::unique_ptr<AirPlayHost> host_; // first to go
};

} // namespace td
