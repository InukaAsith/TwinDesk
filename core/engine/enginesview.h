// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General › Advanced › Engines in use, while connected: shared/engines.js.
#pragma once
#include "json.h"
#include <optional>

namespace td::engines {

// lane: Lane::pulse's, none: no lane; tcp: TCP was chosen.
struct Session {
  bool ble = false;
  std::string address;
  std::optional<int> lane;
  bool tcp = false;
};
// net: NetLink's view; lan: what the network runs through; files: Files::describe; engine: Fx2::state; screen: {codec, encoder} or null.
Json view(const Session &s, const Json &net, const std::string &lan, const Json &files, const std::string &engine, const Json &screen);

} // namespace td::engines
