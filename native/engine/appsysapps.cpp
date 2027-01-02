// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The sysApps page call in ipc.js, and what only TwinDesk without Node.js has: names and icons, copies here, adb's shell in a
// terminal. No serial is remembered between calls.
#include "appsysapps.h"
#include "js.h"
#include "places.h"

namespace td {
namespace {
std::function<std::string()> serialOf(std::function<PhoneBridge *()> bridge) {
  return [bridge = std::move(bridge)] {
    auto b = bridge();
    return b && b->ready() ? b->serial() : std::string();
  };
}
std::function<void(adb::Args, int, Adb::Done)> runOf(std::function<Adb *()> adb) {
  return [adb = std::move(adb)](adb::Args args, int ms, Adb::Done done) {
    if (auto a = adb())
      a->run(std::move(args), std::move(done), ms);
    else
      done({-1, "", "Turn on wireless debugging for the phone first"});
  };
}
}
AppSysApps::AppSysApps(const AppPart &p, Hooks h)
    : p_(p), h_(std::move(h)), apps_(SysApps::Hooks{serialOf(h_.bridge), runOf(h_.adb)}),
      keep_(p_.loop, AppKeep::Hooks{serialOf(h_.bridge), h_.phone, runOf(h_.adb), [this] { return p_.window.ask("folder", Json{{"name", "documents"}}).s(); }}) {}

// It's on the phone still, for its other users at least; else from the copy here.
void AppSysApps::restore(const std::string &pkg, SysApps::Done done) {
  apps_.restore(pkg, [this, pkg, done = std::move(done)](Json r) {
    if (r["ok"].yes()) return done(std::move(r));
    keep_.install(pkg, [done, r](Json x) { done(x["ok"].yes() ? std::move(x) : r); });
  });
}
bool AppSysApps::call(const std::string &name, const Json &args, SysApps::Done done) {
  if (name != "sysApps") return false;
  auto &o = args.at(0);
  auto pkg = o["pkg"] ? js::str(o["pkg"]) : "";
  if (o["a"].is("remove"))
    apps_.remove(pkg, std::move(done));
  else if (o["a"].is("restore"))
    restore(pkg, std::move(done));
  else if (o["a"].is("names"))
    keep_.names(std::move(done));
  else if (o["a"].is("backups"))
    keep_.kept(std::move(done));
  else if (o["a"].is("backup"))
    keep_.backup(pkg, std::move(done));
  else if (o["a"].is("folder")) {
    const std::string dir = keep_.folder(), bad = places::folder(dir);
    if (bad.empty()) p_.window.send("open", Json{{"path", dir}});
    done(bad.empty() ? Json{{"ok", true}} : Json{{"ok", false}, {"error", bad}});
  } else if (o["a"].is("shell")) {
    auto b = h_.bridge();
    auto a = h_.adb();
    if (!a || !b || !b->ready() || a->bin().empty()) return done(Json{{"ok", false}, {"error", "Turn on wireless debugging for the phone first"}}), true;
    h_.shell(a->bin(), b->serial(), h_.phone(), std::move(done));
  } else
    apps_.list(std::move(done));
  return true;
}
} // namespace td
