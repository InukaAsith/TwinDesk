// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/blepipe.js, shared/blepolicy.js: a session through Bluetooth LE, for two devices that aren't on one network. The
// helper does the radio; here a pipe of it is joined to the session as a connection on 127.0.0.1, so TLS, the pinned
// certificate, the token and every message are as over the network. What a program says it is isn't believed: only paired
// devices get further than TLS.
#pragma once
#include "helper.h"
#include <optional>
#include <set>

namespace td {

namespace ble {

// By name, in the order they came (a Map).
template <class T> class Named {
public:
  std::vector<std::pair<std::string, T>> list;
  T *find(const std::string &k) {
    for (auto &x : list) if (x.first == k) return &x.second;
    return nullptr;
  }
  T &set(const std::string &k, T v) {
    if (T *x = find(k)) return *x = std::move(v);
    list.emplace_back(k, std::move(v));
    return list.back().second;
  }
  bool erase(const std::string &k) {
    for (auto x = list.begin(); x != list.end(); ++x) if (x->first == k) {
      const auto gone = std::move(*x); // let go when it's out of the list
      list.erase(x);
      return true;
    }
    return false;
  }
  std::vector<std::string> names() const {
    std::vector<std::string> o;
    for (const auto &x : list) o.push_back(x.first);
    return o;
  }
};

// One pipe: a connection here, the helper there, neither faster than the radio.
class Pipe : public std::enable_shared_from_this<Pipe> {
public:
  using Ptr = std::shared_ptr<Pipe>;
  static Ptr dial(Loop &loop, Helper &helper, const std::string &dev, const char *cmd, int port, std::function<void(Pipe &)> closed);
  static Ptr of(Loop &loop, Helper &helper, const std::string &dev, const char *cmd, int fd, std::function<void(Pipe &)> closed);
  Pipe(Loop &loop, Helper &helper, std::string dev, const char *cmd, int fd, std::function<void(Pipe &)> closed);
  ~Pipe();
  Pipe(const Pipe &) = delete;
  Pipe &operator=(const Pipe &) = delete;

  void sent(double bytes); // the radio has them
  void data(const std::string &base64);
  void close(); // closed isn't called
  int localPort() const { return port_; }
  // Bytes the radio still has to send, on the busiest pipe: moves of the pointer wait while it's high.
  static size_t backlog();
  const std::string dev;

private:
  void start();
  void ready(bool read, bool write);
  void flush();
  void end();
  Loop &loop_;
  Helper &helper_;
  const char *const cmd_;
  int fd_, port_ = 0;
  std::function<void(Pipe &)> closed_;
  std::string out_;
  size_t at_ = 0, inflight_ = 0;
  bool paused_ = false, over_ = false, connecting_ = false;
  static std::set<const Pipe *> live_;
};

struct Device {
  std::string dev, id, name, os;
  int port = 0;
  std::string fp;
  bool invited = false;
  int64_t seen = 0;
};
using Fire = std::vector<std::function<void()>>;

// A server's: its port, and the local ports of ours on it (Server::blePorts).
struct At {
  std::function<int()> port;
  std::map<int, int64_t> *ports;
};

} // namespace ble

// We host: seen by others, and each that opens a pipe gets a connection to our server.
class BleHost {
public:
  struct Options {
    ble::At at;
    std::function<Json()> info; // our beacon: {id, name, os, port, fp}
    std::function<bool()> enabled;
    std::function<bool(const std::string &id, const std::string &name, const std::string &os)> accept; // false: turned away
    std::function<bool()> hold; // not enabled, but links that are up stay
    std::function<bool()> holdAds; // held, and still seen (an iPhone in the session isn't linked yet)
    std::function<bool()> keepTrying; // never give up being seen
    std::function<void(const std::string &)> log;
  };
  BleHost(Loop &loop, Clock &clock, Helper &helper, Options o);
  ~BleHost();
  BleHost(const BleHost &) = delete;
  BleHost &operator=(const BleHost &) = delete;

  void apply(); // something enabled() or info() look at changed
  std::string radio() const; // for General
  const std::string &state() const { return state_; }
  Json list() const; // the guests near
  bool computer() const; // one of them is a computer, or has a pipe
  bool invite(const std::string &id, bool user = false); // user: a person pressed Connect
  ble::Fire onChange;
  std::vector<std::function<void(const std::string &state)>> onState;

private:
  struct Guest {
    std::string id, name, os;
  };
  void event(const std::string &name, const Json &m);
  void open(const std::string &dev);
  void closePipe(const std::string &dev);
  void closeAll();
  void change();
  void log(const std::string &s) const { if (o_.log) o_.log(s); }
  Loop &loop_;
  Clock &clock_;
  Helper &helper_;
  const Options o_;
  std::string state_ = "off";
  bool wanted_ = false;
  std::optional<std::string> applied_; // what the helper was told; none: ask again
  int retry_ = 0, fails_ = 0;
  ble::Named<Guest> guests_;
  std::set<std::string> refused_;
  ble::Named<ble::Pipe::Ptr> pipes_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// We connect to a host: look for them, and a pipe to one is a port here for the session.
class BleGuest {
public:
  using Opened = std::function<void(const std::string &error, int port)>;
  BleGuest(Loop &loop, Clock &clock, Helper &helper, std::function<Json()> hello); // hello: {id, name, os}
  ~BleGuest();
  BleGuest(const BleGuest &) = delete;
  BleGuest &operator=(const BleGuest &) = delete;

