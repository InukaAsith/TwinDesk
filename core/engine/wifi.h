// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/wifi.js: this computer's Wi-Fi for a session through Bluetooth (netlink.h), through NetworkManager's nmcli: hosting a
// network, beside its own one where the adapter can, or joining the other side's. What it does and why: as described there.
// Everything here waits for other programs, so each thing asked for has a thread. They take turns where the JavaScript
// awaits: each goes on between two turns of the engine's loop, which waits the microseconds until it waits again itself.
// So the order is JavaScript's, and what takes long is never waited for here.
#pragma once
#include "json.h"
#include "loop.h"
#include <condition_variable>
#include <list>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <thread>

namespace td {

class Wifi {
public:
  using Done = std::function<void(const std::string &error)>;
  struct Options {
    std::string tool, toolSource; // twindesk-wifiap: installed, and the app's own copy
    std::function<bool()> keepWifi; // General: host beside the adapter's network when it can. Called from any thread
    std::function<void()> onChange;
    std::function<void(const std::string &)> log;
    int hurry = 1; // tests: waits are this much shorter
  };
  Wifi(Loop &loop, Options o);
  ~Wifi();
  Wifi(const Wifi &) = delete;
  Wifi &operator=(const Wifi &) = delete;

  bool can() { return read([&] { return ok_; }); }
  bool canHost(const std::string &peerOs) { return peerOs != "android" && read([&] { return apOk_; }); } // a phone can't join an access point: it hosts
  bool band5() { return read([&] { return band5_; }); }
  Json side(); // hosting beside its network, for General
  void refresh(std::function<void(bool changed)> done = {});
  void setup(std::function<void(bool ok)> done = {}); // the tool installed: asks for the password
  void bleTimeout();
  // done isn't called inside the call
  void host(const std::string &ssid, const std::string &pass, Done done);
  void unhost(std::function<void()> done = {});
  void join(const std::string &ssid, const std::string &pass, Done done);
  void leave(std::function<void()> done = {});

  static std::vector<std::string> fields(const std::string &line); // of nmcli -t
  static std::string defaultTool();

private:
  struct Failed {
    std::string what;
    int code;
  };
  struct Stopped {}; // the app ends
  struct Task {
    std::thread thread;
    std::unique_lock<std::mutex> lock;
    bool parked = false, over = false, turn = false;
  };
  using Args = std::vector<std::string>;
  struct Channel {
    int chan;
    std::string band;
  };

  template <class F> bool read(F f) {
    std::lock_guard<std::mutex> l(m_);
    return f();
  }
  void go(std::function<void()> fn); // on a thread, until it first waits before this returns
  void begin(std::unique_lock<std::mutex> &l, std::function<void()> fn);
  void away(const std::function<void()> &wait); // the others' turn meanwhile
  void park(Task &t);
  void sleep(int ms);
  void say(std::function<void()> fn); // on the engine's thread
  void changed();
  void log(const std::string &s) { if (o_.log) say([this, s] { o_.log("[wifi] " + s); }); }

  std::string exec(Args command, int ms, bool nm);
  std::string run(Args command, int ms = 20000) { return exec(std::move(command), ms, false); }
  std::string nmcli(Args args, int ms = 20000);
  std::string tried(Args command, int ms, bool nm); // "" when it fails
  void up(const std::string &name, const std::string &pass, const std::string &ifname, int wait);
  bool installed() const;
  bool current() const { return version_ && *version_ == kVersion; }
  bool haveTool();
  std::string askVersion();
  bool doSetup();
  void doBleTimeout();
  bool doRefresh();
  void checkBoth(const std::string &dev);
  std::string aside();
  std::optional<Channel> channel();
  std::string network();
  void back();
  void doHost(const std::string &ssid, const std::string &pass);
  void doUnhost();
  void doJoin(const std::string &ssid, const std::string &pass);
  void doLeave();
  bool visible(const std::string &ssid);
  void hold(const char *who);
  void release(const char *who);
  void radio(const std::function<void()> &fn); // one change at a time

  static constexpr const char *kVersion = "3"; // linux-helper/wifiap/wifiap.c WIFIAP_VERSION
  Loop &loop_;
  const Options o_;
  std::mutex m_;
  std::condition_variable turn_;
  std::list<Task> tasks_;
  static thread_local Task *me_;
  int wake_[2] = {-1, -1}; // readable once the app ends
  bool stopping_ = false;

  bool ok_ = false, apOk_ = false, band5_ = true, busy_ = false, both_ = false, cleaned_ = false, wasOff_ = false;
  std::string dev_, bothDev_, vif_, setup_, joined_, previous_, bleError_;
  std::optional<std::string> version_;
  std::set<std::string> holds_;
  int tickets_ = 0, serving_ = 0, running_ = 0;
  std::set<int> queue_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
