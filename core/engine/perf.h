// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How busy this computer is, for the phone's PC performance widget (shared/perf.js): one answer to one tap there.
//   {cpu, ram, memTotal, temp?, disk?: {used, total}, net?: {down, up}, battery?, charging?}
//   cpu, ram 0–1; temp °C; sizes in bytes; net in bytes a second. What isn't known is left out.
// Between asks nothing is read and no timer runs, and it never starts a process: no graphics card, and the network's speed only on Linux.
#pragma once
#include "json.h"
#include "loop.h"
#include <filesystem>
#include <memory>
#include <optional>

namespace td {

class Perf {
public:
  struct Net { double down = 0, up = 0; };
  struct Look { double idle = 0, all = 0; std::optional<Net> net; }; // since it started
  struct Levels { double ram = 0, temp = 0; std::optional<std::pair<double, double>> disk; }; // ram, temp: NAN when not known; used, total
  struct Hooks { // asked on the loop, answered on it
    double memTotal = 0;
    std::function<void(std::function<void(Look)>)> look;
    std::function<void(std::function<void(Levels)>)> levels;
    std::function<Json()> battery; // DevLocal::batteryKnown
  };
  Perf(Clock &clock, Hooks h) : clock_(clock), on_(std::move(h)) {}
  ~Perf();
  void get(std::function<void(Json)> done); // asks that come together get the same reading

  // This computer. away: Disk::run. mac: the helper's deckState, {memUsed, temp}, once a reading (else none of them there).
  static Hooks here(std::function<void(std::function<std::function<void()>()>)> away, std::function<void(std::function<void(Json)>)> mac, std::function<Json()> battery);
  static std::optional<Net> linuxNet(const std::filesystem::path &root = "/sys/class/net"); // its real adapters only: a VPN's go through one as well
  static double linuxRam(const std::string &meminfo); // NAN: it doesn't say
  static double hottest(const std::vector<std::pair<std::string, double>> &zones); // the processor's, else the hottest; NAN: none

private:
  void said(const Look &was, int64_t took, const Look &now, const Levels &l);
  Clock &clock_;
  const Hooks on_;
  int64_t lastAt_ = 0;
  Json last_;
  std::vector<std::function<void(Json)>> waiting_;
  int timer_ = 0;
  const std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
