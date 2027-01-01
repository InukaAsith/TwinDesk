// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phones and tablets that let computers connect, dialled by this Mac. dialPhone is shared/dialphone.js: a line each way, then the
// connection is the session server's like any other. Tablets is mac/ble-android.js: one that's only near over Bluetooth gets a pipe
// through the helper, whose end here is a port to dial. engine/test/appmacble.js holds both against the JavaScript.
#pragma once
#include "ble.h"
#include "disk.h"

namespace td::mac {

struct Target {
  std::string address;
  int port = 0;
};
std::optional<Target> target(const std::string &typed, int port = 47807); // "ip", "name:port", "[v6]:port"

// take: the connection, TLS comes next on it; or why not.
using Dialled = std::function<void(const std::string &error, int fd)>;
void dialPhone(Loop &loop, Disk &disk, const Target &to, const std::string &id, Dialled done);

class Tablets {
public:
  using Opened = std::function<void(const std::string &error, int port)>;
  Tablets(Loop &loop, Clock &clock, Helper &helper, std::function<Json()> self, std::function<void()> change); // self: {id, name, os}
  ~Tablets();
  Tablets(const Tablets &) = delete;
  Tablets &operator=(const Tablets &) = delete;

  void scan(int ms); // the radio is only on while someone asked
  void stopScan();
  Json view() const; // {scanning, tablets: [{id, name}]}
  void open(const std::string &id, Opened done);

private:
  struct Found {
    std::string dev, id, name;
    int64_t seen = 0;
  };
  struct Wait {
    int n, timer;
    std::function<void(const std::string &error)> done;
  };
  struct Way {
    int listen = -1, n = 0;
    ble::Pipe::Ptr pipe;
  };
  void event(const std::string &name, const Json &m);
  void radio();
  void prune();
  void wait(const std::string &event, const std::string &dev, int ms, std::function<void(const std::string &)> done);
  void settle(const std::string &event, const std::string &dev, const std::string &error);
  void failAll(const std::string &dev, const std::string &why);
  void link(const std::string &dev, std::function<void(const std::string &)> done);
  void pipe(const std::string &dev, Opened done);
  void closePipe(const std::string &dev);

  Loop &loop_;
  Clock &clock_;
  Helper &helper_;
  const std::function<Json()> self_;
  const std::function<void()> change_;
  int burst_ = 0, prune_ = 0, next_ = 0;
  bool radio_ = false;
  ble::Named<Found> found_;
  ble::Named<bool> links_; // true: up; false: on its way
  std::map<std::string, std::vector<Wait>> waits_;
  std::map<std::string, Way> ways_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td::mac
