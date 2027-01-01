// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Connection page for the active phone, one device or several.
#pragma once
#include "apppart.h"
#include "phonebridge.h"
#include "sysapps.h"

namespace td {
class AppSysApps {
public:
  struct Hooks {
    std::function<PhoneBridge *()> bridge;
    std::function<Adb *()> adb;
  };
  AppSysApps(const AppPart &, Hooks);
  bool call(const std::string &, const Json &, SysApps::Done);

private:
  SysApps apps_;
};
} // namespace td
