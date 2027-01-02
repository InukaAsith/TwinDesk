// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Connection page for the active phone, one device or several.
#pragma once
#include "appkeep.h"
#include "apppart.h"
#include "phonebridge.h"
#include "sysapps.h"

namespace td {
class AppSysApps {
public:
  struct Hooks {
    std::function<PhoneBridge *()> bridge;
    std::function<Adb *()> adb;
    std::function<std::string()> phone; // the selected one's name
    std::function<void(const std::string &adb, const std::string &serial, const std::string &name, SysApps::Done)> shell; // adb's, in the system's terminal app
  };
  AppSysApps(const AppPart &, Hooks);
  bool call(const std::string &, const Json &, SysApps::Done);

private:
  void restore(const std::string &pkg, SysApps::Done);
  const AppPart p_;
  const Hooks h_;
  SysApps apps_;
  AppKeep keep_;
};
} // namespace td
