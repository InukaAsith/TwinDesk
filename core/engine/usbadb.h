// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Is a phone with USB debugging on the cable? Asked of the system, without adb (shared/usbadb.js): adb and its server run only once a phone
// is linked or plugged in. Linux: /sys; Windows: the registry; the Mac: ioreg, or its helper, which says when one is plugged in or out.
#pragma once
#include "inorder.h"
#include "program.h"
#include <list>
#include <memory>
#include <optional>

namespace td {

class UsbAdb {
public:
  using Done = std::function<void(bool)>;
  UsbAdb(Clock &clock, std::function<void(Done)> system) : clock_(clock), system_(std::move(system)) {} // system: tests
  explicit UsbAdb(Loop &loop);
  void present(Done done); // never inside the call; cheap enough for every couple of seconds
  // From a helper that watches (the Mac's usbWatch and its usbAdb events); nothing: it's gone, or an older one: the system is asked.
  void answered(std::optional<bool> present);
  void event(bool present);
  std::function<void(bool)> onChange;
  std::function<void(const std::string &)> log;

  static bool ioreg(const std::string &out); // one interface of class 255, subclass 66, protocol 1
  static bool count(const std::string &out); // of a driver's Enum key

private:
  void drivers(size_t k, Done done);
  void run(const std::vector<std::string> &command, std::function<void(const std::string &)> done);
  Clock &clock_;
  std::function<void(Done)> system_;
  std::optional<bool> known_;
  int64_t checked_ = 0;
  Loop *loop_ = nullptr;
  std::list<std::unique_ptr<Program>> running_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  std::unique_ptr<InOrder> disk_;
};

} // namespace td