  void scan(bool on);
  const std::string &state() const { return state_; }
  Json get(const std::string &id); // or null
  Json list() const;
  void open(const std::string &id, Opened done);
  void clearInvite(const std::string &id); // the person acted on it
  void drop(); // Bluetooth off for now
  void stop();
  int64_t lastDown = 0; // when bytes last came
  ble::Fire onChange;
  std::vector<std::function<void(const std::string &id)>> onInvite;

private:
  struct Waiting {
    Opened done;
    int timer;
  };
  struct Listener {
    int fd, timer;
  };
  void event(const std::string &name, const Json &m);
  void opened(const std::string &dev);
  void unlisten(int n);
  void closePipe(const std::string &dev);
  void prune();
  void change();
  Loop &loop_;
  Clock &clock_;
  Helper &helper_;
  const std::function<Json()> hello_;
  std::string state_ = "off";
  bool scanning_ = false;
  ble::Named<ble::Device> found_;
  ble::Named<ble::Pipe::Ptr> pipes_;
  std::map<std::string, Waiting> waiting_;
  std::map<int, Listener> listeners_;
  int timer_ = 0, next_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// A host looking around (a Mac): computers that can be seen, asked to connect.
class BleLook {
public:
  BleLook(Clock &clock, Helper &helper, std::function<Json()> self);
  ~BleLook();
  BleLook(const BleLook &) = delete;
  BleLook &operator=(const BleLook &) = delete;
  void look(bool on);
  Json list() const;
  bool invite(const std::string &id);
  ble::Fire onChange;

private:
  void event(const Json &m);
  void prune();
  void change();
  Clock &clock_;
  Helper &helper_;
  const std::function<Json()> self_;
  bool on_ = false;
  ble::Named<ble::Device> seen_;
  int timer_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// Phones that can be seen, for a computer that can't: we link to each, and a pipe opens when either side wants the session.
class BlePhones {
public:
  struct Options {
    ble::At at;
    std::function<Json()> hello; // our beacon
    std::function<void(const std::string &)> log;
  };
  BlePhones(Loop &loop, Clock &clock, Helper &helper, Options o);
  ~BlePhones();
  BlePhones(const BlePhones &) = delete;
  BlePhones &operator=(const BlePhones &) = delete;

  void scan(bool on);
  void burst(int ms); // a short look
  void look(const std::string &address, bool steady); // an iPhone paired with this computer: its app is on that link too
  Json list() const;
  bool invite(const std::string &id);
  bool linked(const std::string &id);
  bool linking() const { return !links_.list.empty(); } // to any, or on its way
  void stop();
  void trim(); // nobody's looking: links without a pipe go
  bool autoLink = true; // false: only listed, linked on Pair or Connect
  ble::Fire onChange;

private:
  void event(const std::string &name, const Json &m);
  void radio();
  void link(const std::string &dev, bool force);
  void open(const std::string &dev);
  void opened(const std::string &dev);
  void closePipe(const std::string &dev);
  void drop(const std::string &dev);
  void prune();
  void change();
  void forget(int port);
  bool up(const std::string &dev) { const bool *x = links_.find(dev); return x && *x; }
  std::string name(const std::string &dev) const;
  void log(const std::string &s) const { if (o_.log) o_.log(s); }
  Loop &loop_;
  Clock &clock_;
  Helper &helper_;
  const Options o_;
  bool scanning_ = false, radio_ = false;
  int bursting_ = 0, timer_ = 0;
  struct {
    std::string dev;
    int64_t at = 0;
    int n = 0;
  } looked_;
  ble::Named<ble::Device> found_;
  ble::Named<bool> links_; // true: up; false: on its way
  std::map<std::string, int64_t> tried_;
  std::set<std::string> wantOpen_;
  ble::Named<ble::Pipe::Ptr> pipes_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// ---- when Bluetooth runs: only for a device that can't be reached any other way ----

namespace ble {

constexpr int kReconnectMs = 2 * 60 * 1000; // after a session ends Bluetooth looks this long, window or not
constexpr int kSettleMs = 8000; // … from this long after it ended: switching it with every dropout hung a Realtek controller
constexpr int kFallbackMs = 5000; // the session on Wi-Fi this long, answering: its Bluetooth fallback goes
constexpr int kAnsweringMs = 3000;

struct Policy {
  bool look, keep, hold; // be seen and look; the session's own link; links that are up stay a while
};
inline Policy policy(int64_t now, bool on, bool window, bool session, bool overBle, int64_t ended) {
  const int64_t since = now - ended;
  return {on && !session && since >= kSettleMs && (window || since < kReconnectMs), on && session && overBle, on && !session && since < kReconnectMs};
}
inline bool proven(int64_t now, int64_t movedAt, int64_t lastRx) { return now - movedAt >= kFallbackMs && now - lastRx < kAnsweringMs; }

// "Turn off Bluetooth on Wi-Fi connections": the session on the same Wi-Fi for a while, and it goes altogether. Asked
// every few seconds. address "": no session.
class WifiQuiet {
public:
  bool check(int64_t now, bool on, const std::string &address, bool overBle, bool onGroup) {
    const bool wifi = on && !address.empty() && !overBle && !onGroup && address.rfind("127.", 0) != 0 && address != "::1" && address.rfind("::ffff:127.", 0) != 0;
    if (!wifi) since_ = 0;
    else if (!since_) since_ = now;
    return wifi && now - since_ >= kFallbackMs;
  }

private:
  int64_t since_ = 0;
};

} // namespace ble
} // namespace td
