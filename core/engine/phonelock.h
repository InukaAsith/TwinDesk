// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The lock screen of a phone, seen and opened through adb for its window here: lockState, openPad, unlock and windowLock of
// shared/devadb.js. No bypass: the PIN or password is still needed.
#pragma once
#include "adb.h"
#include <optional>

namespace td::phonelock {

struct Shell {
  std::function<void(const std::string &line, int ms, Adb::Done)> run;
  std::function<void(int ms, std::function<void()>)> wait;
};
struct State {
  bool locked = false, secure = true;
};
void state(const Shell &sh, std::function<void(std::optional<State>)> done); // none: it can't be told
// why: "" opened, pin (it wants one), wrong (still locked), chars (it can't be typed), adb (no answer)
void unlock(const Shell &sh, const std::string &pin, std::function<void(const std::string &why)> done);

struct Finger { // Touch ID or Windows Hello (shared/phonekey.js)
  std::string kind; // "": it can't now
  std::function<void(std::function<void(bool ok, const std::string &why)>)> open;
};
// A window's {t: lockcheck} and {t: nav, key: unlock, pin | finger}, answered as {lock: …}. False: m is something else. sh without run: no adb.
bool window(const Shell &sh, const Finger &finger, const Json &m, std::function<void(const Json &)> send);

} // namespace td::phonelock
