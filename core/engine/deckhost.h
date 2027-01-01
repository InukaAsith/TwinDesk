// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer, for decksys.h: its processor, memory and heat as Node counts them, and Linux's tools.
#pragma once
#include "program.h"
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace td::host {

std::pair<double, double> cpu(); // since it started: idle, all; the same unit
double load(); // of the last minute, for each processor
double ram(); // in use, 0–1
int there(const std::string &path); // where a link leads: 0 nothing, 1 a folder or another thing, 2 a file
bool which(const std::string &tool); // in PATH
bool thermal(); // Linux: it says how hot it is
std::vector<std::pair<std::string, double>> zones(); // … each zone's kind and °C. May take some ms

// The desktop's tools (pactl, gsettings, …), run directly, never through a shell.
class Tools {
public:
  using Done = std::function<void(const std::string &why, const std::string &out)>;
  explicit Tools(Loop &loop) : loop_(loop) {}
  void run(const std::vector<std::string> &command, int ms, Done done); // on the loop, never inside the call; none after it's deleted

private:
  Loop &loop_;
  int64_t next_ = 0;
  std::map<int64_t, std::unique_ptr<Program>> open_;
};

} // namespace td::host
