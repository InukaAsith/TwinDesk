// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The guest's side of a session: linux/link.js, windows/link.js and the two of mesh/ (multi-device), which differ in a
// few places (win_, mesh_). It dials, pins the certificate, pairs, says hello, watches for silence, reconnects, and
// moves a session between Bluetooth and the network. engine/test/link.js holds it against all four.
#pragma once
#include "quiet.h"
#include "web.h"
#include <memory>
#include <set>

namespace td {

struct LinkSock { // one socket to the host, with what link.js keeps on it
  std::shared_ptr<WebSocket> ws; // none: the Bluetooth pipe is still opening
  std::string address, fp;
  int port = 0;
  bool ble = false, opened = false, fromSeen = false;
  int64_t lastRx = 0, lastTx = 0, lastPing = 0, movedAt = 0;
  Quiet::Socket quiet;
  bool open() const { return ws && ws->open(); }
};
using LinkSockPtr = std::shared_ptr<LinkSock>;

class Link {
public:
  struct Ble { // blepipe.js's guest: a WSS through Bluetooth, over a port of ours on 127.0.0.1
    std::function<bool(const std::string &id)> near;
    std::function<void(const std::string &id, std::function<void(int port, const std::string &error)>)> open;
    std::function<int64_t()> lastDown; // when bytes last came through
  };
  struct Options {
    std::string id, name;
    bool win = false, mesh = false;
    std::function<Json()> load; // {macId, macName, address, port, fp, token, …} or null
    std::function<void(const Json &)> save;
    std::function<void()> clear;
    std::function<Json(const std::string &id)> resolve; // where discovery sees it: {address, port, routes?} or null
    std::function<bool()> blocked, busy, partner, tailnet; // tailnet: we're on Tailscale, and it's switched on
    std::function<void(Json &, bool ble)> hello; // more for hello: fx2, il, …
    std::function<LinkSockPtr(const LinkSockPtr &, const LinkSockPtr &, const Json &)> route; // mouse and keyboard over Bluetooth
  };
  struct Status {
    std::string state, message;
    int rtt = -1; // -1: not known yet
  };
  struct PairState {
    std::string phase, address, macName, id, route, code, error;
    int port = 0;
  };
  struct Stopped { std::string why, message; };

  Link(Loop &loop, Quiet &quiet, Options o);
  ~Link();
  Link(const Link &) = delete;
  Link &operator=(const Link &) = delete;

  void start();
  // By type, after welcome. 'welcome', 'closed' and 'transport' are its own.
  void on(const std::string &type, std::function<void(const Json &)> fn) { handlers_[type].push_back(std::move(fn)); }
  void onState(std::function<void()> fn) { stateFns_.push_back(std::move(fn)); }
  std::function<void(const Json &, const LinkSockPtr &)> onAny; // instead of the handlers

  bool send(const Json &m);
  bool bleAgain();
  void useRoute(decltype(Options::route) fn) { o_.route = std::move(fn), bleAgainAt_ = 0; }
  void useBle(std::shared_ptr<Ble> ble) { ble_ = std::move(ble); }
  size_t buffered() const { return ws_ && ws_->ws ? ws_->ws->buffered() : 0; }
  Json snapshot() const;

  struct Target { std::string address, macName, id, route; int port = 0; };
  void startPairing(const Target &t);
  void confirmCode();
  void cancelPair();
  void setRoute(const std::string &address); // windows: the network to reach it through; "": the best
  void disconnect();
  void connect(bool takeover = false);
  void forget();
  void yieldSession();
  void destroy();
  void poke();

  bool authed() const { return authed_; }
  bool ble() const { return bleNow_; } // the session's socket
  bool hasSocket() const { return bool(ws_); }
  const Json &pairing() const { return pairing_; }
  void changePairing(const std::function<void(Json &)> &fn) { fn(pairing_), o_.save(pairing_); }
  const PairState *pairState() const { return pair_.get(); }
  const Status &status() const { return status_; }
  const Stopped *stopped() const { return stopped_.get(); }
  void unstop() { stopped_ = nullptr; }
  Json oneIce() const; // WebRTC through the one port of the computer we connected to (shared/oneport.js), or null

private:
  enum Mode { None, SessionMode, PairMode };
  bool l1() const { return !win_ && !mesh_; }
  bool w1() const { return win_ && !mesh_; }
  bool pairingActive() const { return pair_ && pair_->phase != "failed"; }
  bool pairs() const { return w1() ? pairingActive() : bool(pair_); }
  void connectAs(Mode mode);
  void open(const std::string &address, int port, bool ble);
  LinkSockPtr socket(const std::string &address, int port, bool ble);
  bool nextRoute(const LinkSockPtr &s);
  void socketClosed(const LinkSockPtr &s);
  void tryResume();
  void onPending(const std::string &text);
  void onOpen(const std::string &fp);
  void sayHello();
  void onMessage(const std::string &text, const LinkSockPtr &s);
  void onNonce(const Json &m);
  void onPairOk(const Json &m);
  void onWelcome(const Json &m);
  void onError(const Json &m);
  void pairFailed(const std::string &error);
  void onClose();
  void resume();
  Json seen() const;
  void reconnectLater();
  void closeSocket();
  void dropOthers();
  void drop(const LinkSockPtr &s); // terminate()
  void clearSocketTimers();
  void raw(const Json &m);
  void put(const LinkSockPtr &s, const Json &m);
  void emit(const std::string &type, const Json &m = Json());
  void setStatus(const std::string &state, const std::string &message);
  void changed();
  void limits();
  void beat();
  int after(int ms, std::function<void()> fn);
  void stop(int &timer) { loop_.cancel(timer), timer = 0; }

  Loop &loop_;
  Quiet &quiet_;
  Options o_;
  const bool win_, mesh_;
  std::shared_ptr<Ble> ble_;
  Json pairing_;
  std::shared_ptr<PairState> pair_;
  Status status_;
  std::shared_ptr<Stopped> stopped_;
  LinkSockPtr ws_, alt_, pending_; // the session's; its other one after a move (the fallback); one moving it
  std::set<LinkSockPtr> socks_; // every one until it has closed
  Mode mode_ = None;
  bool authed_ = false, bleNow_ = false, takeover_ = false, destroyed_ = false, fromSeen_ = false;
  int attempt_ = 0, seq_ = 0, dialPort_ = 0;
  std::string lastError_, busyBy_, resumeKey_, nw_, nm_, seenFp_, dialAt_, routeMissed_;
  std::set<std::string> badAt_, unknown_;
  std::vector<std::string> routeQueue_;
  Json dialSeen_, one_;
  int64_t resumeAt_ = 0, resumeBackoff_ = 0, networkRetryAt_ = 0, bleFailAt_ = 0, bleAgainAt_ = 0;
  int reconnect_ = 0, helloTimer_ = 0, ping_ = 0, limit_ = 0, unquiet_ = 0;
  std::shared_ptr<PairState> limitFor_;
  std::string limitPhase_;
  std::map<std::string, std::vector<std::function<void(const Json &)>>> handlers_;
  std::vector<std::function<void()>> stateFns_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
