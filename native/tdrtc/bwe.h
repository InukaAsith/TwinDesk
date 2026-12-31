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
  // Ours: a full queue has to drain too, or every new start loses pieces in it: slower while it does.
  int target() const { return int(std::max(std::min(target_, loss_) * (drains_ ? 0.6 : 1), double(least_))); }
  int received() const { return int(received_); }
  double averageLoss() const { return averageLoss_; }
  void limits(int least, int most) { least_ = least, most_ = most, target_ = std::clamp<double>(target_, least, most), loss_ = std::clamp<double>(loss_, least, most); }

  void feedback(const std::vector<Ack> &l, int64_t now, int rttMs) {
    if (l.empty()) return;
    rtt_ = rttMs;
    lossOf(l, now);
    for (const Ack &a : l) sentRate(a);
    for (const Ack &a : l) if (a.arrived >= 0) rate(a);
    standing(l, now);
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

  // Ours: what of the last 150 ms arrived, for a line that has just become slower: half a second still has the old speed in it.
  double lately() const {
    int64_t n = 0, from = got_.empty() ? 0 : got_.back().arrived;
    for (auto x = got_.rbegin(); x != got_.rend() && got_.back().arrived - x->arrived <= 150000; ++x) n += x->size, from = x->arrived;
    return got_.empty() || got_.back().arrived - from < 50000 ? received_ : std::min(received_, 8e6 * double(n) / double(got_.back().arrived - from));
  }
  void sentRate(const Ack &a) { // what left us over the last half second, come or not
    if (!left_.empty() && a.sent <= left_.back().first) return;
    left_.emplace_back(a.sent, a.size), leftSum_ += a.size;
    while (left_.back().first - left_.front().first > 500000) leftSum_ -= left_.front().second, left_.pop_front();
    sending_ = 8e6 * double(leftSum_) / double(std::max<int64_t>(left_.back().first - left_.front().first, 100000));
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

  // Ours: a queue that is full doesn't grow, so nothing above sees it; it shows as much later than the soonest of the last 10-20 s.
  void standing(const std::vector<Ack> &l, int64_t now) {
    int64_t least = INT64_MAX;
    for (const Ack &a : l) if (a.arrived >= 0) least = std::min(least, a.arrived - a.sent);
    if (least == INT64_MAX) return;
    if (now - soonAt_ > 10000000) soonWas_ = soonAt_ ? soon_ : INT64_MAX, soon_ = INT64_MAX, soonAt_ = now;
    soon_ = std::min(soon_, least);
    late_ = least - std::min(soon_, soonWas_);
    if (late_ < 30000 || now - downBy_ > 1000000) drains_ = false; // not for longer: the way itself may have become longer
    if (late_ < 80000) slowSince_ = 0;
    else if (!slowSince_) slowSince_ = now;
    else if (now - slowSince_ > 100000 && now - downBy_ > 400000) control(Over, now);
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
    if (use == Over && late_ < 8000) use = Normal; // ours: later and later, but nothing waits anywhere: a hiccup
    control(use, now);
  }

  // rate_controller.go, state.go
  void control(Use use, int64_t now) {
    state_ = use == Over ? Decrease : use == Under ? Hold : state_ == Decrease ? Hold : Increase;
    const double since = changedAt_ ? double(now - changedAt_) / 1000 : 0;
    if (state_ == Hold) return;
    if (state_ == Decrease && now - downBy_ < int64_t(100 + rtt_) * 1000) return; // the last step hasn't shown yet
    changedAt_ = now;
    if (state_ == Decrease) {
      const double got = lately();
      const bool still = sending_ < target_ / 2 && got > sending_ * 0.8; // we weren't using the line: it isn't what we sent that filled it
      downBy_ = now, drains_ = late_ > 80000 && !still;
      target_ = std::clamp(0.85 * (still ? target_ : std::min(got, target_)), double(least_), double(most_));
      if (!still) {
        if (average_ == 0 || std::fabs(got - average_) > average_ / 2) average_ = got, variance_ = 0; // another line now
        else {
          const double x = got - average_;
          average_ += 0.95 * x, variance_ = 0.05 * (variance_ + 0.95 * x * x);
        }
      }
      eager_ = false;
      return;
    }
    double next;
    const double close = 3 * std::sqrt(variance_);
    const bool calm = now - downBy_ > 4000000; // no trouble for a while: the line may have become faster
    if (!calm && average_ > 0 && received_ > average_ - close && received_ < average_ + close) { // close to where it was too much: carefully
      const double frame = target_ / 30, packet = frame / std::ceil(frame / (1200 * 8));
      next = target_ + std::max(1000.0, 0.5 * std::min(since / (100 + rtt_), 1.0) * packet);
    } else next = target_ * std::pow(eager_ ? 2.0 : calm ? 1.3 : 1.08, std::min(since / 1000, 1.0)); // until the first trouble: quickly
    // Never far past what has been seen to work, but what was allowed stays.
    target_ = std::clamp(std::max(target_, std::min(next, 1.5 * received_)), double(least_), double(most_));
  }

  // loss_based_bwe.go
  void lossOf(const std::vector<Ack> &l, int64_t now) {
    // Ours: only what left after the last step down says anything about the speed now.
    for (const Ack &a : l) if (a.sent > std::max(downAt_, downBy_)) all_++, gone_ += a.arrived < 0;
    if (all_ < 40 && (all_ < 10 || now - lossAt_ < 500000)) return; // a few say nothing
    const double lost = double(gone_) / all_;
    all_ = gone_ = 0;
    averageLoss_ = lost + std::exp(-double(now - lossAt_) / 1000 / 200) * (averageLoss_ - lost);
    lossAt_ = now;
    if (std::max(averageLoss_, lost) < 0.02 && now - upAt_ > 200000) upAt_ = now, loss_ = std::min(loss_ * 1.05, double(most_));
    else if (std::min(averageLoss_, lost) > 0.1 && now - downAt_ > 200000) downAt_ = now, eager_ = false, loss_ = std::max({std::min(loss_, target_) * (1 - 0.5 * std::min(averageLoss_, lost)), std::min(0.85 * lately(), loss_), double(least_)}), target_ = std::min(target_, loss_);
  }

  int least_, most_;
  double target_, loss_, received_ = 0, averageLoss_ = 0;
  int rtt_ = 0;
  std::deque<Ack> got_;
  std::deque<std::pair<int64_t, int>> left_;
  double sending_ = 0;
  int64_t sum_ = 0, leftSum_ = 0, downBy_ = 0, soon_ = INT64_MAX, soonWas_ = INT64_MAX, soonAt_ = 0, slowSince_ = 0, late_ = 0, lossAt_ = 0, upAt_ = 0, downAt_ = 0, thresholdAt_ = 0, usedAt_ = 0, changedAt_ = 0;
  Ack group_, last_;
  double estimate_ = 0, noise_ = 0, error_ = 0.1, threshold_ = 12.5, over_ = 0, lastT_ = 0, average_ = 0, variance_ = 0;
  int all_ = 0, gone_ = 0, deltas_ = 0, overs_ = 0;
  State state_ = Increase;
  bool eager_ = true, drains_ = false;
};

} // namespace td::rtc
