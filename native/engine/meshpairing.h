// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The host's side of pairing with several devices (docs/mesh.md): {linux,windows}/mesh/hostpair.js and
// mac/mesh/pairing.js. Nobody is refused because another one is connected, and a device a trusted one vouches for
// gets in without the 6 digits. engine/test/meshpair.js holds it against them.
#pragma once
#include "meshstore.h"
#include "pairing.h"

namespace td {

struct MeshPairServer { // what pairing uses of the server
  virtual ~MeshPairServer() = default;
  virtual void send(const Ctx &c, const Json &m) = 0;
  virtual void fail(const Ctx &c, const std::string &code, const std::string &message) = 0;
  virtual void close(const Ctx &c) = 0;
  virtual void closeDevice(const std::string &id, const std::string &code, const std::string &message) = 0;
  virtual void authenticate(const Ctx &c, const Who &who, const Json &welcome) = 0;
};

class MeshPairing {
public:
  struct Host {
    std::string id, name, fp; // fp: the certificate's, plain hex
    std::string os = "linux"; // "win", "mac": a few words differ
  };
  struct Hooks {
    std::function<void()> change, request; // the pending one or the list changed; a new code is ready to show
    std::function<bool(const Json &)> isWired, isQr;
    std::function<void()> consumeQr;
    std::function<bool()> onePort;
    std::function<void(Json &, const std::string &os)> welcome; // adds tail, lan, lanPort
    std::function<std::string(int)> randomHex;
  };

  MeshPairing(MeshPairServer &s, Clock &c, MeshStore st, Host h, Hooks hooks);
  ~MeshPairing();

  // From the server.
  void message(const Ctx &c, const Json &m); // 'preauth'
  void closed(const Ctx &c);

  // From the app.
  Json list() const;
  Json pendingView() const; // null: none
  void respond(bool allow);
  void forget(const std::string &id);
  void touch(const std::string &id);
  // A device one we trust vouches for: what it needs to dial here. null: a bad id, or (Mac) the list is full.
  // The caller checks who may ask.
  Json grantFor(const Json &who);

private:
  struct Pending {
    Ctx ctx;
    std::string id, name, os, commit, nm, nw, code;
    bool confirmed = false, allowed = false, wired = false, qr = false;
    int timer = 0;
  };
  Json *find(const Json &id);
  void drop(const std::string &id);
  void save() const { store_.write("paired.json", paired_); }
  void hello(const Ctx &c, const Json &m);
  void maybeFinish();
  void abort(const std::string &code, const std::string &message);
  void clear();
  bool mac() const { return host_.os == "mac"; }
  std::string version() const;

  MeshPairServer &server_;
  Clock &clock_;
  const MeshStore store_;
  const Host host_;
  const Hooks on_;
  PairFails fails_;
  Json paired_;
  std::unique_ptr<Pending> pending_;
};

} // namespace td
