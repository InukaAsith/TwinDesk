// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How fast the line to the other side is (Google Congestion Control, draft-ietf-rmcat-gcc-02): packets arriving later
// and later mean a queue is growing somewhere. After Pion Interceptor's gcc package,
// Copyright (c) 2026 The Pion community, MIT: see THIRD_PARTY.md. Ours: one thread, the packets' own times, and a screen that stands
// still isn't taken for a slow line.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <deque>
#include <vector>

namespace td::rtc {

struct Ack { // a packet we sent, and when it came there (µs of its clock; -1: it didn't)
  int64_t sent = 0, arrived = -1;
  int size = 0;
};

class Bwe {
public:
  Bwe(int start, int least, int most) : least_(least), most_(most), target_(start), loss_(most) {}
  int target() const { return int(std::min(target_, loss_)); }
  int received() const { return int(received_); }
  double averageLoss() const { return averageLoss_; }
  void limits(int least, int most) { least_ = least, most_ = most, target_ = std::clamp<double>(target_, least, most), loss_ = std::clamp<double>(loss_, least, most); }

  void feedback(const std::vector<Ack> &l, int64_t now, int rttMs) {
    if (l.empty()) return;
    rtt_ = rttMs;
    lossOf(l, now);
    for (const Ack &a : l) if (a.arrived >= 0) rate(a);
    for (const Ack &a : l) if (a.arrived >= 0) arrival(a, now);
  }

private:
  enum Use { Normal, Over, Under };
  enum State { Increase, Hold, Decrease };

  // rate_calculator.go: bits a second that arrived over the last half second.
  void rate(const Ack &a) {
    if (!got_.empty() && got_.back().arrived - a.arrived > 1000000) got_.clear(), sum_ = 0;
    auto x = got_.end();
    while (x != got_.begin() && std::prev(x)->arrived > a.arrived) --x;
    got_.insert(x, a);
    sum_ += a.size;
    while (got_.size() > 5000 || got_.back().arrived - got_.front().arrived > 500000) sum_ -= got_.front().size, got_.pop_front();
    const int64_t dt = got_.back().arrived - got_.front().arrived;
    if (dt > 0) received_ = 8e6 * double(sum_) / double(std::max<int64_t>(dt, 100000)); // a burst after silence isn't a rate
  }

  // arrival_group_accumulator.go: packets sent within 5 ms belong together.
  void arrival(const Ack &a, int64_t now) {
    if (!group_.sent) return void(group_ = a);
    if (a.arrived < group_.arrived || a.sent <= group_.sent) return;
    const int64_t apart = a.sent - group_.sent, came = a.arrived - group_.arrived;
    if (apart <= 5000 || (came <= 5000 && came - apart < 0)) return void(group_.arrived = a.arrived);
    if (last_.sent) delay(double((group_.arrived - last_.arrived) - (group_.sent - last_.sent)) / 1000, now);
    last_ = group_, group_ = a;
  }

  void delay(double ms, int64_t now) {
    // kalman.go
    const double z = ms - estimate_, alpha = std::pow(1 - 0.001, 30.0 / 5000), root3 = 3 * std::sqrt(noise_);
    noise_ = std::max(alpha * noise_ + (1 - alpha) * (z > root3 ? root3 * root3 : z * z), 1.0);
    const double unsure = error_ + 1e-3, gain = unsure / (unsure + noise_);
    estimate_ += gain * z, error_ = (1 - gain) * unsure;

    // adaptive_threshold.go
    Use use = Normal;
    double t = estimate_;
    if (++deltas_ >= 2) {
      t *= std::min(deltas_, 60);
      use = t > threshold_ ? Over : t < -threshold_ ? Under : Normal;
      const double off = std::fabs(t);
      if (off <= threshold_ + 15 && thresholdAt_) threshold_ = std::clamp(threshold_ + (off < threshold_ ? 0.00018 : 0.01) * (off - threshold_) * double(std::min<int64_t>((now - thresholdAt_) / 1000, 100)), 6.0, 600.0);
      thresholdAt_ = now;
    }

    // overuse_detector.go
    const double since = usedAt_ ? double(now - usedAt_) / 1000 : 0;
    usedAt_ = now;
    if (use == Over) {
      over_ = over_ == 0 ? since / 2 : over_ + since;
      if (!(over_ > 10 && ++overs_ > 1 && t > lastT_)) use = Normal;
    } else over_ = 0, overs_ = 0;
    lastT_ = t;
    control(use, now);
  }

  // rate_controller.go, state.go
  void control(Use use, int64_t now) {
    state_ = use == Over ? Decrease : use == Under ? Hold : state_ == Decrease ? Hold : Increase;
    const double since = changedAt_ ? double(now - changedAt_) / 1000 : 0;
    if (state_ == Hold) return;
    changedAt_ = now;
    if (state_ == Decrease) {
      const bool still = received_ < target_ / 2; // we weren't using the line: it isn't what we sent that filled it
      target_ = std::clamp(0.85 * (still ? target_ : received_), double(least_), double(most_));
      if (!still) {
        if (average_ == 0) average_ = received_;
        else {
          const double x = received_ - average_;
          average_ += 0.95 * x, variance_ = 0.05 * (variance_ + 0.95 * x * x);
        }
      }
      eager_ = false;
      return;
    }
    double next;
    const double near = 3 * std::sqrt(variance_);
    if (average_ > 0 && received_ > average_ - near && received_ < average_ + near) { // close to where it was too much: carefully
      const double frame = target_ / 30, packet = frame / std::ceil(frame / (1200 * 8));
      next = target_ + std::max(1000.0, 0.5 * std::min(since / (100 + rtt_), 1.0) * packet);
    } else next = target_ * std::pow(eager_ ? 2.0 : 1.08, std::min(since / 1000, 1.0)); // until the first trouble: quickly
    // Never far past what has been seen to work, but what was allowed stays.
    target_ = std::clamp(std::max(target_, std::min(next, 1.5 * received_)), double(least_), double(most_));
  }

  // loss_based_bwe.go
  void lossOf(const std::vector<Ack> &l, int64_t now) {
    const double lost = double(std::count_if(l.begin(), l.end(), [](const Ack &a) { return a.arrived < 0; })) / double(l.size());
    averageLoss_ = lost + std::exp(-double(now - lossAt_) / 1000 / 200) * (averageLoss_ - lost);
    lossAt_ = now;
    if (std::max(averageLoss_, lost) < 0.02 && now - upAt_ > 200000) upAt_ = now, loss_ = std::min(loss_ * 1.05, double(most_));
    else if (std::min(averageLoss_, lost) > 0.1 && now - downAt_ > 200000) downAt_ = now, loss_ = std::max(std::min(loss_, target_) * (1 - 0.5 * std::min(averageLoss_, lost)), double(least_));
  }

  int least_, most_;
  double target_, loss_, received_ = 0, averageLoss_ = 0;
  int rtt_ = 0;
  std::deque<Ack> got_;
  int64_t sum_ = 0, lossAt_ = 0, upAt_ = 0, downAt_ = 0, thresholdAt_ = 0, usedAt_ = 0, changedAt_ = 0;
  Ack group_, last_;
  double estimate_ = 0, noise_ = 0, error_ = 0.1, threshold_ = 12.5, over_ = 0, lastT_ = 0, average_ = 0, variance_ = 0;
  int deltas_ = 0, overs_ = 0;
  State state_ = Increase;
  bool eager_ = true;
};

} // namespace td::rtc
