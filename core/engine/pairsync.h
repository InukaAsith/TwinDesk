// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The two-way switches, one setting of both computers and kept for each pair: {linux,windows,mac}/pairsync.js (one device),
// shared/pairsync-mesh.js (several) and shared/consent.js (a device's switch, asked by what serves it).
// Directions are the sender's: 'out' is its things on the other one, so who receives them turns them round.
#pragma once
#include "json.h"
#include <functional>
#include <string>
#include <vector>

namespace td {

using PairPath = std::vector<std::string>; // where in the settings; empty: no such switch here
struct PairFeature {
  std::string name;
  PairPath out, in; // mine there / theirs here
  const PairPath &dir(std::string_view d) const { return d == "out" ? out : in; }
};
struct PairValue { // the same on both
  std::string name;
  PairPath path;
  Json::List allowed;
  bool phone = false; // only with a phone
  std::string feature = {}; // only where the app has it
  bool allows(const Json &v) const;
};
using PairFeatures = std::vector<PairFeature>;
using PairValues = std::vector<PairValue>;
PairFeatures pairFeatures(bool mac, const std::vector<std::string> &only = {});
PairValues pairValues(bool mac);

// One device at a time.
class PairSync {
public:
  struct Options {
    bool mac = false;
    PairFeatures features;
    std::function<Json &()> settings; // .pairSync is kept here
    std::function<void()> save;
    std::function<void(const Json &)> send; // to the device connected now
    std::function<bool()> connected;
    std::function<std::string()> os; // that device's
    std::function<void(const std::string &section, const Json &partial)> set; // into the settings, with what comes of it
    std::function<void(const std::string &feature, const std::string &dir, const Json &v)> apply; // Mac: it's in there already ("value", its name, it)
  };
  explicit PairSync(Options o);
  void welcome(const std::string &id, bool host); // host: we are, ours win
  void closed();
  void message(const Json &m); // pair.sync
  void check(); // with every state push

private:
  PairValues known() const;
  Json values() const;
  Json restorable(Json saved);
  void adopt(const Json &vals);
  void remember(const Json &vals);
  const Options o_;
  const PairValues values_;
  Json last_; // what both have now; null: nothing yet
  std::string peer_;
};

// Every device's pair, told by its own session. The settings hold the one of the device the pages show.
class PairSyncMesh {
public:
  struct Options {
    PairFeatures features;
    PairValues values;
    std::function<Json &()> settings; // .pairSync and .pairAsk
    std::function<void()> save;
    std::function<void(const std::string &id, const Json &)> send;
    std::function<void(const std::string &feature, const std::string &dir, bool on)> setFeature;
    std::function<void(const std::string &name, const Json &v)> setValue;
    std::function<std::string(const std::string &id)> role, os;
    std::function<int64_t()> now;
    std::function<void(const std::string &id)> onPair;
    std::function<void(const std::string &id, const std::string &feature)> onAsk;
  };
  PairSyncMesh(Options o, const std::string &shown);
  void heard(const Json &m, const std::string &id);
  void welcome(const std::string &id);
  void show(const std::string &id);
  void check();
  Json pairOf(const std::string &id);
  // Asked, never taken: another device can't turn on what lets it in here (Terminal's "Let {name} open a terminal").
  Json asks(); // [{id, feature, at}]
  bool answer(const std::string &id, const std::string &feature, bool yes);

private:
  Json &all() { return o_.settings().ref("pairSync"); }
  const PairFeature *feature(const std::string &f) const;
  Json flat(const std::string &f, const std::string &dir) const;
  PairValues valuesFor(const std::string &id) const;
  Json snapshot(const std::string &id) const;
  Json closed(Json pair) const;
  bool has(const std::string &id, const std::string &f, const std::string &dir);
  void ask(const std::string &id, const std::string &f);
  bool unask(const std::string &id, const std::string &f);
  void screen(Json &add, const std::string &id, bool whole);
  void keep(const std::string &id, const Json &add);
  void mirror(const Json &pair, const std::string &id);
  const Options o_;
  std::string shown_; // "": none
  bool mirroring_ = false;
};

// Does this device take that from us, do we take it from there.
class Consent {
public:
  struct Options {
    PairFeatures features;
    std::function<Json &()> settings;
    std::function<std::string()> selected;
    std::function<void(const std::string &id, const Json &)> send;
    std::function<void()> save;
  };
  explicit Consent(Options o) : o_(std::move(o)) {}
  bool get(const std::string &id, const std::string &feature, const std::string &dir) const;
  bool any(const std::vector<std::string> &ids, const std::string &feature, const std::string &dir) const;
  bool set(const std::string &id, const std::string &feature, const std::string &dir, bool on); // false: the selected one's is the settings
  void changed(const std::string &id);
  std::vector<std::function<void(const std::string &id)>> onChange; // "": the settings

private:
  const Options o_;
};

} // namespace td
