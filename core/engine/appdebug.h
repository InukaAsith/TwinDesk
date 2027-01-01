// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Debug (General › Debug) in TwinDesk without Node.js, with several devices: this computer's tools (debuglocal.h), asking any device of
// the mesh and answering those that are let in (debugdesk.h), and the other devices' logs, copied here (peerlogs.h).
#pragma once
#include "appfullkvm.h"
#include "appandroid.h"
#include "appseveral.h"
#include "debugdesk.h"
#include "debuglocal.h"
#include "disk.h"
#include "peerlogs.h"
#include "selfupdate.h"

namespace td {

class AppDebug {
public:
  struct Hooks {
    AppLog &log;
    Quiet &quiet;
    AppSeveral &mesh;
    Disk &disk;
    std::string id, version, exe;
    std::function<std::string()> name;
    std::function<Json()> kvm; // the status's part
    std::function<Json(const std::string &id)> lane; // {started, up, rtt}, or null
    std::function<AppAndroid *(const std::string &id)> phone; // an Android phone that's connected here
    std::function<void()> relaunch;
    std::function<SelfUpdate *()> updater; // null: this copy can't update itself
    std::function<void(const std::string &path)> reveal;
    AppFullKvm *fullKvm = nullptr; // that edition only
  };
  AppDebug(AppPart part, Hooks h);
  ~AppDebug();
  AppDebug(const AppDebug &) = delete;
  AppDebug &operator=(const AppDebug &) = delete;

  bool message(const Json &m, const std::string &from); // true: it was for this
  void ignored(const std::string &id, const std::string &type) { if (unknown_[id].size() < 20) unknown_[id].insert(type); } // a message nothing here knows
  bool waits(const std::string &name, const Json &args, const std::function<void(const Json &)> &answer); // what the page asks
  bool call(const std::string &name, const Json &a);
  Json view() const { return desk_->view(); }
  void api(const std::string &what, const Json &body, std::function<void(Json)> done) { desk_->api(what, body, std::move(done)); } // the Local API's
  void bus(const std::string &id, const Json &m); // Verbose log › bus: a type from each once every 10 s

private:
  Json sessions() const;
  std::string route(const std::string &id) const;
  std::optional<PhoneDebug::Hooks> phones();
  const AppPart p_;
  const Hooks h_;
  std::map<std::string, std::set<std::string>> unknown_;
  std::map<std::string, int64_t> said_;
  std::map<int, std::unique_ptr<Program>> shots_;
  int shot_ = 0;
  std::unique_ptr<DebugLocal> local_;
  std::unique_ptr<DebugDesk> desk_;
  std::unique_ptr<PeerLogs> logs_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
