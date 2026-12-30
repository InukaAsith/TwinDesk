// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pointer moves summed into one message (shared/kvm-moves.js): while the way out is backed up they go on summing, so the
// pointer goes to where it is now, not through old moves. And how long the other computer has been silent (shared/silence.js).
#pragma once
#include "loop.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <limits>
#include <optional>

namespace td {

class KvmMoves {
public:
  struct Options {
    std::function<void(double dx, double dy)> send;
    std::function<void(std::function<void()>)> soon; // after what came in with this one (setImmediate)
    std::function<int()> delay;                      // ms; 0 or none: soon
    std::function<double()> backlog;                 // bytes waiting
    std::function<double()> limit;                   // more than this waiting: backed up
    std::function<double()> maxWait;                 // ms backed up before one goes anyway; none: waits for room
  };
  KvmMoves(Clock &clock, Options o) : clock_(clock), o_(std::move(o)) {}
  ~KvmMoves() { clear(); }
  KvmMoves(const KvmMoves &) = delete;
  KvmMoves &operator=(const KvmMoves &) = delete;

  bool pending() const { return has_; }
  void add(double dx, double dy) {
    count++;
    if (!has_) has_ = true, x_ = y_ = 0, schedule(o_.delay ? o_.delay() : 0);
    x_ += dx, y_ += dy;
  }
  void flush() { // what's summed goes now: before a click or a key
    const bool had = has_;
    drop();
    if (had) o_.send(x_, y_);
  }
  void drop() { clear(), has_ = false, since_ = 0; }

  static inline uint64_t count = 0; // of all of them, for the log

private:
  void schedule(int ms) {
    if (timer_ || *asked_) return;
    if (ms > 0) return void(timer_ = clock_.after(ms, [this] { timer_ = 0, go(); }));
    *asked_ = true;
    o_.soon([this, asked = asked_] {
      if (*asked) *asked = false, go();
    });
  }
  void clear() {
    clock_.cancel(timer_), timer_ = 0;
    if (*asked_) *asked_ = false, asked_ = std::make_shared<bool>(false); // the one on its way finds nothing
  }
  void go() {
    if (!has_) return;
    if ((o_.backlog ? o_.backlog() : 0) > (o_.limit ? o_.limit() : kNever)) {
      const int64_t now = clock_.now();
      if (!since_) since_ = now;
      if (double(now - since_) < (o_.maxWait ? o_.maxWait() : kNever)) return schedule(std::max(2, o_.delay ? o_.delay() : 0));
    }
    flush();
  }
  static constexpr double kNever = std::numeric_limits<double>::infinity();

  Clock &clock_;
  Options o_;
  std::shared_ptr<bool> asked_ = std::make_shared<bool>(false);
  int timer_ = 0;
  bool has_ = false;
  double x_ = 0, y_ = 0;
  int64_t since_ = 0; // first held back at
};

// Counted from the crossing, then from each look that finds something new was heard; the computer's clock doesn't matter.
class Silence {
public:
  explicit Silence(std::function<double()> now = steady) : now_(std::move(now)) { start(); }
  void start() { at_ = now_(), rx_.reset(); }
  double ms(double lastRx) {
    if (rx_ && lastRx != *rx_) at_ = now_();
    rx_ = lastRx;
    return now_() - at_;
  }

private:
  static double steady() { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
  std::function<double()> now_;
  double at_ = 0;
  std::optional<double> rx_;
};

} // namespace td
