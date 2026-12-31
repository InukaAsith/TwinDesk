// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The two-way switches (pairsync.h) in TwinDesk without Node.js: flipped on one computer, they follow on the other, and each pair
// keeps its own. With several devices also what each one may (Consent), and the matrix of who sends what to whom (meshedges.h).
#pragma once
#include "meshedges.h"
#include "pairsync.h"

namespace td {

class AppPairs {
public:
  struct Hooks {
    std::function<Json &()> settings;
    std::function<void()> save, push;
    std::function<void(const std::string &section, const Json &partial)> set; // as the page would: with what comes of it
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<std::string(const std::string &id)> os; // also of one that has gone
    std::function<bool(const std::string &id)> there, host; // connected; it came to us
    // Several.
    std::function<std::string()> selected;
    std::function<Json()> peers; // MeshHub::peers(true)
    std::function<std::vector<std::string>()> connected;
    std::function<std::vector<clip::PoolPeer>()> pool;
    std::function<void(const std::string &id)> changed; // that one's pair: what serves it looks again
    std::string id, name, system;
  };
  AppPairs(Clock &clock, bool several, Hooks h);
  AppPairs(const AppPairs &) = delete;
  AppPairs &operator=(const AppPairs &) = delete;

  void welcome(const std::string &id);
  void closed(); // one at a time
  bool message(const Json &m, const std::string &from); // true: it was for this
  void show(const std::string &id); // several: the pages show another one
  void check(); // with every state push

  bool may(const std::string &id, const char *feature, bool out) const; // does it get that from us, do we take it from there
  bool set(const std::string &id, const std::string &feature, const std::string &dir, bool on); // false: there's no such switch
  void setCell(const Json &from, const Json &to, const Json &feature, const Json &on);
  Json asks() const { return many_ ? many_->asks() : Json(); } // who asks for something here
  void answer(const std::string &id, const char *feature, bool yes) { if (many_) many_->answer(id, feature, yes); }
  Json matrix() const { return edges_ ? edges_->view() : Json(); }

private:
  void put(const PairPath &p, const Json &v);
  Json peer(const std::string &id) const;
  const Hooks h_;
  const PairFeatures features_;
  std::unique_ptr<PairSync> one_;
  std::unique_ptr<PairSyncMesh> many_;
  std::unique_ptr<Consent> consent_;
  std::unique_ptr<MeshEdges> edges_;
};

} // namespace td
