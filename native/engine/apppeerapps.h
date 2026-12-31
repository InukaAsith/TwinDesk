// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/papps-mesh.js. Selecting a different device leaves existing viewers on their original link.
#pragma once
#include "apppart.h"
#include "peerapps.h"

namespace td {
class AppPeerApps {
public:
  using Done = std::function<void(const Json &)>;
  struct Hooks {
    std::string os;
    std::function<std::string()> selected, language;
    std::function<std::string(const std::string &)> name;
    std::function<void(const std::string &, const Json &)> popup;
    std::function<std::string(const std::string &, const Json &)> text;
    std::function<Json()> pointer;
    std::function<void(Done)> ownApps;
    std::function<void(const std::string &, const Json &)> dock;
  };
  AppPeerApps(AppPart p, Hooks h) : p_(std::move(p)), h_(std::move(h)) {}
  AppPeerApps(const AppPeerApps &) = delete;
  ~AppPeerApps();
  void welcome(const std::string &id, const std::string &os);
  void closed(const std::string &id);
  bool message(const Json &, const std::string &from);
  bool call(const std::string &, const Json &, Done);
  void apply();
  void acceptReZume(bool);
  void driven(bool);
  bool focused() const;
  bool returnFocused();
  bool returnWindow(int page);
  Json view() const;

private:
  using S = std::string;
  using Id = PeerApps::Id;
  struct Window {
    std::unique_ptr<Pages::Page> page;
    Json info, inset;
    bool focused = false, minimized = false;
    int width = 0, height = 0;
  };
  struct Unit {
    S id, os;
    std::map<Id, Window> windows;
    std::unique_ptr<PeerApps> apps;
  };
  AppPart p_;
  Hooks h_;
  std::list<Unit> units_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  Unit *unit(const S &);
  Unit *ensure(const S &);
  void window(Unit &, Id, const S &, const Json &);
  void event(Unit &, Id, const S &, const Json &);
  void limit(Window &);
  Json area(const Json &) const;
};
} // namespace td
