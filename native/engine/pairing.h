// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The host's side of pairing, paired.json (the computers and phones that connect here) and `hello`:
// linux/hostpair.js and windows/hostpair.js (which differ in a few words), mac/pairing.js, with shared/pairfail.js and
// shared/reclaim.js. engine/test/pairing.js holds this one against them.
#pragma once
#include "json.h"
#include "loop.h"
#include "store.h"
#include <functional>
#include <map>
#include <memory>

namespace td {

// A connection to this computer (server.js's ctx).
struct Client {
  std::string address, deviceId, name, os;
  bool authed = false, automaticReturn = false;
  std::weak_ptr<Client> returnBase; // who held the session when it said hello (weak: two may point at each other)
  bool hasReturnBase = false;
  std::function<bool()> canRevokeReturn;
  bool fxWanted = false, fx2Wanted = false, fxPlainWanted = false;
  Json ilWanted;
  bool mesh = false; // it speaks the mesh (docs/mesh.md): it gets the roster
  bool tds = false; // it has TdStream (screens.h)
};
using Ctx = std::shared_ptr<Client>;

struct Refusal { // reclaimDecision
  bool ok = true;
  std::string code, message;
};

struct Who {
  std::string deviceId, name, os;
};

struct PairServer { // what pairing uses of server.js
  virtual ~PairServer() = default;
  virtual void send(const Ctx &c, const Json &m) = 0;
  virtual void fail(const Ctx &c, const std::string &code, const std::string &message) = 0;
  virtual void close(const Ctx &c) = 0;
  virtual void closeDevice(const std::string &id, const std::string &code, const std::string &message) = 0;
  virtual void authenticate(const Ctx &c, const Who &who, const Json &welcome, std::function<Refusal()> gate) = 0;
  virtual void endPhoneGrace() = 0;
  virtual bool phoneHolds() = 0;
  Ctx current;
  std::string graceId; // phoneGrace
  int64_t graceUntil = 0;
};

class PairFails { // shared/pairfail.js: after too many, no pair.start from that address for a while
public:
  explicit PairFails(Clock &c) : clock_(c) {}
  void fail(const std::string &address);
  bool locked(const std::string &address);
  void clear(const std::string &address) { map_.erase(address); }

private:
  std::vector<int64_t> live(const std::string &address) const;
  Clock &clock_;
  std::map<std::string, std::vector<int64_t>> map_;
};

class Pairing {
public:
  struct Host {
    std::string id, name, fp; // fp: the certificate's, plain hex
    std::string os = "linux", word = "computer"; // "PC" on Windows, "Mac" on a Mac
  };
  struct Hooks {
    std::function<void()> change, request; // the pending one or the list changed; a new code is ready to show
    std::function<bool()> busy; // this computer is a guest of another one
    std::function<void()> yieldTo; // ends that, for a phone
    std::function<bool()> keep; // Connection › Keep the connected device
    std::function<bool(const Json &)> isWired, isQr;
    std::function<void()> consumeQr;
    std::function<bool()> onePort;
    std::function<void(Json &)> welcome; // adds tail, lan, lanPort, relay
    std::function<std::string(int)> randomHex;
  };

  Pairing(PairServer &s, Clock &c, Store st, Host h, Hooks hooks);
  ~Pairing();

  // From the server.
  void message(const Ctx &c, const Json &m); // 'preauth'
  void closed(const Ctx &c);
  bool rememberReturn(const Ctx &c); // 'client'
  bool clearReturn(const std::string &id); // 'noreclaim'

  // From the pages.
  Json list() const;
  Json pendingView() const; // null: none
  void respond(bool allow);
  void forget(const std::string &id);
  void touch(const std::string &id);
  void expect(const std::string &id);
  const std::string &returnPhone() const { return returnPhone_; }

private:
  struct Pending {
    Ctx ctx;
    std::string id, name, os, commit, nm, nw, code;
    bool confirmed = false, allowed = false, wired = false, qr = false;
    int timer = 0;
  };
  // A paired device. Someone coming back holds on to the one it said hello as, also once that's replaced.
  using Entry = std::shared_ptr<Json>;
  bool mac() const { return host_.os == "mac"; }
  std::string itself() const { return mac() ? "Mac" : "This " + host_.word; }
  Entry find(const std::string &id) const;
  void drop(const std::string &id);
  bool save() const;
  bool saveReturn(const std::string &id);
  void hello(const Ctx &c, const Json &m);
  void reclaim(const Ctx &c, const Json &m, const Entry &e, bool phone);
  Refusal reclaimNow(const std::string &id, bool phone);
  void accept(const Ctx &c, const Json &m, const Entry &e, std::function<Refusal()> gate);
  void maybeFinish();
  void abort(const std::string &code, const std::string &message);
  void clear();
  std::string phoneName() const;

  PairServer &server_;
  Clock &clock_;
  const Store store_;
  const Host host_;
  const Hooks on_;
  PairFails fails_;
  std::vector<Entry> paired_;
  std::unique_ptr<Pending> pending_;
  std::string returnPhone_;
  bool returnStorageFailed_ = false;
  uint64_t returnGeneration_ = 0;
  std::string expected_;
  int64_t expectedUntil_ = 0;
  // A gate the server runs later, after this has gone, says no.
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
