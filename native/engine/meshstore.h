// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// {linux,windows,mac}/mesh/store.js: the files of the app with several devices. It starts from what was paired in the
// one with a single device and never writes that one's. Each joins once (multi.json `imported`): one forgotten here
// stays forgotten, and one paired again there (a new token) joins again.
#pragma once
#include "store.h"

namespace td {

class MeshStore {
public:
  explicit MeshStore(Store s, bool mac = false, bool kept = false) : s_(std::move(s)), mac_(mac), kept_(kept) {} // kept: what's paired stays as it is (the login screen, machine.cpp)
  // pairings.json (Mac: hosts.json, kept as hosts-mesh.json): the hosts this computer dials.
  // paired.json, kept as paired-mesh.json: the devices that dial this one.
  Json read(const std::string &name, Json other = Json()) const;
  bool write(const std::string &name, const Json &v) const { return (kept_ && pairings(name)) || s_.write(mine(name), v); }
  void remove(const std::string &name) const {
    if (kept_ && pairings(name)) return;
    if (name != "pairing.json" && name != "paired.json" && !(mac_ && name == "hosts.json")) s_.remove(name);
  }

private:
  static bool pairings(const std::string &n) { return n == "pairings.json" || n == "pairing.json" || n == "paired.json" || n == "paired-mesh.json"; }
  std::string mine(const std::string &name) const { return name == "paired.json" ? "paired-mesh.json" : mac_ && name == "hosts.json" ? "hosts-mesh.json" : name; }
  Json::List imported(const char *kind) const;
  void remember(const char *kind, const Json &key) const;
  Json merged(const std::string &name, const char *kind, const char *key, Json other) const;
  Json host(Json other) const;
  const Store s_;
  const bool mac_, kept_;
};

} // namespace td
