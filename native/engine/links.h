// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Multi-device: one Link for each computer we dial, kept in pairings.json (linux|windows/mesh/links.js), and the
// multi-device files beside the one-device ones (mesh/store.js). engine/test/links.js holds it against them.
//
// Two computers that hold each other dial each other: the smaller id at once, the larger one waits 5 s for the other to
// come in. One that came in is the link: ours to it stays down until it's gone.
#pragma once
#include "link.h"
#include "store.h"
#include <optional>

namespace td {

// The multi-device files: what's paired in the one-device app joins once (multi.json, `imported`), and its own files
// are read, never written.
class MeshStore {
public:
  explicit MeshStore(Store s) : s_(std::move(s)) {}
  Json read(const std::string &name, Json other = Json()) const;
  bool write(const std::string &name, const Json &v) const { return s_.write(name == "paired.json" ? "paired-mesh.json" : name, v); }
  void remove(const std::string &name) const {
    if (name != "pairing.json" && name != "paired.json") s_.remove(name);
  }

private:
  Json::List imported(const char *kind) const;
  void remember(const char *kind, const Json &key) const;
  Json hosts(Json other) const;
  Json guests(Json other) const;
  const Store s_;
};

using LinkPtr = std::shared_ptr<Link>;

class Links {
public:
  struct Options {
    std::string id, name;
    bool win = false;
    int inboundWait = 5000;
    std::function<bool(const std::string &id)> guest; // it's paired to dial us too (hostpair.js)
    std::function<bool(const std::string &id)> here; // it's connected to our server now
    std::function<Json(const std::string &id)> resolve; // where discovery sees it, or null
    std::function<bool()> tailnet;
    std::function<void(Json &, bool ble)> hello;
  };
  struct Events {
    std::function<void(const LinkPtr &)> add, change, closed;
    std::function<void(const std::string &id)> remove;
    std::function<void(const LinkPtr &, const Json &)> welcome;
  };

  Links(Loop &loop, Quiet &quiet, MeshStore store, Options o, Events on);
  ~Links();
  Links(const Links &) = delete;
  Links &operator=(const Links &) = delete;

  std::vector<LinkPtr> list() const;
  LinkPtr get(const std::string &id) const;
  const Link::PairState *pairState() const { return pairing_ ? pairing_->pairState() : nullptr; }

  void start();
  void close(); // for good; what's stored stays
  bool startPairing(const Link::Target &t); // one at a time
  void confirmCode();
  void cancelPair();
  void forget(const std::string &id);
  // A computer that one we trust introduced: {macId, macName, os, fp, port, addrs, token}. "added", "updated", … or "".
  std::string addGrant(const Json &grant);
  void setBusy(const std::string &id, std::optional<bool> on); // none: as it is by itself, busy when it's the only one

  // From our server: a device that dialled us came in, said goodbye, has gone.
  void inboundConnected(const std::string &id);
  void parted(const std::string &id);
  void inboundDisconnected(const std::string &id);

  void useBle(std::shared_ptr<Link::Ble> ble);
  std::vector<LinkPtr> bleMissing() const; // Windows: last reached over Bluetooth, away now, not by hand
  bool bleLive() const;
  void setBleInput(decltype(Link::Options::route) fn); // Windows: mouse and keyboard over Bluetooth; nullptr: off
  void bleAgain();

private:
  struct Others { // an introduced computer's addresses, tried in turn until it answers
    std::vector<std::string> addresses;
    int port = 0;
    size_t at = 0;
  };
  LinkPtr make(Json entry);
  std::string idOf(const LinkPtr &l) const { return l && l->pairing() ? l->pairing()["macId"].s() : ""; }
  bool blocked(const LinkPtr &l);
  bool busy(const LinkPtr &l) const;
  Json resolve(const std::string &id);
  void save(const LinkPtr &l, const Json &p);
  void drop(const LinkPtr &l);
  void put(const Json &entry);
  void erase(const std::string &id);
  void bury(LinkPtr l); // it may be in the middle of telling us something: gone at the next turn
  bool isInbound(const std::string &id) const { return inbound_.count(id) > 0; }

  Loop &loop_;
  Quiet &quiet_;
  const MeshStore store_;
  const Options o_;
  const Events on_;
  std::shared_ptr<Link::Ble> ble_;
  decltype(Link::Options::route) bleInput_;
  Json::List entries_;
  std::vector<std::pair<std::string, LinkPtr>> links_; // in the order they came
  LinkPtr pairing_; // the one being paired, not a host yet
  std::set<std::string> inbound_;
  std::map<std::string, int64_t> waitSince_;
  std::map<std::string, bool> busy_;
  std::map<std::string, Others> others_;
  bool started_ = false, closed_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
