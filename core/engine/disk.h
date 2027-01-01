// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Reading and writing files away from the loop.
#pragma once
#include "loop.h"
#include <condition_variable>
#include <deque>
#include <string>
#include <thread>

namespace td {

// A few threads for the disk, so a slow one doesn't hold up the pointer.
class Disk {
public:
  explicit Disk(Loop &loop) : loop_(loop) {}
  ~Disk(); // waits for what's being read
  Disk(const Disk &) = delete;
  Disk &operator=(const Disk &) = delete;
  // job runs on one of them; what it returns, on the loop.
  void run(std::function<std::function<void()>()> job);

private:
  void work();
  Loop &loop_;
  std::mutex lock_;
  std::condition_variable wake_;
  std::deque<std::function<std::function<void()>()>> jobs_;
  std::vector<std::thread> threads_;
  size_t free_ = 0;
  bool over_ = false;
};

// What went wrong, as Node says it: "ENOSPC: no space left on device, write". The receivers look at its start.
std::string fileError(int e, const char *call, const std::string &path = {});

} // namespace td
