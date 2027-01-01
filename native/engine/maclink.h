// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The guest's side on a Mac with one device: mac/link.js. Unlike the others it keeps every computer it paired with
// (hosts.json) and connects to the one that's there. engine/test/maclink.js holds it against that one.
#pragma once
#include "link.h"

namespace td {

class MacLink {
public:
  struct Options {
    std::string id, name;
    std::function<Json()> load; // [{id, name, os, address, port, fp, token, lastSeen, tail?}]
    std::function<void(const Json &)> save;
    std::function<Json(const std::string &id)> resolve; // where discovery sees it: {address, port} or null
    std::function<bool()> canConnect, tailnet; // canConnect: false while this Mac hosts a session
    std::function<void(Json &)> hello; // more for hello: fx2, il, …
  };
  struct Events {
    std::function<void()> change, rtt;
    std::function<void(const Json &)> welcome, message;
    std::function<void()> closed;
  };
  using PairState = Link::PairState; // macName: the other one's name

  MacLink(Loop &loop, Quiet &quiet, Options o, Events on);
  ~MacLink();
  MacLink(const MacLink &) = delete;
  MacLink &operator=(const MacLink &) = delete;

  void start() { reconnectLater(500); }
  void stop();
  Json view() const;
  void send(const Json &m);
  void startPairing(const std::string &address, int port, const std::string &name);
  void confirmCode();
  void cancelPair();
  void forget(std::string id);
  void poke(); // a session here ended or started: try again, or stand back
  void disconnect(); // until connect()
  void connect(bool takeover = false, const std::string &prefer = "", const std::string &address = "", int port = 0); // prefer: this host

  bool authed() const { return authed_; }
  int rtt() const { return rtt_; } // -1: not known yet
  const Json *host() const { return host_.get(); }
  LinkSockPtr socket() const { return ws_; }
  const std::string &address() const { return ws_ ? ws_->address : none_; }
  const PairState *pairState() const { return pair_.get(); }
  Json oneIce() const;

private:
  using Host = std::shared_ptr<Json>;
  enum Mode { None, SessionMode, PairMode };
  Host find(const std::string &id) const;
  void save();
  void dial(Mode mode, const std::string &address, int port, bool seen);
  void onOpen();
  void sayHello();
  void onMessage(const std::string &text);
  void onNonce(const Json &m);
  void onPairOk(const Json &m);
  void onWelcome(const Json &m);
  void onError(const Json &m);
  void onClose();
  void pairFailed(const std::string &error);
  void beat();
  Json seen(const Host &h) const;
  void reconnectLater(int delay = -1);
  void closeSocket();
  void dropSession();
  void raw(const Json &m);
  void setStatus(const std::string &state, const std::string &message);
  void changed();
  int after(int ms, std::function<void()> fn);
  void cancel(int &timer) { loop_.cancel(timer), timer = 0; }

  Loop &loop_;
  Quiet &quiet_;
  const Options o_;
  const Events on_;
  std::vector<Host> hosts_;
  Host host_; // the one we're connected or connecting to
  std::shared_ptr<PairState> pair_, limitFor_;
  std::shared_ptr<Link::Stopped> stopped_;
  LinkSockPtr ws_;
  std::set<LinkSockPtr> socks_; // every one until it has closed
  Mode mode_ = None;
  bool authed_ = false, takeover_ = false;
  int attempt_ = 0, rtt_ = -1, reconnect_ = 0, helloTimer_ = 0, ping_ = 0, limit_ = 0, unquiet_ = 0;
  std::string state_ = "idle", message_, lastError_, busyBy_, prefer_, nw_, nm_, limitPhase_;
  const std::string none_;
  std::set<std::string> badAt_; // where something else answered, till the next session
  Json one_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
