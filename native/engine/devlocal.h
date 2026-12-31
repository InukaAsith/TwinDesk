// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's own controls, for the other device's Overview (shared/devlocal.js): ring until stopped, lock, sleep, Bluetooth on or off, Do
// not disturb, the output volume, its battery. By the same programs as today, with what it can't do left out of can():
//   Windows: PowerShell. Mac: afplay, pmset, blueutil when it's installed, osascript. Linux: pw-play or paplay, loginctl, systemctl,
//   bluetoothctl, GNOME's show-banners, wpctl or pactl, the kernel's battery files.
#pragma once
#include "devctl.h"
#include <filesystem>

namespace td {

class DevLocal final : public DevControls {
public:
  using Ran = std::function<void(bool ok, const std::string &out)>; // out: trimmed, also of one that failed
  struct System {
    std::string platform; // "linux", "win32", "darwin"
    std::function<void(const std::vector<std::string> &command, int ms, Ran)> run; // execFile
    std::function<std::function<void()>(const std::vector<std::string> &command, std::function<void()> gone)> ring; // until what it gives is called; gone: it ended by itself
    std::function<bool(const std::string &tool)> which; // in PATH
    std::function<void(const Json &note)> note; // a notification that stays, {title, body, actions}: a click or Stop is stopRinging(). null: gone
    std::filesystem::path root; // tests: what /sys and /usr are under
  };
  DevLocal(Clock &clock, System s);
  ~DevLocal() override;
  static System here(Loop &loop); // without note

  Json can() const override { return caps_; }
  void state(std::function<void(Json)> done) override;
  void act(const Json &cmd, std::function<void()> done) override;
  void stop() override { ring(false); }
  void stopRinging(); // here: the other side hears it

  // The battery, {battery, charging} or {}: the last known, read again in the background now and then.
  Json batteryNow();
  Json batteryKnown(); // nothing is started for it
  // A mesh manager's: {restart, shutdown, unlock}
  Json powerCan() const;
  void power(const std::string &act); // restart, shutdown

private:
  using Args = std::vector<std::string>;
  struct Look;
  void ring(bool on);
  void pop(bool on);
  void run(Args command, Ran done, int ms = 8000);
  void ps(const std::string &script, Ran done, int ms = 8000);
  void only(Args command, std::function<void()> done) { run(std::move(command), [done = std::move(done)](bool, const std::string &) { done(); }); }
  void next(const std::shared_ptr<Look> &l);
  void seen(const Json &b);
  Json linuxBattery() const;
  bool there(const std::string &path) const;
  std::string blueutil() const;

  Clock &clock_;
  const System s_;
  const bool win_, mac_;
  Json caps_, battery_; // null: never read
  bool noBattery_ = false, busy_ = false, macBattery_ = true;
  int64_t batteryAt_ = 0;
  std::function<void()> ringer_;
  int64_t rings_ = 0;
  int timer_ = 0;
  bool noted_ = false;
  const std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
