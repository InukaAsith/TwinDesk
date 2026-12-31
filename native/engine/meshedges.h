// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The matrix of the Multi-device tab (shared/mesh-edges.js): every device tells every other one its pairs' switches and who it's
// connected to, so each can show, for every feature, which device sends it to which. A cell is on when the one sends it and the
// other takes it. engine/test/meshedges.js holds it against the JavaScript.
#pragma once
#include "cliprules.h"

namespace td {

class MeshEdges {
public:
  struct Feature { std::string key; bool out = true, in = true; }; // which ways it has a switch; without one it's always on
  struct Options {
    std::string self;
    std::vector<Feature> features;
    std::function<std::vector<clip::PoolPeer>()> peers;
    std::function<std::vector<std::string>()> known, connected; // known: through another device too
    std::function<bool(const std::string &id, const std::string &feature, const std::string &dir)> consent; // id "": the settings'
    std::function<void(const std::string &id, const std::string &feature, const std::string &dir, bool on)> set;
    std::function<std::string()> selected;
    std::function<std::string(const std::string &id)> name, os;
    std::function<void(const std::string &id, const Json &)> send;
  };
  MeshEdges(Clock &clock, Options o) : clock_(clock), o_(std::move(o)), pool_(o_.self, clock.now(), o_.peers) {}

  static bool ours(const std::string &t) { return t == "mesh.edges" || t == "mesh.cell"; }
  void message(const Json &m, const std::string &from);
  void welcome() { again(); } // a device came: it hears ours
  void tick(); // with every state push: ours, if it changed, and every minute anyway
  Json view() const;
  bool setCell(const std::string &from, const std::string &to, const std::string &key, bool on); // any device's, where it's open to that

private:
  enum Side { Unknown, Off, On };
  struct Said {
    std::map<std::string, std::map<std::string, std::pair<Side, Side>>> pairs; // device → feature → out, in
    std::vector<std::string> up;
    std::map<std::string, std::pair<bool, bool>> open; // its sides others may change
    std::string selected;
  };
  void again() { key_.clear(), tick(); }
  void heard(const Json &m, const std::string &from);
  void cell(const Json &m, const std::string &from);
  const Feature *feature(const std::string &key) const;
  Side mine(const std::string &id, const std::string &key, bool out) const;
  Side side(const std::string &u, const std::string &v, const std::string &key, bool out) const;
  bool open(const std::string &key, bool out) const;
  bool linked(const std::string &u, const std::string &v) const;
  bool up(const std::string &id) const;
  bool canSet(const std::string &u, const std::string &v, const std::string &key, bool out) const;
  const Said *said(const std::string &id) const;
  Json whole() const;

  Clock &clock_;
  const Options o_;
  clip::Pool pool_;
  std::vector<std::pair<std::string, Said>> by_; // in the order they first spoke
  std::string key_;
  int64_t at_ = 0;
};

} // namespace td
