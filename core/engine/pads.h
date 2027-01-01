// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Controllers: what a state of one is as the driver takes it, the driver itself, and shared/pad-share.js, a computer's own controller that plays on
// others. A Mac has no driver: it only sends. engine/test/pads.js holds it against today's.
#pragma once
#include "json.h"
#include "loop.h"
#include <map>
#include <memory>
#include <optional>
#include <set>

namespace td {

namespace pads {
// remote.pad → u16 buttons, i16 lx ly rx ry (y down), u8 lt rt, little-endian.
std::string bytes(const Json &m);
// A DualShock 4 with its gyro: 28 bytes, those with bits 14 (PS) and 15 (the touchpad's click) too, i16 gyro x y z (1/16 degree a second),
// i16 accelerometer x y z (1/8192 g), u16 touch x y (0xFFFF: no finger; 1920 by 943).
std::string motion(const Json &m);
bool touched(const std::string &bytes); // something is held: a button, a trigger, or a stick past where a resting one drifts
constexpr int kUsingMs = 5000; // nothing pressed or moved for this long: it isn't "in use" (it stays plugged in)

// {windows,linux}/gamepad.js: a real controller for the games here. Its answers come later, never inside the call.
struct Driver {
  struct Feed { // plugged in while it's there; deleted: its stdin ends, two seconds later it's gone
    virtual ~Feed() = default;
    virtual void write(const std::string &state) = 0;
  };
  std::string name;
  std::vector<std::string> kinds; // xbox, ds4
  bool motion = false; // ds4 with its gyro and touchpad
  std::function<void(std::function<void(const std::string &why, const Json &)>)> check; // {supported, installed, message}
  std::function<void(std::function<void(const std::string &why)>)> install; // "": it's there
  std::function<std::unique_ptr<Feed>(const std::string &kind, bool motion, std::function<void(bool failed)> gone)> feed;
};
using Load = std::function<std::shared_ptr<Driver>()>; // missing where there's no way
} // namespace pads

class PadShare {
public:
  struct Hooks {
    std::function<void(const std::string &to, const Json &)> send;
    std::function<bool(const std::string &id)> connected;
    std::function<Json()> devices; // [{id, name, os, connected}]
    std::function<Json()> pads; // settings.pads
    std::function<void(const Json &)> put; // as it is now, not saved yet
    std::function<void()> save, change;
    std::function<void(const std::string &to, uint32_t n, const std::string &bytes)> lane; // the fast copy, where the input lane is up; may be missing
    pads::Load load;
  };
  PadShare(Clock &c, Hooks h);
  ~PadShare();
  bool took(const std::string &type, const Json &m, const std::string &from); // pad.*; false: not ours
  void fast(const std::string &from, uint32_t n, const std::string &bytes); // the lane's copy: 12 bytes
  void window(const Json &state); // our own controller, read in the window
  void set(const Json &p);
  void hello(const std::string &device); // it connected
  void stop();
  Json view();
  static Json clean(const Json &v);

private:
  struct Offer {
    std::string name;
    int64_t at;
  };
  Json cfg();
  bool sharing();
  void offerAll();
  void offer(const std::string &to);
  void tick();
  void beat();
  void heard(const Json &m, const std::string &from);
  void offered(const Json &m, const std::string &from);
  void apply(const std::string &from, std::optional<double> n, const std::string &bytes);
  bool fresh(const std::string &from, std::optional<double> n);
  void check(bool install);
  void plug(std::function<void()> then);
  void unplug();
  void used(bool on);
  void timer(int &id, int ms, std::function<void()> fn);

  Clock &clock_;
  const Hooks h_;
  uint32_t n_ = 0; // our states' number
  std::map<std::string, double> last_; // from whom → the newest applied
  std::set<std::string> lanes_;
  std::vector<std::pair<std::string, Offer>> offers_; // controllers shared with this computer
  std::shared_ptr<pads::Driver> driver_;
  std::string driverState_, playing_, busy_, message_, padName_, lastKey_;
  std::unique_ptr<pads::Driver::Feed> feed_;
  int feeds_ = 0, idle_ = 0, beat_ = 0, usedTimer_ = 0;
  double lastB_ = -1;
  int64_t sentAt_ = 0;
  bool used_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
