// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Each system's own virtual camera (*/vcam.js), for VirtualCam. Linux: a v4l2loopback device, installed with one password prompt. Windows 11:
// a media source registered with one administrator prompt. The Mac: a Camera Extension in TwinDesk.app, or OBS's. The programs that feed
// them are today's (twindesk-vcam). What reads the disk or waits runs on a thread.
#pragma once
#include "inorder.h"
#include "program.h"
#include "vcam.h"

namespace td {

struct CamPlaces {
  enum System { Linux, Windows, Mac } system;
  std::string tools;   // where twindesk-vcam is: linux-helper/bin, windows-helper/bin, Contents/MacOS
  std::string arch;    // Windows: x64 or arm64, the system's own: Frame Server runs that
  std::string scripts; // Windows: today's windows/scripts
  std::string data;    // … and our own folder, for what the elevated one says
  std::string contents; // the Mac: TwinDesk.app/Contents
  std::string root;    // tests: before /sys, C:\ and /Applications
  int build = 0;       // Windows' build number
  static CamPlaces here(const std::string &app, const std::string &data);
};

struct CamRun { // tests have their own
  using Done = std::function<void(const Program::Result &, bool late)>;
  std::function<void(std::vector<std::string> command, int ms, std::function<void(const std::string &)> out, Done)> run;
  std::function<std::unique_ptr<CamDriver::Feed>(std::vector<std::string> command, CamDriver::Of, std::function<void(const std::string &)> said)> feed;
  static CamRun real(Loop &loop);
};

// log: what a feed complains of. loop: null only in tests (everything at once).
std::unique_ptr<CamDriver> camDriver(Clock &clock, Loop *loop, CamPlaces places, CamRun run, std::function<void(const std::string &)> log);

} // namespace td
