// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Mesh managers are available only in Multi-device, on every edition.
#pragma once
#include "apppart.h"
#include "devlocal.h"
#include "meshmgr.h"

namespace td {
class AppMeshMgr {
public:
  struct Hooks {
    std::string self, os; // linux, win, mac
    bool fullKvm;
    DevLocal &local;
    std::function<std::string()> name;
    std::function<Json()> peers;                    // hub.peers({ indirect: true })
    std::function<std::vector<std::string>()> mesh; // connected, with mesh
    std::function<bool(const std::string &)> wake;
    std::function<void()> unlockChanged;
  };
  AppMeshMgr(AppPart, Hooks);
  AppMeshMgr(const AppMeshMgr &) = delete;
  void welcome(const std::string &id) {
    if (mgr_) mgr_->welcome(id);
  }
  void closed(const std::string &id) {
    if (mgr_) mgr_->closed(id);
  }
  void tick() {
    if (mgr_) mgr_->tick();
  }
  bool message(const Json &, const std::string &);
  bool call(const std::string &, const Json &, std::function<void(const Json &)>);
  Json view() const { return mgr_ ? mgr_->view() : Json(); }
  bool mayUnlock(const std::string &id) const { return mgr_ && mgr_->mayUnlock(id); }
  bool canManage() const { return mgr_ && (h_.fullKvm || h_.os == "mac"); }
  void apply();

private:
  AppPart p_;
  Hooks h_;
  std::string grants_;
  std::unique_ptr<MeshMgr> mgr_;
};
} // namespace td
