// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// windows/wifi.js: this PC's Wi-Fi for a session through Bluetooth (netlink.h): hosting a network (Wi-Fi Direct's, in the helper), or
// joining the other side's with netsh, and back to the network it was on. What it does and why, Windows' Location too: as described
// there. On the engine's thread; what it asks for answers later.
#pragma once
#include "helper.h"
#include <deque>
#include <optional>
#include <set>

namespace td {

class WifiWin {
public:
  using Done = std::function<void(const std::string &error)>; // "": it worked
  struct Address {
    std::string name, address; // the adapter's, not this computer's own ones; IPv6 too
  };
  struct Hooks {
    // netsh wlan …: what it wrote, and whether it ended well. Its answer never comes inside the call, as the helper's.
    std::function<void(const std::vector<std::string> &args, std::function<void(bool ok, const std::string &out)>)> netsh;
    std::function<void(const char *cmd, Json args, int ms, Helper::Reply)> helper;
    std::function<std::vector<Address>()> addresses;
    std::function<void()> location; // netsh refused for want of Location: its settings
  };
  WifiWin(Clock &clock, Hooks h);
  ~WifiWin() { *alive_ = false; }
  WifiWin(const WifiWin &) = delete;
  WifiWin &operator=(const WifiWin &) = delete;

  bool can() const { return ok_; }
  bool canHost() const { return hostOk_; }
  bool refusedLocation() const { return refused_; } // the last join
  void refresh(std::function<void(bool changed)> done); // not called when the helper doesn't answer
  void host(const std::string &ssid, const std::string &pass, Done done);
  void unhost();
  void join(const std::string &ssid, const std::string &pass, Done done);
  void leave();
#ifdef _WIN32
  static std::vector<Address> here();
#endif

private:
  using Then = std::function<void()>;
  struct Queue { // one after another
    std::deque<std::function<void(Then next)>> l;
    bool busy = false;
  };
  struct Join {
    int generation, tries = 0;
    std::string ssid, pass;
    std::set<std::string> before;
    int64_t until = 0;
    Done done;
    Then next;
  };
  using JoinPtr = std::shared_ptr<Join>;
  struct Said {
    bool ok, location;
    std::string out; // or why not
  };
  void add(Queue &q, std::function<void(Then next)> task);
  void run(Queue &q);
  void netsh(const std::vector<std::string> &args, std::function<void(const Said &)> fn);
  void allowed(const std::vector<std::string> &args, std::function<void(const std::string &error, bool location)> fn);
  void ask(const char *cmd, Json args, int ms, Helper::Reply fn);
  void wait(int ms, Then fn);
  void hold(const char *who, Done done);
  void release(const char *who, Then done);
  void current(std::function<void(std::optional<std::string>)> fn);
  std::vector<std::string> addresses() const;
  bool hasAddress() const;
  bool stale(const JoinPtr &j);
  void fail(const JoinPtr &j, const std::string &why);
  void profile(const JoinPtr &j);
  void look(const JoinPtr &j);
  void looked(const JoinPtr &j);
  void leaving(Then done);

  Clock &clock_;
  const Hooks on_;
  bool ok_ = false, hostOk_ = false, refused_ = false, wasOff_ = false; // wasOff_: Wi-Fi, before we needed it
  std::string joined_, previous_;
  std::set<std::string> holds_; // host, join: who needs it on
  Queue radio_, joins_, hosts_;
  int generation_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
