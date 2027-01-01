// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A program of ours beside the engine (the screen's: native/screen/tdscreen.cpp), so what it loads is gone with it. Both
// say one JSON object a line. It ends when its stdin does, so none outlives the engine.
#pragma once
#include "json.h"
#include "loop.h"
#include <mutex>
#ifndef _WIN32
#include <sys/types.h>
#endif

namespace td {

class Child {
public:
#ifdef _WIN32
  using Pid = unsigned long;
#else
  using Pid = pid_t;
#endif
  // said: each line. gone: once, after the last line, however it ended; the Child may be deleted in it.
  Child(Loop &loop, const std::vector<std::string> &command, std::function<void(const Json &)> said, std::function<void()> gone, size_t line = 64 * 1024); // line: a longer one ends it
  ~Child(); // ends it
  Child(const Child &) = delete;
  Child &operator=(const Child &) = delete;

  void say(const Json &m) { write(m.text() + "\n"); }
  void write(const std::string &bytes); // as they are
  // A line for it from any thread, also after this is gone. False: it can't take it at once, and nothing of it went.
  using Quick = std::function<bool(const std::string &line)>;
  Quick quick() const;
  Pid pid() const { return pid_; }
#ifdef __APPLE__
  void finishHelper(); // stdin ends first, stdout stays open until the Swift helper exits
#endif

private:
#ifdef _WIN32
  struct Pipes; // child_win.cpp: each has a thread, as Windows can't wait for one beside sockets
#else
  static void reap(Loop &loop, pid_t pid, int tries);
  void readable();
  void writable();
  struct In { // its stdin, which quick() shares
    std::mutex lock;
    int fd = -1;
    std::string rest;
  };
  const std::shared_ptr<In> in_ = std::make_shared<In>();
#endif
  void took(); // whole lines in got_
  void end();

  Loop &loop_;
  const size_t line_;
  std::function<void(const Json &)> said_;
  std::function<void()> gone_;
  Pid pid_ = Pid(-1);
  int out_ = -1;
  std::string got_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
#ifdef _WIN32
  std::shared_ptr<Pipes> pipes_;
#endif
};

} // namespace td
