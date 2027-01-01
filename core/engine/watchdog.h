// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The main thread stuck for good (shared/watchdog.js): a TwinDesk that still holds its port and answers nothing. A thread of its own looks
// at a counter the main thread bumps every second. Held up 5 s and back: a line in the log. Held up 30 s: what's known goes into
// TwinDesk.log and crash.log, TwinDesk is started again, and this one is ended; the third time within ten minutes it's only ended.
// A computer asleep stops this thread too, and that's no stall. Nothing counts before the first beat, but a start that never ends does.
// engine/test/debug.js holds the judge against the JavaScript; test/watchdog.cpp gets stuck for real.
#pragma once
#include "applog.h"
#include "loop.h"
#include <atomic>
#include <optional>

namespace td {

class Watchdog {
public:
  class Judge {
  public:
    struct Said { char what; int64_t ms, since; bool start; }; // h: held up, and back; b: slow to begin; s: stuck
    Judge(int64_t warn, int64_t limit, int64_t pause) : warn_(warn), limit_(limit), pause_(pause) {}
    std::optional<Said> look(unsigned count, int64_t dt, int64_t now);

  private:
    const int64_t warn_, limit_, pause_;
    std::optional<unsigned> seen_;
    int64_t stuck_ = 0, since_ = 0, boot_ = 0;
    bool fired_ = false;
  };
  struct Options {
    int beat = 1000, warn = 5000, limit = 30000, pause = 3000; // ms
    bool dry = false; // tests: says what it would do
    std::vector<std::string> command; // what starts it again; an AppImage: that file, as its mount goes with us
  };

  // At the very start, before the lock that keeps one TwinDesk running: when a watchdog started this one, waits for the stuck one to be
  // gone. What to say about it once there's a log, or nothing.
  static std::string cameFrom();

  Watchdog(Loop &loop, AppLog &log, Options o); // from the loop's thread
  ~Watchdog();

private:
  void beat();
  void work();
  void stuck(const Judge::Said &s);

  Loop &loop_;
  AppLog &log_;
  const Options o_;
  const int64_t began_;
  std::atomic<unsigned> beats_{0};
  int timer_ = 0;
  std::mutex lock_;
  std::condition_variable wake_;
  bool over_ = false;
  std::thread thread_;
};

} // namespace td
