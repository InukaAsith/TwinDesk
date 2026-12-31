// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The presentation remote's laser, shared/laser.js: a glowing red dot on this computer's screen that follows the pointer while the phone points. A
// see-through window the size of the display the pointer is on, above everything (a slideshow in full screen too), that clicks go through; about 60
// times a second the dot goes where the pointer is. The window goes away when it's off.
#pragma once
#include "apppart.h"

namespace td {

class AppLaser {
public:
  explicit AppLaser(AppPart part) : p_(std::move(part)) {}
  ~AppLaser() { set(false); }
  void set(bool on);

private:
  void tick();
  void at(const Json &cursor);
  void open(const Pages::Box &b);
  const AppPart p_;
  std::unique_ptr<Pages::Page> page_;
  bool on_ = false, there_ = false, asked_ = false;
  int timer_ = 0;
  std::string display_, last_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
