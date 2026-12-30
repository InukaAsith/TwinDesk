// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A program of ours beside the engine (the screen's: native/screen/tdscreen.cpp), so what it loads is gone with it. Both
// say one JSON object a line. It ends when its stdin does, so none outlives the engine.
#pragma once
#include "json.h"
#include "loop.h"
#include <sys/types.h>

namespace td {

class Child {
public:
  // said: each line. gone: once, after the last line, however it ended; the Child may be deleted in it.
  Child(Loop &loop, const std::vector<std::string> &command, std::function<void(const Json &)> said, std::function<void()> gone, size_t line = 64 * 1024); // line: a longer one ends it
  ~Child(); // ends it
  Child(const Child &) = delete;
  Child &operator=(const Child &) = delete;

  void say(const Json &m);
  pid_t pid() const { return pid_; }

private:
  static void reap(Loop &loop, pid_t pid, int tries);
  void readable();
  void writable();
  void end();

  Loop &loop_;
  const size_t line_;
  std::function<void(const Json &)> said_;
  std::function<void()> gone_;
  pid_t pid_ = -1;
  int in_ = -1, out_ = -1;
  std::string got_, rest_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
