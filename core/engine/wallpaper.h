// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's desktop picture, small, for Home's card and Flick's Try it (shared/wallpaper.js). "" when there's none to read.
#pragma once
#include "apppart.h"
#include "program.h"

namespace td {

class Wallpaper {
public:
  using Then = std::function<void(const std::string &jpeg)>; // base64
  Wallpaper(Loop &loop, WindowPipe &window) : loop_(loop), window_(window) {}
  ~Wallpaper() { *alive_ = false; }
  void get(Then then);
  // A picture's file, small, as a JPEG; fits w and h.
  void small(const std::string &path, int w, int h, Then then);

private:
  void where(std::function<void(const std::string &)> then);
  void run(const std::vector<std::string> &command, std::function<void(std::string)> then);
  void have(const std::string &jpeg);
  Loop &loop_;
  WindowPipe &window_;
  std::vector<Then> waiting_;
  int64_t at_ = -1000000; // read again after a minute at most
  std::string had_;
  std::vector<std::unique_ptr<Program>> running_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
