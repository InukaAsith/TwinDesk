// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's or iPad's session through its USB cable (shared/iosnet.js). usbmuxd connects to a port on the device; nothing goes the other
// way. So a few connections wait at the app's port there, each greeted with this computer's id and name; the app writes "OPEN <port>" on
// one, and it's joined to that port here (the session's server, the relay, the files). To the server it comes from 127.0.0.1.
#pragma once
#include "sockets.h"
#include "json.h"
#include <atomic>
#include <mutex>
#include <set>
#include <thread>

namespace td {

namespace plist { // the little of it usbmuxd speaks
std::string write(const Json &dict); // strings, numbers, booleans
Json read(const std::string &xml);
} // namespace plist

class Mux { // one conversation with usbmuxd
public:
  static std::shared_ptr<Mux> open(Sockets &net);
  ~Mux() { close(); }
  void send(const Json &dict, uint32_t tag = 1);
  void close(); // says nothing more
  void over(); // the same as when it closes
  // After a Connect went through, onRaw set inside onMessage: it's the device's port from then on.
  void write(std::string b);
  TcpSock &sock() const { return *sock_; } // not after onClose
  std::function<void()> onOpen, onClose; // onClose: however it went
  std::function<void(std::string_view)> onRaw;
  std::function<void(const Json &, const std::string &rest)> onMessage; // rest: what came with it

private:
  void data(std::string_view d);
  std::shared_ptr<TcpSock> sock_;
  std::string buf_;
  std::weak_ptr<Mux> me_;
};

class IosNet { // on its thread
public:
  static constexpr int kAppPort = 47820, kSession = 47800, kRelay = 47802;
  struct Ports { int session = 0, files = 0; }; // which the app may reach here, beside the relay; 0: not now
  struct Device {
    std::string serial;
    bool app = false; // TwinDesk answers on it
    bool operator==(const Device &o) const { return serial == o.serial && app == o.app; }
  };
  struct Hooks {
    std::string id;
    std::function<void()> change;
  };
  using Linked = std::function<void(const std::string &id, const std::string &name)>; // "": no
  IosNet(Clock &clock, Sockets &net, Hooks h);
  ~IosNet();
  IosNet(const IosNet &) = delete;
  IosNet &operator=(const IosNet &) = delete;

  void name(const std::string &n) { name_ = n; }
  void ports(Ports p) { ports_ = p; }
  std::vector<Device> view() const;
  void askLink(const std::string &serial, Linked done); // "Link this iPhone's cable?" there: which TwinDesk app it is. The person has 3 minutes

private:
  struct Dev {
    int64_t id = 0;
    std::string serial;
    bool app = false;
    int opening = 0, retry = 0;
    std::set<std::shared_ptr<Mux>> waiting, muxes; // muxes: on their way to the port
  };
  using D = std::shared_ptr<Dev>;
  struct Join {
    std::shared_ptr<Mux> dev;
    std::shared_ptr<TcpSock> here;
  };
  struct Ask;
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  D find(int64_t id) const;
  void listen();
  void attached(int64_t id, const std::string &serial);
  void detached(int64_t id);
  void fill(int64_t id);
  void open(const D &d);
  void waits(const D &d, const std::shared_ptr<Mux> &m, const std::string &rest);
  void join(const std::shared_ptr<Mux> &dev, int port, const std::string &first);
  std::string hello(const char *word) const;

  Clock &clock_;
  Sockets &net_;
  const Hooks h_;
  std::string name_;
  Ports ports_;
  std::shared_ptr<Mux> listener_;
  std::vector<D> devs_;
  std::vector<std::weak_ptr<Dev>> all_; // … and those that left, while a connection to one is still on its way
  std::set<std::shared_ptr<Join>> joins_;
  std::set<std::shared_ptr<Ask>> asks_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// The same on a thread of its own: a picture on its way through the cable holds nothing up.
class IosNetThread {
public:
  IosNetThread(Loop &main, const std::string &id, const std::string &name, std::function<void()> change);
  ~IosNetThread();
  void name(const std::string &n);
  void ports(IosNet::Ports p);
  const std::vector<IosNet::Device> &view() const { return view_; }
  void askLink(const std::string &serial, IosNet::Linked done);

private:
  Loop &main_;
  Loop loop_;
  LoopSockets net_;
  std::unique_ptr<IosNet> it_; // its thread's
  std::vector<IosNet::Device> view_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  std::thread thread_;
};

} // namespace td
