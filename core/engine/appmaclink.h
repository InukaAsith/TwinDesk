// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's link with one device (maclink.h, which keeps every computer it paired with) where the app has the others' (link.h):
// the same words, about the computer it's with or was with last.
#pragma once
#include "maclink.h"

namespace td::mac {

class OneLink {
public:
  OneLink(Loop &loop, Quiet &quiet, MacLink::Options o);

  void on(const std::string &type, std::function<void(const Json &)> fn) { handlers_[type].push_back(std::move(fn)); }
  void onState(std::function<void()> fn) { stateFns_.push_back(std::move(fn)); }
  std::function<void()> heard;
  std::function<void(const Json &, const LinkSockPtr &)> onAny;

  void start() { link_.start(); }
  bool send(const Json &m) { return link_.authed() ? link_.send(m), true : false; }
  void startPairing(const Link::Target &t) { link_.startPairing(t.address, t.port, t.macName); }
  void confirmCode() { link_.confirmCode(); }
  void cancelPair() { link_.cancelPair(); }
  void disconnect() { link_.disconnect(); }
  void connect(bool takeover = false, const std::string &id = "", const std::string &address = "", int port = 0) { link_.connect(takeover, id, address, port); }
  void forget() { link_.forget(pairing()["macId"].s()); }
  void forget(const std::string &id) { link_.forget(id); }
  void yieldSession() { link_.stop(); }
  void destroy() { link_.stop(); }
  void poke() { link_.poke(); }

  bool authed() const { return link_.authed(); }
  LinkSockPtr socket() const { return link_.socket(); }
  size_t buffered() const;
  const Json &pairing() const { return pairing_; } // {macId, macName, address, port, fp, os, token}, or null
  Link::Status status() const;
  Json oneIce() const { return link_.oneIce(); }
  Json snapshot() const; // and `guest`, as the Mac's page has it
  Json hosts() const { return link_.view()["hosts"]; }

  // A Mac goes to another computer over the network only.
  bool ble() const { return false; }
  bool bleAgain() { return false; }
  void useBle(std::shared_ptr<Link::Ble>) {}
  void useRoute(decltype(Link::Options::route)) {}
  void setRoute(const std::string &) {}

private:
  void look();
  void emit(const std::string &type, const Json &m = Json());
  std::map<std::string, std::vector<std::function<void(const Json &)>>> handlers_;
  std::vector<std::function<void()>> stateFns_;
  Json pairing_, all_; // all_: hosts.json
  bool open_ = false; // a session is on: pairing_ stays its computer's till it's told that it closed
  MacLink link_;
};

} // namespace td::mac
