// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Frame generation for the viewer (shared/framegen.js, which says how it works): which picture to draw at a refresh. The graphics
// card's part is linux/framegen.cpp and windows/view.cpp.
#pragma once
#include <algorithm>
#include <cmath>

namespace td {

class FrameTimes {
public:
  struct Show {
    enum What { Nothing, Older, Newer, Between, Onward } what = Nothing; // Nothing: as it was
    float at = 0; // Between: 0…1 from the older to the newer. Onward: the newer, moved on by so many pictures of its motion
  };
  void restart() { *this = FrameTimes(); }
  void resized() { count_ = 0; }
  void came(double ms) { // a new picture
    older_ = newer_, newer_ = ms, count_++;
    const double d = newer_ - older_;
    if (count_ >= 2 && d > 0 && d < 200) frame_ += (d - frame_) * 0.1;
  }
  bool two() const { return count_ >= 2; }
  Show refresh(double now) {
    if (last_) every_ += (std::min(50.0, now - last_) - every_) * 0.05;
    last_ = now;
    if (count_ < 1) return {};
    const bool gen = count_ >= 2 && frame_ > every_ * 1.4; // pictures slower than the screen
    const double t = gen ? std::max(0.0, std::min(1.0, (now - every_ - older_) / std::max(1.0, newer_ - older_))) : 1;
    // Pictures as fast as the screen, but this one is late: the newest one moves on.
    const double late = !gen && count_ >= 2 ? (now - newer_) / frame_ : 0, k = late > 1.5 ? std::min(1.0, late - 1) : 0;
    const double key = count_ * 1000 + std::round(t * 100) + k * 0.5;
    if (key == drawn_) return {};
    drawn_ = key;
    if (k > 0) return {Show::Onward, float(k)};
    if (gen && t > 0.02 && t < 0.98) return {Show::Between, float(t)};
    return {t <= 0.02 && gen ? Show::Older : Show::Newer, 0};
  }

private:
  double frame_ = 16.7, every_ = 16.7, older_ = 0, newer_ = 0, last_ = 0, drawn_ = -1, count_ = 0;
};

} // namespace td
