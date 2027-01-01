// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Voice (../mic.h): ../../tdvoice, with what the speakers play lined up with what's heard.
#include "../mic.h"
#include <algorithm>
#include <cmath>
#include <tdvoice.h>

namespace td {

namespace {

constexpr int kPiece = kSoundRate / 100; // 10 ms
constexpr int64_t kRing = kSoundRate * 2, kLead = kSoundRate / 100; // the reference is 10 ms early: the echo never comes before it

int64_t sample(int64_t us) { return us * 6 / 125; }

// Where a stream goes on: right after what came before, as what its clock says wavers by a few ms and each step would be a new room to learn.
// Only what stays off, as two clocks drift, is made up for.
struct Place {
  int64_t next = -1;
  double off = 0;
  int64_t at(int64_t said, size_t frames) {
    if (next < 0 || std::abs(said - next) > kSoundRate / 12) next = said, off = 0;
    else if (off += (double(said - next) - off) * std::min(1.0, double(frames) / kSoundRate); std::abs(off) > kSoundRate / 125.0) next += std::lround(off), off = 0;
    const int64_t from = next;
    next += int64_t(frames);
    return from;
  }
};

} // namespace

struct Voice::Data {
  Out out;
  TdVoice *voice = td_voice_new();
  std::mutex lock; // of ring, spoke
  std::vector<float> ring = std::vector<float>(size_t(kRing));
  std::vector<int64_t> of = std::vector<int64_t>(size_t(kRing / kPiece), -1); // which 10 ms each piece of it holds
  int64_t spoke = -kRing * 4, until = 0; // the last sample that wasn't quiet; how far it is
  Place far, near;
  std::vector<float> rest; // heard, less than a piece
  int64_t restAt = 0;
};

Voice::Voice(Out out) : d_(new Data) { d_->out = std::move(out); }

Voice::~Voice() { td_voice_free(d_->voice); }

void Voice::played(const float *stereo, size_t frames, int64_t at) {
  std::lock_guard<std::mutex> l(d_->lock);
  int64_t n = d_->far.at(sample(at), frames);
  d_->until = n + int64_t(frames);
  for (size_t k = 0; k < frames; k++, n++) {
    const float x = (stereo[k * 2] + stereo[k * 2 + 1]) / 2;
    const size_t piece = size_t(n / kPiece % int64_t(d_->of.size()));
    if (d_->of[piece] != n / kPiece) d_->of[piece] = n / kPiece, std::fill_n(d_->ring.begin() + int64_t(piece) * kPiece, kPiece, 0.f);
    d_->ring[size_t(n % kRing)] = x;
    if (std::abs(x) > 1e-4f) d_->spoke = n;
  }
}

void Voice::heard(const float *stereo, size_t frames, int64_t at) {
  // What's played comes from another thread: it's waited for, but not long.
  constexpr size_t kWait = size_t(kSoundRate / 1000 * 60);
  const int64_t from = d_->near.at(sample(at), frames);
  d_->restAt = from - int64_t(d_->rest.size());
  for (size_t k = 0; k < frames; k++) d_->rest.push_back((stereo[k * 2] + stereo[k * 2 + 1]) / 2);
  size_t done = 0;
  float ref[kPiece], clean[kPiece], both[kPiece * 2];
  for (; d_->rest.size() - done >= size_t(kPiece); done += size_t(kPiece)) {
    const int64_t n = d_->restAt + int64_t(done);
    bool quiet;
    {
      std::lock_guard<std::mutex> l(d_->lock);
      quiet = d_->spoke < n - kSoundRate; // nothing played for a second: there's no echo
      if (!quiet && d_->until < n + kLead + kPiece && d_->rest.size() - done < kWait) break;
      for (int k = 0; !quiet && k < kPiece; k++) {
        const int64_t m = n + kLead + k;
        ref[k] = m >= 0 && d_->of[size_t(m / kPiece % int64_t(d_->of.size()))] == m / kPiece ? d_->ring[size_t(m % kRing)] : 0.f;
      }
    }
    td_voice_run(d_->voice, quiet ? nullptr : ref, d_->rest.data() + done, clean);
    for (int k = 0; k < kPiece; k++) both[k * 2] = both[k * 2 + 1] = std::clamp(clean[k], -1.f, 1.f);
    d_->out(both, size_t(kPiece), n * 125 / 6);
  }
  d_->rest.erase(d_->rest.begin(), d_->rest.begin() + std::ptrdiff_t(done));
}

} // namespace td
