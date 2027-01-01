// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// in.* from a device that shows something of this computer: windows/remote-input.js. What the helper has to do, checked:
// the pointer, a stylus, fingers, the wheel and keys. engine/test/remoteinput.js holds it against today's.
#pragma once
#include "json.h"
#include <functional>

namespace td {

Json penOf(const Json &v); // P.penOf
struct PenPoint {
  double x, y;
  Json pen;
};
std::vector<PenPoint> penPoints(const Json &v, const Json &pen); // P.penPoints

class RemoteInput {
public:
  struct Hooks {
    std::function<bool()> allowed; // this computer may be controlled now
    std::function<bool()> swap;    // Ctrl and Cmd change places (a Mac there)
    std::function<void(const std::string &cmd, const Json &args)> helper;
    std::function<bool()> multi;   // Linux: real touch with several screens too (pcScreen.multitouch); may be missing
  };
  struct Where { // what of this computer the device sees; x and y are 0–1 over it
    std::function<void(double x, double y)> move;
    std::function<void()> before; // a button or key goes down
    std::function<void(double x, double y, const Json &pen)> pen; // none: a stylus is a mouse
    std::function<void(const std::vector<Json> &)> touch;         // none: no fingers
  };
  explicit RemoteInput(Hooks h) : on_(std::move(h)) {}

  void handle(const Json &m, const Where &w, bool force = false);
  void release(); // let go of whatever is still held

  // The monitor at x, y (in the helper's pixels), w × h.
  Where screen(double x, double y, double w, double h) const;

private:
  void inject(Json ev) const { on_.helper("inject", Json{{"ev", std::move(ev)}}); }
  void settle(int mods, const std::string &pressing);

  const Hooks on_;
  std::vector<std::pair<std::string, std::string>> keys_; // down there -> what's pressed here
  bool held_ = false, touching_ = false, forced_ = false;
};

} // namespace td
