// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The one map of the mesh, as */mesh/layout-sync.js keeps it: stored here, edited from any device, sent to the others, and with
// it every device's monitors. The rules are in layout.h. engine/test/layoutsync.js holds it against the JavaScript one.
#pragma once
#include "cliprules.h"
#include "layout.h"

namespace td {

Json normalizeDisplays(const Json &list); // another device's report made a clean list: shared/screen-mesh.js

class LayoutSync {
public:
  struct Options {
    std::string self;
    int64_t start = 0; // the time: the numbers of what's sent count from it
    std::function<std::vector<clip::PoolPeer>()> peers; // the connected devices that speak the mesh
    Json stored; // settings.layout
    std::function<void(const Json &)> store;
    std::function<Ids()> knownIds; // paired, or known through those
    IdIs canDrive = [](const std::string &) { return true; };
    IdIs endsChain = [](const std::string &) { return false; }; // a phone
    IdIs online = [](const std::string &) { return true; }; // here or through another device
    std::function<Json()> myDisplays = [] { return Json(Json::List{}); };
    Json keptDisplays; // the others' { id: displays }, for when they're away
    std::function<void(const Json &)> keepDisplays;
    std::function<Json()> phoneDisplays = [] { return kNone; }; // { id: displays } of the phones connected here
    Json legacyEdges; // settings.kvm.edges, used once
    std::function<void()> onChange = [] {};
  };
  struct EdgeConfig { // for the helper
    std::vector<Side> sides;
    std::string zones;
  };

  explicit LayoutSync(Options o);
  LayoutSync(const LayoutSync &) = delete;
  LayoutSync &operator=(const LayoutSync &) = delete;

  // What comes from other devices.
  void onLayout(const Json &m, const std::string &from);   // t: layout
  void onDisplays(const Json &m, const std::string &from); // t: layout.displays
  void onWelcome(const std::string &id);

  void displaysChanged(); // ours: plugged, turned, scaled
  void phonesChanged();   // a phone here came, left or turned

  // Where the pointer goes. `id`, `from`: empty for this device.
  Json allDisplays() const;
  world::World world() const;
  world::Stretches stretches(const std::string &id = "") const;
  EdgeConfig edgeConfig(const IdIs &only, const std::string &id = "") const;
  std::optional<world::Crossed> cross(Side side, double offset, const std::string &from = "") const;
  double land(Side side, double offset, const std::string &dev) const;
  layout::Edges neighbors(const std::string &id = "") const; // on each side, the device with the longest stretch
  std::string across(Side side, const std::string &id = "") const;
  Side sideTo(const std::string &to, const std::string &from = "") const;

  Json get() const; // null: nothing edited yet
  layout::Layout view() const;
  bool skips() const { return layout_.skip; }
  Json state() const; // for the editor

  // A person's edits.
  std::optional<world::Place> move(const std::string &id, double x, double y, double snap = 60);
  bool setWhole(const std::string &id, bool on);
  bool setSkip(bool on);
  bool resetWorld();
  bool place(const std::string &id, double x, double y);
  bool remove(const std::string &id);
  std::string setCells(const Json &cells); // what's wrong with them, or nothing
  bool importIfNewer(const Json &layout);

private:
  struct Now; // the map as it is, for one question
  bool isPhone(const std::string &id) const { return id != o_.self && o_.endsChain(id); }
  bool present(const std::string &id) const { return id == o_.self || o_.online(id); }
  Ids known() const;
  Json phonesNow() const;
  void publishDisplays();
  void publish();
  void commit(const layout::Layout &l);
  void adopt(layout::Layout l);
  const std::string &orSelf(const std::string &id) const { return id.empty() ? o_.self : id; }

  Options o_;
  clip::Pool pool_, dpool_;
  Json displays_ = kNone; // the others'
  std::string phonesKey_;
  layout::Layout layout_;
  mutable std::string memoKey_; // the world is worked out again only when something changed
  mutable world::World memo_;
};

} // namespace td
