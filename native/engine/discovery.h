// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Finding devices on the network: {linux,windows,mac}/discovery.js, shared/ports.js. A beacon says we're here,
// a probe asks who else is, an invite asks one to pair.
#pragma once
#include "json.h"
#include "loop.h"
#include <memory>
#include <optional>
#include <set>

namespace td {

namespace ports { // chosen in Settings › General › Advanced, read once at the start
inline constexpr int kTcp = 47800, kUdp = 47801;
int clean(const Json &v, bool tcp); // 0: the standard one
struct Set {
  int tcp = kTcp, udp = kUdp, standard = kUdp; // standard: another one only in tests
  bool one = false;
  std::vector<int> udpAll() const { return udp == standard ? std::vector<int>{udp} : std::vector<int>{udp, standard}; }
};
Set of(const Json &app);
} // namespace ports

struct Iface {
  std::string name, address, netmask, broadcast;
};
struct Ifaces {
  static uint32_t number(const std::string &ip);
  static std::string text(uint32_t n);
  static std::vector<Iface> list(bool cables = false); // IPv4, not this computer's own; cables: also those without a DHCP answer
  static std::string defaultOne(const std::string &routes); // /proc/net/route as text -> the interface to the internet, or ""
  static const char *kind(const std::string &name);
  static std::vector<std::string> rank(const std::vector<Iface> &l, const std::string &peer, const std::string &prefer, const std::string &def);
  // windows/main.js ownAddresses: the connected device's network, Ethernet, Wi-Fi, the rest, virtual ones
  static std::vector<std::string> rankWindows(const std::vector<Iface> &l, const std::string &peer);
  static Json choices(const std::vector<Iface> &l);
  static std::vector<std::string> gateways(const std::string &s); // what Windows' route print says
};

class Discovery {
public:
  struct Options {
    std::string id, name, fp;
    int port = ports::kTcp;
    ports::Set ports;
    bool win = false, mac = false, reclaim = false;
    std::function<std::vector<Iface>()> ifaces = [] { return Ifaces::list(); };
    std::function<int(const std::string &address, const std::vector<Iface> &)> rank; // Mac: how good its network is (lantype.h)
    std::function<std::vector<std::string>()> gateways; // Windows: a phone's hotspot may not pass broadcasts on
    std::function<void(const std::string &)> log;
  };
  struct Extra { // Bluetooth: devices nigh but not on this network
    std::function<Json::List()> list;
    std::function<void(const std::string &id, bool person)> invite;
    std::function<void(const std::string &id)> clearInvite;
  };

  Discovery(Loop &loop, Options o);
  ~Discovery();
  Discovery(const Discovery &) = delete;
  Discovery &operator=(const Discovery &) = delete;

  void start();
  void stop();
  Json::List list() const;
  Json get(const std::string &id) const; // null when it isn't there
  Json nigh(const std::string &id) const; // seen over Bluetooth only
  void clearInvite(const std::string &id);
  void probe(const std::string &address = "");
  void invite(const std::string &address, bool byItself = false);
  void refresh();
  void ask(const std::string &address, std::function<void(const Json &)> done);
  Json status() const;
  void rerank(); // Mac: what each network runs through is known now

  void self(const std::string &fp, int port) { o_.fp = fp, o_.port = port; }
  void rename(const std::string &name) { o_.name = name; }
  bool wantProbes = true; // off while connected
  std::vector<Extra> extras;
  std::function<void()> onChange;
  std::function<void(const Json &)> onInvite;

private:
  static constexpr size_t kMost = 1000; // devices kept: a flood of made-up ones ends there
  struct Route {
    std::string address, via, local;
    int64_t seen = 0;
  };
  struct Device {
    std::string id, name, os, address, fp;
    int port = 0;
    int64_t seen = 0;
    bool invited = false, free = false, tv = false;
    std::vector<Route> routes;
    int dialPort = 0;
    std::vector<Device> addrs; // Mac: what it said from each of its addresses; the best one is the device
  };
  struct Sock {
    int fd = -1, retry = 0;
  };
  void bind(bool standard);
  void failed(bool standard, int err);
  void close(Sock &s);
  void read(bool standard);
  void took(std::string_view text, const std::string &from, int port, bool standard);
  void send(const Json &m, const std::string &address, int port = 0, bool standard = false);
  void beacon();
  void tick();
  void prune();
  void setStatus(bool on, const std::string &error);
  void change() { if (onChange) onChange(); }
  std::vector<std::string> targets() const;
  Json beaconOf() const;
  Json full(const Device &d) const;
  Json::List routesOf(const Device &d) const;
  const Device *best(const Device &d, const std::string &current) const;
  bool choose(Device &d, const std::string &current);
  Device *find(const std::string &id);
  const Device *find(const std::string &id) const { return const_cast<Discovery *>(this)->find(id); }

  Loop &loop_;
  Options o_;
  Sock own_, standard_;
  std::vector<Device> found_; // in the order they were first seen
  std::map<std::string, std::function<void(const Json &)>> waiters_; // by address
  std::vector<std::pair<std::string, std::function<void(const Json &)>>> asked_; // Mac: several may ask the same one
  std::set<std::string> told_;
  int timer_ = 0, beats_ = 0;
  bool on_ = false, running_ = false, localNetwork_ = true; // Mac: whether the system lets us speak to the network
  std::string error_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
