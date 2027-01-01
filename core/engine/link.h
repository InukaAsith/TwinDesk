// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The guest's side of a session: linux/link.js, windows/link.js and the three of mesh/ (multi-device), which differ in
// some places (win_, mac_, mesh_); the Mac's one-device one is maclink.h. It dials, pins the certificate, pairs, says hello, watches for silence, reconnects, and
// moves a session between Bluetooth and the network. engine/test/link.js holds it against all five.
#pragma once
#include "discovery.h"
#include "quiet.h"
#include "web.h"
#include <algorithm>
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

// What both kinds of link say about pairing (shared/pairlimit.js).
namespace pairwords {
int limitOf(const std::string &phase); // how long it may wait on the other computer, 0: as long as it takes
std::string limitMessage(const std::string &phase, const std::string &name, const std::string &address);
std::string versionMessage(const Json &m, const std::string &name); // which side to update, "": unknown
std::string macError(const std::string &code); // the Mac's words for a refusal
} // namespace pairwords
Json oneIceOf(const Json &one, const LinkSock &s); // WebRTC through the host's one port (shared/oneport.js), or null

class Link {
public:
  struct Ble { // blepipe.js's guest: a WSS through Bluetooth, over a port of ours on 127.0.0.1
    std::function<bool(const std::string &id)> nigh;
    std::function<void(const std::string &id, std::function<void(int port, const std::string &error)>)> open;
    std::function<int64_t()> lastDown; // when bytes last came through
  };
  struct Options {
    std::string id, name;
    bool win = false, mac = false, mesh = false; // mac: with mesh only
    std::function<Json()> load; // {macId, macName, address, port, fp, token, …} or null
    std::function<void(const Json &)> save;
    std::function<void()> clear;
    std::function<Json(const std::string &id)> resolve; // where discovery sees it: {address, port, routes? (win), addrs? (mac)} or null
    std::function<bool()> blocked, busy, partner, tailnet; // tailnet: we're on Tailscale, and it's switched on
    std::function<void(Json &, bool ble)> hello; // more for hello: fx2, il, …
    std::function<LinkSockPtr(const LinkSockPtr &, const LinkSockPtr &, const Json &)> route; // mouse and keyboard over Bluetooth
    // Mac: a session moves to a better network by itself (upgrade.cpp).
    std::function<std::vector<Iface>()> ifaces = [] { return Ifaces::list(true); };
    std::function<int(const std::string &address, const std::vector<Iface> &)> rank; // lantype::rankOf
    int upgradeCooldown = 30000, upgradeTimeout = 5000;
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
  std::function<void()> heard; // the session's socket brought something, a piece of a big message too
  std::function<void(const Json &, const LinkSockPtr &)> onAny; // instead of the handlers

  bool send(const Json &m);
  bool bleAgain();
  bool upgradeIfBetter(); // Mac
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
  LinkSockPtr socket() const { return ws_; }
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
  bool pairAgain(const LinkSockPtr &s);
  size_t pairDials_ = 0;
  void socketClosed(const LinkSockPtr &s);
  void tryResume();
  void onPending(const std::string &text);
  void onOpen(const std::string &fp);
  void sayHello();
  const char *os() const { return win_ ? "win" : mac_ ? "mac" : "linux"; }
  const char *say(const char *mac, const char *other) const { return mac_ ? mac : other; }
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

  // The Mac's (upgrade.cpp): every address of the host by how good its network is.
  struct Candidate {
    std::string address, key;
    int port = 0, rank = 0;
    bool fromSeen = false, live = false; // an address to prove and then keep; discovery sees it now
  };
  int rank(const std::string &address, const std::vector<Iface> &l) const { return o_.rank ? o_.rank(address, l) : 0; }
  std::vector<Candidate> candidates(const std::vector<Iface> &l) const;
  Candidate dialTarget();
  void markBad(const std::string &key);
  void markCooldown(const std::string &key);
  bool cooledDown(const std::string &key);
  bool passed(const std::string &key) { return std::find(bad_.begin(), bad_.end(), key) != bad_.end() || cooledDown(key); }
  void peerLan(const Json &m);
  void cancelPending();
  void pendingFailed(); // it couldn't: later again
  void upgradeRetry();
  void upgradeOpened(const LinkSockPtr &s);
  void upgradeSaid(const std::string &text);

  Loop &loop_;
  Quiet &quiet_;
  Options o_;
  const bool win_, mac_, mesh_;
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
  std::vector<std::string> bad_, lan_; // where a different certificate answered; what the host said its addresses are
  std::vector<std::pair<std::string, int64_t>> cool_; // what failed, and until when it isn't tried
  Candidate upgrade_;
  int lanPort_ = 0, session_ = 0, pendingSession_ = 0, upgradeRetries_ = 0, pendingTimer_ = 0, retryTimer_ = 0;
  std::shared_ptr<PairState> limitFor_;
  std::string limitPhase_;
  std::map<std::string, std::vector<std::function<void(const Json &)>>> handlers_;
  std::vector<std::function<void()>> stateFns_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
