// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The host's side with several devices at once (docs/mesh.md): {linux,windows,mac}/mesh/server.js. Each device has a
// session of its own; one of them is the primary. engine/test/meshserver.js holds it against them.
#pragma once
#include "http.h"
#include "meshpairing.h"
#include "quiet.h"
#include "oneport.h"
#include "web.h"

namespace td {

struct MeshSession;

struct MeshSock { // one socket, with what server.js keeps on it
  std::shared_ptr<WebSocket> ws;
  std::weak_ptr<MeshSession> ctx;
  int64_t lastRx = 0, lastTx = 0, lastBytes = 0, lastPing = 0;
  bool ble = false, detached = false;
  std::string address;
  int blePort = 0;
  Quiet::Socket quiet;
};
using MeshSockPtr = std::shared_ptr<MeshSock>;

struct MeshSession final : Client {
  MeshSockPtr ws, alt; // alt: its other socket, if it moved (resume): the fallback
  int64_t connectedAt = 0, lastRx = 0, lastTx = 0;
  uint64_t seq = 0; // which came in last
  int rtt = -1; // -1: not known yet
  bool ble = false, released = false, expectedClose = false, fx2Waited = false, tailWaited = false;
  std::string pendingId, resumeKey, fx;
  int fx2 = 0;
  Json ice, tailIce;
};
using MeshSessionPtr = std::shared_ptr<MeshSession>;

class MeshServer final : public MeshPairServer {
public:
  struct Hooks {
    // What happened.
    std::function<void(const MeshSessionPtr &, const Json &)> preauth, phoneInfo;
    std::function<void(const MeshSessionPtr &)> client, rtt, transport, parted;
    std::function<void(const Json &, const MeshSessionPtr &, const MeshSockPtr &)> message;
    std::function<void(const MeshSessionPtr &, bool unexpected)> closed;
    std::function<void(const std::string &)> forget, listenError;
    std::function<void()> listening;
    // What the parts beside it add; any may be missing. The waits: true, and `done` is called later.
    std::function<int()> fx2Port;
    std::function<bool(int ms, std::function<void()> done)> fx2Wait;
    std::function<bool(const MeshSessionPtr &, const std::string &os, std::function<void()> done)> tailWait;
    std::function<Json(const MeshSessionPtr &)> iceFor, tailIceFor, ilOffer;
    std::function<void(const MeshSessionPtr &)> ilDrop;
    std::function<void(Json &)> welcome; // onePort's field
    std::function<Json(const MeshSessionPtr &, const Json &)> offer;
    std::function<MeshSockPtr(const MeshSockPtr &, const MeshSockPtr &, const Json &)> route; // mouse and keyboard over Bluetooth
    std::function<std::string(int)> randomHex;
    std::function<bool(const HttpServer::AskedPtr &)> request; // what isn't a WebSocket: files (filesmesh.h); false: 404
    std::function<void()> secure; // someone's TLS is up: a hello may be about to come
    Net *net = nullptr; // the thread those connections are on
  };

  MeshServer(Loop &loop, Quiet &quiet, const std::string &key, const std::string &cert, int port, std::string os, Hooks hooks);
  ~MeshServer() override;

  void onePort() { one_ = std::make_unique<OnePort>(web_); } // everything through this port: before listen()
  void listen();
  void send(const Ctx &c, const Json &m) override;
  void fail(const Ctx &c, const std::string &code, const std::string &message) override;
  void close(const Ctx &c) override;
  void closeDevice(const std::string &id, const std::string &code, const std::string &message) override;
  void authenticate(const Ctx &c, const Who &who, const Json &welcome) override;

  MeshSessionPtr find(const std::string &id) const; // connected
  // setPrimary()'s device while it's connected; else the one that came in last, a computer before a phone.
  MeshSessionPtr primary() const;
  void setPrimary(const std::string &id) { primaryId_ = id; }
  void sendToClient(const Json &m) { send(primary(), m); }
  // A busy one (driving, driven, or selected) is pinged every second; the others every 5. Not said: the primary is.
  void setBusy(const std::string &id, bool on) { busy_[id] = on; }
  bool busy(const std::string &id) const { const auto b = busy_.find(id); return b != busy_.end() && b->second; }
  void clearBusy(const std::string &id) { busy_.erase(id); }
  void release(MeshSessionPtr c); // Disconnect on purpose: it doesn't come back by itself
  void releasePhone(const std::string &id = ""); // "": the primary one if it's a phone (Mac: every phone)
  bool arriving(const std::string &id) const; // it has shown its token, and isn't in yet
  std::vector<std::string> sleep(bool on); // the ones to invite back on waking
  const std::vector<MeshSessionPtr> &clients() const { return clients_; } // in the order they came in
  int port() const { return web_.port(); }
  size_t sockets() const { return sessions_.size(); }

  // Local ports of our own connections that carry a Bluetooth pipe -> when bytes last came through.
  std::map<int, int64_t> blePorts;

private:
  static MeshSessionPtr of(const Ctx &c) { return std::static_pointer_cast<MeshSession>(c); }
  void raw(const MeshSockPtr &s, const Json &m);
  void connection(std::shared_ptr<WebSocket> ws);
  void socketClosed(const MeshSockPtr &s, int code);
  void resume(const MeshSessionPtr &tmp, const Json &m);
  void message(const MeshSockPtr &s, std::string &&data, bool binary);
  void arm();
  void liveness();
  void check(const MeshSessionPtr &c, const MeshSockPtr &s, int64_t now);
  void dropAlt(const MeshSessionPtr &c);
  void endSoon(const MeshSessionPtr &c);
  bool mac() const { return os_ == "mac"; }
  std::string word() const { return mac() ? "Mac" : os_ == "win" ? "PC" : "computer"; }

  Loop &loop_;
  Quiet &quiet_;
  const std::string os_;
  const Hooks on_;
  const int wanted_;
  WebServer web_;
  std::unique_ptr<HttpServer> http_; // on its port too
  std::unique_ptr<OnePort> one_;
  std::vector<MeshSessionPtr> sessions_, clients_; // every one, in the order they came; the ones that are in
  std::set<MeshSockPtr> socks_; // every one until it has closed
  std::string primaryId_;
  std::map<std::string, bool> busy_;
  uint64_t seq_ = 0;
  bool closed_ = false, asleep_ = false;
  int tick_ = 0, retry_ = 0, unquiet_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
