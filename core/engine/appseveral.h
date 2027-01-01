// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Several devices at once in TwinDesk without Node.js: what takes the place of one server, pairing and link (app.cpp) when
// General › Multi-device is on (multi.js). The sessions are hub.h's; here they get what the features want of one: who it is, its
// input lane, its files' token. Also multi.json, where the mesh's own settings are (mesh/settings.js).
#pragma once
#include "apppart.h"
#include "discovery.h"
#include "hub.h"
#include "lane.h"

namespace td {

class AppSeveral {
public:
  struct Options {
    std::string id, name, key, cert, fp;
    int port = 0;
    bool win = false, mac = false;
    bool bare = false; // the machine node (machine.cpp): no screens, nobody is introduced, and what's paired is only read
  };
  struct Hooks {
    std::function<void()> change, request, requestDone; // the pages; a code to compare; a QR code's pairing went through
    std::function<void(const std::string &)> log, listenError;
    std::function<void()> listening;
    std::function<bool()> onePort; // everything through the session's (oneport.h); may be missing
    std::function<Json(const std::string &id)> resolve; // where discovery sees it
    std::function<std::vector<std::string>()> addresses;
    std::function<bool(const Json &nonce)> qr, cable; // cable: a phone's on ours, may be missing
    std::function<Json(const MeshSessionPtr &)> iceFor, tailIceFor; // … whose session goes through it
    // Files (filebox.h).
    Net *net = nullptr;
    std::function<bool(const HttpServer::AskedPtr &)> http;
    std::function<int()> fx2Port;
    std::function<bool(int ms, std::function<void()>)> fx2Wait;
    std::function<bool()> fx2; // may our hello say it?
    // The input lane (kvminput.h).
    std::function<LanePtr(Json &field)> lane;
    std::function<LanePtr(const Json &il, const std::string &ip, Json &field)> offer;
    std::function<bool(const LanePtr &, const Json &il, const std::string &ip)> accept;
    std::function<MeshSockPtr(const MeshSockPtr &, const MeshSockPtr &, const Json &)> route;
    // The devices.
    std::function<void(const AppPeer &, bool mesh, LanePtr)> up;
    std::function<void(const std::string &id, const std::string &name)> down;
    std::function<void(const std::string &id)> selected, transport;
    std::function<void(const std::string &id, const Json &m, const void *socket)> message;
    std::function<void(const MeshSessionPtr &)> came = [](const MeshSessionPtr &) {}, moved = [](const MeshSessionPtr &) {}; // a session at our server
    std::function<void(const MeshSessionPtr &, bool unexpected)> left = [](const MeshSessionPtr &, bool) {};
    std::function<void(const std::string &id)> forget;
  };
  AppSeveral(Loop &loop, Quiet &quiet, const Store &store, Options o, Hooks h);
  ~AppSeveral();

  static bool on(const Store &s) { return s.read("multi.json", Json())["on"].is(true); }
  static void turn(const Store &s, bool on);

  void start() { server_->listen(), hub_->start(); }
  MeshHub &hub() { return *hub_; }
  const MeshHub &hub() const { return *hub_; }
  MeshServer &server() { return *server_; }
  MeshPairing &pairing() { return *pairing_; }
  std::optional<AppPeer> peer(const std::string &id) const; // while it's connected
  std::vector<std::string> ids() const; // the connected ones, the selected one first
  size_t buffered(const std::string &id) const;
  int64_t lastRx(const std::string &id) const;

  // multi.json: {on, kvm: {edges}, layout, layoutDisplays, mgr, mesh}.
  const Json &own() const { return own_; }
  Json mesh() const; // settings.mesh
  void setMesh(const Json &p);
  Json debug() const; // settings.mesh.debug, whole
  void setDebug(const Json &d);
  const Json &own(const char *key) const { return own_[key]; } // Multi-device's settings
  void keep(const char *key, Json v); // "kvm": its edges alone

private:
  void save();
  const Store &store_;
  const Hooks on_;
  Json own_;
  std::unique_ptr<MeshPairing> pairing_; // both go after the hub
  std::unique_ptr<MeshServer> server_;
  std::unique_ptr<MeshHub> hub_;
  std::map<std::string, LanePtr> offered_, dialled_;
};

} // namespace td
