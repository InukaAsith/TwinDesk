// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/netlink.js: Wi-Fi for a session that runs through Bluetooth: one side hosts a network for a while and the other
// joins it; discovery moves the session onto it, and it falls back to Bluetooth when nobody needs it any more. Who hosts,
// what happens when that doesn't work, files that wait for it, Network fallback: as described there.
#pragma once
#include "json.h"
#include "loop.h"
#include <map>
#include <memory>
#include <set>

namespace td {

class NetLink {
public:
  using Done = std::function<void(const std::string &error)>;
  using Answer = std::function<void(bool ok)>;
  using Send = std::function<void(const Json &)>;
  struct Session {
    std::string deviceId, os, address;
    bool guest = false, ble = false; // guest: they connected to us
  };
  struct Radio { // this side's Wi-Fi; done never inside the call
    std::function<bool()> can;
    std::function<void(const std::string &ssid, const std::string &pass, Done done)> start;
    std::function<void()> stop;
  };
  struct Iface {
    std::string name, address; // IPv4
    bool internal = false;
  };
  struct Options {
    std::string os; // "mac", "win", "linux"
    Send send;
    std::function<const Session *()> current; // null: no session
    Radio host, join; // without start: this side never does it
    std::function<bool()> band5; // false: 2.4 GHz only
    std::function<bool(const std::string &why, const std::string &peerOs)> hotspot; // ask the person for the phone's own
    std::function<bool()> cable; // the phone is on a USB cable here
    std::function<bool()> fallback; // General, Network fallback
    std::function<std::vector<Iface>()> ifaces;
    std::function<void(const std::string &)> log;
  };
  NetLink(Loop &loop, Clock &clock, Options o);
  ~NetLink();
  NetLink(const NetLink &) = delete;
  NetLink &operator=(const NetLink &) = delete;

  std::vector<std::function<void()>> onChange, onDropped; // dropped: Back to Bluetooth on the other side

  void started(); // a session
  void transport(); // it moved
  void ended();
  void onMessage(const Json &m); // everything from the other side
  void caps(); // what we can do changed
  void need(const std::string &why, int idleMs = 0, Answer done = {}); // done(true): the session is on Wi-Fi
  void release(const std::string &why);
  void cancel(); // the person gave up
  void drop(); // Back to Bluetooth
  void touch(const std::string &why);
  void joinHotspot(const std::string &ssid, const std::string &pass, Answer done);
  bool holdOut(const Json &m, Send later); // true: it waits, and goes through later
  bool possible() const { return plan() != Plan::none; }
  bool onGroup() const; // the session runs on the link made here
  bool linked() const { return state_ == "hosting" || state_ == "joining" || state_ == "joined"; }
  const std::string &state() const { return state_; } // idle | asking | hosting | joining | joined | hotspot | failed
  Json view() const;

  static bool groupAddress(const std::string &address); // in the ranges of links like these
  static bool ownLan(const std::vector<Iface> &l);

private:
  enum class Plan { none, me, peer, open };
  struct Need {
    std::string why;
    int idleMs;
    int64_t last;
  };
  struct Caps {
    bool host, join;
  };
  bool onBle() const;
  Plan plan() const;
  bool canHost() const { return !noHost_ && o_.host.start && o_.host.can(); }
  bool canJoin() const { return o_.join.start && o_.join.can(); }
  Need *find(const std::string &why);
  void noteLan();
  void lanBack();
  void fallback();
  void ensure(const std::string &why);
  void deadline(int ms);
  void startHost();
  void cantHost(const std::string &error, const std::string *detail);
  void swapped();
  void joinMsg();
  void join(const std::string &ssid, const std::string &pass, bool hotspot, Answer done);
  void fail(const std::string &error);
  void maybeDown();
  void down();
  void dropAll();
  void flush();
  void settle(bool ok);
  void set(const char *state);
  void arm();
  void tick();
  void change();
  void stop(int &timer) { clock_.cancel(timer), timer = 0; }
  void log(const std::string &s) const { if (o_.log) o_.log("[netlink] " + s); }

  Loop &loop_;
  Clock &clock_;
  const Options o_;
  std::string state_ = "idle", kind_, error_, ssid_, pass_;
  std::vector<Need> needs_;
  std::vector<std::string> peerNeeds_;
  std::unique_ptr<Caps> peer_;
  bool noHost_ = false; // it didn't work here this session
  Json::List held_;
  int heldId_ = 0, generation_ = 0;
  Send later_;
  std::vector<Answer> waiters_;
  int ask_ = 0, linger_ = 0, back_ = 0, ticker_ = 0;
  bool hostReady_ = false, lanGone_ = false;
  int64_t lanBack_ = 0, lanChecked_ = 0;
  std::map<std::string, int64_t> lanSeen_; // when a session with it last ran on an ordinary network
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
