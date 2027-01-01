// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the system itself says, for the Mac's app.
// macOS's Universal Control moves the pointer to another Mac at the same edges as TwinDesk: whether it's allowed on this Mac, for the
// note on the Mouse page (shared/universalcontrol.js). Only read, nothing is changed.
#pragma once
#include "json.h"
#include <functional>

namespace td::mac {

struct UniversalControl {
  static constexpr const char *kApp = "/System/Library/CoreServices/UniversalControl.app"; // not there: a macOS without it
  struct Hooks {
    std::function<void(const std::string &path, std::function<void(bool)>)> there;
    std::function<void(const std::vector<std::string> &command, int ms, std::function<void(bool ok, const std::string &out)>)> run;
  };
  static Json parse(const std::string &xml); // `defaults export` of its settings → true: allowed, false: turned off, null: can't tell
  static void read(const Hooks &h, std::function<void(const Json &)> done);
};

// mac/proximity-lock.js consoleUnlocked: the screen is this person's and not locked. What `ioreg -n Root -d 1` says, without starting it.
bool consoleUnlocked();

} // namespace td::mac
