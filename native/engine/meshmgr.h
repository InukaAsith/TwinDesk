// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mesh-mgr.js and mesh-view.js. Only announcements use the pools.
#pragma once
#include "cliprules.h"

namespace td {
class MeshMgr {
public:
  using Done = std::function<void(Json)>;
  struct Hooks {
    std::string self, os;
    bool pro = false, canManage = false;
    std::function<std::string()> name;
    std::function<Json()> devices, can, wakes, battery;
    std::function<bool()> locked;
    std::function<bool(const std::string &)> phone, connected, wake;
    std::function<std::vector<std::string>()> mesh;
    std::function<bool(const std::string &, const Json &)> send;
    std::function<void(const std::string &)> power, log;
    std::function<void(const Json &)> save;
    std::function<void()> change;
    std::function<std::string()> suffix;
  };
  MeshMgr(Clock &, Hooks, const Json &settings);
  ~MeshMgr();
  MeshMgr(const MeshMgr &) = delete;
  static Json normalize(const Json &);
  const Json &settings() const { return cfg_; }
  void apply(const Json &);
  bool setOn(bool);
  bool pick(const std::string &, bool);
  bool setUnlock(const std::string &, bool);
  bool answer(const std::string &, const std::string &, bool);
  bool revoke(const std::string &);
  bool mayUnlock(const std::string &) const;
  void act(const std::string &, const std::string &, Done);
  void welcome(const std::string &);
  void closed(const std::string &);
  void tick();
  bool message(const Json &, const std::string &);
  Json view() const;
  Json phoneView() const;

private:
  Clock &clock_;
  Hooks h_;
  clip::Pool mgr_, manage_;
  Json cfg_;
  std::map<std::string, Json> by_, batteries_;
  struct Watch {
    int64_t at;
    std::string key;
  };
  std::vector<std::pair<std::string, Watch>> watchers_;
  struct Pending {
    std::string to;
    int timer;
    Done done;
  };
  std::map<std::string, Pending> waiting_;
  std::set<int> delayed_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  std::string sent_, batterySent_, last_;
  int64_t sentAt_ = 0, batteryAt_ = 0;
  std::vector<clip::PoolPeer> peers() const;
  bool direct(const std::string &) const;
  std::string name(const std::string &) const;
  const Json &device(const std::string &) const;
  bool granted(const std::string &, const std::string &) const;
  bool may(const std::string &, const std::string &) const;
  void offer(const std::string &, const std::string &, bool);
  void heardOffer(const Json &, const std::string &);
  void command(const Json &, const std::string &);
  void finish(const std::string &, Json);
  void save();
  void publish();
  void push();
};
} // namespace td
