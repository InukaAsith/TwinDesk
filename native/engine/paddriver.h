// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The real gamepad here: windows/gamepad.js (an Xbox 360 or DualShock 4 controller every game sees, through the ViGEmBus driver, which is installed the
// first time) and linux/gamepad.js (a uinput gamepad with such a controller's ids; the first time a udev rule gives the person at the computer
// /dev/uinput). twindesk-pad makes the controller and takes the states on its stdin.
#pragma once
#include "firewall.h"
#include "pads.h"

namespace td::pads {

// writer: linux-helper/bin/twindesk-pad. run: runner(loop). device: tests
std::shared_ptr<Driver> uinput(Loop &loop, const std::string &writer, Firewall::Run run, const std::string &device = "/dev/uinput");

struct Windows {
  std::string program; // windows-helper/bin/twindesk-pad.exe
  std::string scripts, data; // windows/scripts; our own folder, for the setup and what came of it
  ps::Run ps;
  std::function<ps::Portable()> portable;
};
std::shared_ptr<Driver> vigem(Loop &loop, Windows w);

} // namespace td::pads
