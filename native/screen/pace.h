// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Can the decoder keep up? A tablet's may manage 60 pictures a second and get 120: it takes them all, each later than the
// one before, until nothing fits any more. What tells is the time from a picture's arrival until it's out. The viewer then
// asks for every second picture, or every third (tds_message, {"t":"pace","fps":60}): even steps, as uneven ones are seen.
#pragma once
#include <algorithm>
#include <cstdint>
#include <deque>

namespace td {

class Pace {
public:
  // A picture came, at now (µs).
  void in(uint64_t now) {
    if (last_ && now > last_ && now - last_ < 200000) every_ += (double(now - last_) - every_) / (came_ < 30 ? 8 : 64);
    last_ = now, came_++;
  }
  // One that had arrived then is out of the decoder. The pictures a second to ask for from now on (0: all there are), or -1: as it is.
  int out(uint64_t now, uint64_t arrived) {
    const double took = double(now - std::min(now, arrived));
    took_.push_back({now, took});
    while (took_.front().first + kSpan < now) took_.pop_front();
    if (took < least_) least_ = took;
    if (!began_) began_ = now;
    if (now < hold_ || now < began_ + kSpan || took_.size() < 8) return -1;
    double quickest = took;
    for (const auto &t : took_) quickest = std::min(quickest, t.second);
    // Every one of them late: it isn't one slow picture, or a few that came at once.
    if (quickest > least_ + std::max(1.5 * every_, 12000.0) && took_.back().second >= took_.front().second * 0.8) {
      const double can = double(took_.size() - 1) * 1e6 / double(now - took_.front().first);
      if (!whole_) whole_ = 1e6 / every_; // what comes unasked
      int by = by_ + 1;
      while (by < kMost && whole_ / by > can * 1.05) by++;
      if (by > kMost || by == by_) return -1;
      // Tried more and it went wrong again: longer until the next try.
      if (tried_ && now - tried_ < kSure) wait_ = std::min<uint64_t>(wait_ * 3, 600000000);
      tried_ = 0;
      return step(by, now, took);
    }
    if (by_ > 1 && now > since_ + wait_) { // perhaps it was only hot, or busy
      tried_ = now;
      return step(by_ - 1, now, 0);
    }
    return -1;
  }
  int by() const { return by_; } // every how manieth picture

private:
  static constexpr uint64_t kSpan = 400000, kSure = 15000000;
  static constexpr int kMost = 4;
  int step(int by, uint64_t now, double behind) {
    by_ = by, since_ = now, hold_ = now + 500000 + uint64_t(behind * 5); // what waits has to come through first
    took_.clear(), began_ = 0;
    every_ = 1e6 / (whole_ / by);
    return by == 1 ? 0 : std::max(1, int(whole_ / by + 0.5));
  }
  std::deque<std::pair<uint64_t, double>> took_;
  double every_ = 16667, least_ = 1e9, whole_ = 0;
  uint64_t last_ = 0, came_ = 0, began_ = 0, hold_ = 0, since_ = 0, tried_ = 0, wait_ = 20000000;
  int by_ = 1;
};

} // namespace td
