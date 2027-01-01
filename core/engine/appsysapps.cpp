// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The sysApps page call in ipc.js. No serial is remembered between calls.
#include "appsysapps.h"
#include "js.h"

namespace td {
AppSysApps::AppSysApps(const AppPart &, Hooks h)
    : apps_(SysApps::Hooks{[bridge = h.bridge] {
                             auto b = bridge();
                             return b && b->ready() ? b->serial() : std::string();
                           },
                           [adb = h.adb](adb::Args args, int ms, Adb::Done done) {
                             if (auto a = adb())
                               a->run(std::move(args), std::move(done), ms);
                             else
                               done({-1, "", "Turn on wireless debugging for the phone first"});
                           }}) {}
bool AppSysApps::call(const std::string &name, const Json &args, SysApps::Done done) {
  if (name != "sysApps") return false;
  auto &o = args.at(0);
  auto pkg = o["pkg"] ? js::str(o["pkg"]) : "";
  if (o["a"].is("remove"))
    apps_.remove(pkg, std::move(done));
  else if (o["a"].is("restore"))
    apps_.restore(pkg, std::move(done));
  else
    apps_.list(std::move(done));
  return true;
}
} // namespace td
