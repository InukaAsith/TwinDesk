// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The host's side of a session: linux/server.js, windows/server.js and mac/server.js. Sockets, who holds the session, liveness, and
// moving a session between Bluetooth and the network. engine/test/server.js holds it against them.
#pragma once
#include "http.h"
#include "pairing.h"
#include "quiet.h"
#include "oneport.h"
#include "web.h"
#include <set>

namespace td {

struct Session;

struct Sock { // one socket, with what server.js keeps on it
  std::shared_ptr<WebSocket> ws;
  std::weak_ptr<Session> ctx;
  int64_t lastRx = 0, lastBytes = 0;
  bool ble = false, detached = false;
  std::string address;
  int blePort = 0;
  Quiet::Socket quiet;
};
using SockPtr = std::shared_ptr<Sock>;

struct Session final : Client {
  SockPtr ws, alt; // alt: its other socket, if it moved (resume): the fallback
  int64_t connectedAt = 0, lastRx = 0;
  int rtt = -1; // -1: not known yet
  bool ble = false, released = false, expectedClose = false, fx2Waited = false, tailWaited = false;
  std::string pendingId, pendingOs, resumeKey, fx;
  int fx2 = 0;
  Json ice, tailIce;
  std::function<Refusal()> gate;
};
using SessionPtr = std::shared_ptr<Session>;

class Server final : public PairServer {
public:
  struct Hooks {
    // What happened.
    std::function<void(const SessionPtr &, const Json &)> preauth;
    std::function<void(const SessionPtr &)> client, rtt, transport;
    std::function<void(const Json &, const SessionPtr &, const SockPtr &)> message;
    std::function<void(const SessionPtr &, bool unexpected)> closed;
    std::function<void(const std::string &)> forget, noreclaim, listenError;
    std::function<void()> listening, phoneFree;
    // What the parts beside it add; any may be missing. The waits: true, and `done` is called later.
    std::function<bool()> fxOn;
    std::function<int()> fx2Port;
    std::function<bool(int ms, std::function<void()> done)> fx2Wait;
    std::function<bool(const SessionPtr &, const std::string &os, std::function<void()> done)> tailWait;
    std::function<Json(const SessionPtr &)> iceFor, tailIceFor, ilOffer;
    std::function<void()> heard; // the one in use said something, a piece of a big message too
    std::function<void(const SessionPtr &, Json &)> welcome; // onePort and unencrypted files: more fields
    std::function<Json(const SessionPtr &, const Json &)> offer;
    std::function<SockPtr(const SockPtr &, const SockPtr &, const Json &)> route; // mouse and keyboard over Bluetooth
    std::function<bool(const HttpServer::AskedPtr &)> request; // what isn't a WebSocket: files (files.h); false: 404
    Net *net = nullptr; // … and the thread their connections go on
    std::function<std::string(int)> randomHex;
  };

  Server(Loop &loop, Quiet &quiet, const std::string &key, const std::string &cert, int port, std::string word, Hooks hooks);
  ~Server() override;

  void onePort() { one_ = std::make_unique<OnePort>(web_); } // everything through this port: before listen()
  void listen();
  void take(int fd) { web_.take(fd); } // one this computer made (a phone that lets computers connect): TLS comes next on it
  void send(const Ctx &c, const Json &m) override;
  void sendToClient(const Json &m) { send(current, m); }
  void fail(const Ctx &c, const std::string &code, const std::string &message) override;
  void close(const Ctx &c) override;
  void closeDevice(const std::string &id, const std::string &code, const std::string &message) override;
  void authenticate(const Ctx &c, const Who &who, const Json &welcome, std::function<Refusal()> gate) override;
  bool phoneHolds() override;
  void endPhoneGrace() override;
  void release(); // Disconnect on purpose
  void releasePending(const std::string &id);
  bool arriving(const std::string &id) const; // it has shown its token, and isn't in yet
  std::string sleep(bool on); // the guest to invite back on waking
  int port() const { return web_.port(); }
  size_t sockets() const { return sessions_.size(); }

  // Local ports of our own connections that carry a Bluetooth pipe -> when bytes last came through.
  std::map<int, int64_t> blePorts;

private:
  bool mac() const { return word_ == "Mac"; }
  static SessionPtr of(const Ctx &c) { return std::static_pointer_cast<Session>(c); }
  static void raw(const SockPtr &s, const Json &m) { s->ws->send(m.text()); }
  void connection(std::shared_ptr<WebSocket> ws);
  void socketClosed(const SockPtr &s, int code);
  void resume(const SessionPtr &tmp, const Json &m);
  void message(const SockPtr &s, std::string &&data, bool binary);
  void arm();
  void liveness();
  void startGrace(const std::string &id);
  void noteReleased(const std::string &id) { if (!id.empty() && on_.noreclaim) on_.noreclaim(id); }
  void dropAlt(const SessionPtr &c);

  Loop &loop_;
  Quiet &quiet_;
  const std::string word_;
  const Hooks on_;
  const int wanted_;
  WebServer web_;
  std::unique_ptr<HttpServer> http_; // on its port too
  std::unique_ptr<OnePort> one_;
  std::vector<SessionPtr> sessions_; // in the order they came
  std::set<SockPtr> socks_; // every one until it has closed: what a socket calls knows its Sock only while it's here
  bool closed_ = false, asleep_ = false;
  int tick_ = 0, graceTimer_ = 0, retry_ = 0, unquiet_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
