// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A screen that stops moving gives no more pictures, and the last one may be a poor one: it had to be small, as the line was
// slow just then or a lot moved. So the same screen goes on being sent for a moment. Each time the encoder only adds what's
// missing, and when it has nothing left to add, that's the end.
#pragma once
#include <cstddef>
#include <cstdint>

namespace td {

class Settle {
public:
  // The screen changed, at now (µs).
  void moved(uint64_t now) { left_ = kMost, small_ = 0, from_ = now + kQuiet; }
  // It didn't: send it once more, now? Only a screen that really stopped: what moves at 24 pictures a second has pauses too,
  // and its next one must find the line and the encoder free.
  bool due(uint64_t now) const { return left_ > 0 && now >= from_; }
  bool over() const { return !left_; } // nothing more until it changes
  // How long to wait for a change before asking that again (ms).
  int wait(uint64_t now) const { return !left_ ? 50 : now >= from_ ? 0 : int((from_ - now) / 1000) + 1; }
  // A picture went out: what it took of the bytes it was allowed.
  void sent(uint64_t now, int fps, size_t size, size_t allowed) {
    if (left_ > 0) left_--;
    if (const uint64_t next = now + 1000000 / uint64_t(fps > 0 ? fps : 60); next > from_) from_ = next;
    // A few in a row, as an encoder that had too little first has to notice that there's room again.
    small_ = size < allowed / 24 + 400 ? small_ + 1 : 0;
    if (small_ >= kSmall) left_ = 0;
  }

private:
  static constexpr int kMost = 90, kSmall = 10;
  static constexpr uint64_t kQuiet = 60000;
  int left_ = 0, small_ = 0;
  uint64_t from_ = 0;
};

} // namespace td
