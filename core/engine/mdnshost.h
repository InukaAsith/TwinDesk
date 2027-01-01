// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One name on the local network for this computer, the same whatever address it has: shared/web/mdnshost.js. twindesk-xxxxxx.local, answered
// over multicast DNS with this computer's IPv4 addresses, beside the system's own responder on port 5353; a short name as well
// (twindesk.local) while no other computer has it; and the other TwinDesk Web computers there, so that a page can offer a choice.
#pragma once
#include "discovery.h"
#include "json.h"
#include "loop.h"
#include <set>

namespace td {

namespace webnet {
std::vector<Iface> ipv4s(); // this computer's, without those of VPNs and virtual machines
} // namespace webnet

class MdnsHost {
public:
  MdnsHost(Loop &loop, std::string name, std::string alias);
  ~MdnsHost();
  MdnsHost(const MdnsHost &) = delete;
  MdnsHost &operator=(const MdnsHost &) = delete;

  void start();
  void stop();
  bool aliasHeld() const { return held_; }
  const std::string &error() const { return error_; }
  struct Other {
    std::string host, id, name, os;
    std::vector<std::string> ips;
    int port = 0;
    bool shorter = false; // it has the short name
  };
  std::vector<Other> others(); // by name

  std::function<Json()> txt; // {id, name, os, port, short}: what the others list for this one
  std::function<void()> onAlias, onError;

private:
  struct Rr { // a record that came
    int type = 0;
    uint32_t ttl = 0;
    std::string name, ip, target;
    std::map<std::string, std::string> txt;
  };
  struct Peer {
    std::vector<std::string> ips;
    std::map<std::string, std::string> txt;
    bool told = false; // it said its txt
    int64_t seen = 0;
    uint32_t ttl = 0;
  };
  int later(int &timer, int ms, std::function<void()> fn);
  void open();
  void end(bool goodbye);
  void read();
  void took(const std::string &b, const std::string &from, int port);
  void response(const std::vector<Rr> &l);
  void learn(const std::vector<Rr> &l);
  void join();
  void announce();
  void tellAll();
  void probe();
  void step(int n);
  void again();
  void browse();
  void poll();
  void send(const std::string &b, const std::string &via, const std::string &to = {}, int port = 0);
  std::string services(uint32_t ttl) const;
  static std::vector<Rr> answers(const std::string &b);

  Loop &loop_;
  std::string name_;
  const std::string alias_;
  int fd_ = -1;
  bool on_ = false, held_ = false, probing_ = false, taken_ = false;
  std::set<std::string> joined_;
  std::string last_, error_; // last_: the addresses it said
  std::map<std::string, Peer> peers_;
  int retry_ = 0, probe_ = 0, browse_ = 0, poll_ = 0, second_ = 0;
  std::set<int> timers_;
};

} // namespace td
