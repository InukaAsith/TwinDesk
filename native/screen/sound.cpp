// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "sound.h"
#include <algorithm>
#include <cmath>
#include <opus.h>

namespace td {

namespace {
constexpr int kMostPackets = 500, kBitrate = 192000; // three of them in a packet still fit (tdstream's lane.rs)
constexpr size_t kFade = 240, kLeastLag = 120, kMostLag = 600; // samples: 5 ms, and 2.5 to 12.5 ms cut or added at once
constexpr double kMostWait = 500; // ms
constexpr int64_t kWindow = 8000000; // µs: how long a late one counts
double ms(double samples) { return samples * 1000 / kSoundRate; }
} // namespace

// ---- out ----

SoundEncoder::SoundEncoder(int ms, Out out) : frame_(size_t(kSoundRate / 1000 * ms)), out_(std::move(out)), enc_(opus_encoder_create(kSoundRate, 2, OPUS_APPLICATION_RESTRICTED_LOWDELAY, nullptr)) {
  if (!enc_) return;
  opus_encoder_ctl(enc_, OPUS_SET_BITRATE(kBitrate));
  opus_encoder_ctl(enc_, OPUS_SET_COMPLEXITY(9));
}
SoundEncoder::~SoundEncoder() {
  if (enc_) opus_encoder_destroy(enc_);
}

void SoundEncoder::push(const float *in, size_t frames, int64_t now) {
  if (!enc_) return;
  // Its time goes on with its samples; after a hole in them it's put right.
  const int64_t end = time_ + int64_t(rest_.size() / 2 + frames), real = began_ < 0 ? end : (now - began_) * kSoundRate / 1000000;
  if (began_ < 0) began_ = now - int64_t(ms(double(end)) * 1000);
  else if (real - end > kSoundRate / 5) rest_.clear(), time_ += (real - end) / 120 * 120;
  rest_.insert(rest_.end(), in, in + frames * 2);
  size_t at = 0;
  for (; rest_.size() - at >= frame_ * 2; at += frame_ * 2) {
    uint8_t b[1500];
    const int n = opus_encode_float(enc_, rest_.data() + at, int(frame_), b, sizeof b);
    if (n > 0) out_(time_, b, size_t(n));
    time_ += int64_t(frame_);
  }
  rest_.erase(rest_.begin(), rest_.begin() + ptrdiff_t(at));
}

// ---- in ----

SoundPlayout::SoundPlayout() : dec_(opus_decoder_create(kSoundRate, 2, nullptr)) {}
SoundPlayout::~SoundPlayout() {
  if (dec_) opus_decoder_destroy(dec_);
}

void SoundPlayout::hold(double least, double more) {
  std::lock_guard<std::mutex> l(lock_);
  least_ = std::clamp(least, 0.0, 4000.0), more_ = std::clamp(more, 0.0, 1000.0);
}

void SoundPlayout::push(int64_t time, const uint8_t *data, size_t len, int64_t now) {
  if (!len || len > 4000 || !dec_) return;
  const int n = opus_packet_get_nb_samples(data, opus_int32(len), kSoundRate);
  if (n <= 0 || n > 5760) return;
  std::lock_guard<std::mutex> l(lock_);
  if (playing_ && std::abs(time - next_) > kSoundRate * 10) packets_.clear(), came_.clear(), playing_ = false; // it began anew
  span_ = n;
  came_.emplace_back(now, double(now) / 1000 - ms(double(time)));
  while (came_.front().first < now - kWindow) came_.pop_front();
  // As late as all but a few of them were.
  std::vector<double> late;
  for (const auto &x : came_) late.push_back(x.second);
  base_ = *std::min_element(late.begin(), late.end());
  const size_t k = late.size() * 98 / 100;
  std::nth_element(late.begin(), late.begin() + ptrdiff_t(k), late.end());
  wait_ = std::min(late[k] - base_ + (late.size() < 50 ? 15 : 3), kMostWait);
  stats_.packets++;
  if (playing_ && time < next_) return; // its place has been filled
  packets_[time] = {std::string(reinterpret_cast<const char *>(data), len), now};
  while (packets_.size() > kMostPackets) packets_.erase(packets_.begin());
}

void SoundPlayout::put(const float *pcm, size_t frames) { ready_.insert(ready_.end(), pcm, pcm + frames * 2); }

// One packet more, or what stands in for it.
void SoundPlayout::decode(int64_t now) {
  float pcm[5760 * 2];
  while (!packets_.empty() && packets_.begin()->first < next_) packets_.erase(packets_.begin());
  const auto first = packets_.begin();
  if (first != packets_.end() && first->first - next_ > kSoundRate) next_ = first->first; // it was quiet for long
  // What was filled in while it might have been late, was lost: its time is used up.
  if (first != packets_.end() && missed_) next_ += std::min<int64_t>(first->first - next_, missed_), missed_ = 0;
  if (first != packets_.end() && first->first == next_) {
    const Packet &p = first->second;
    const int n = opus_decode_float(dec_, reinterpret_cast<const uint8_t *>(p.data.data()), opus_int32(p.data.size()), pcm, 5760, 0);
    if (n > 0) {
      waitedSum_ += double(now - p.at) / 1000 + ms(double(ready_.size() / 2 - read_)) - more_ - lead_;
      stats_.waited = waitedSum_ / double(++packetsPlayed_);
      put(pcm, size_t(n)), next_ += n, missed_ = 0;
    } else next_ += span_;
    packets_.erase(first);
    return;
  }
  // Lost if there's one after it; else it's only late: its time isn't used up, and it's played when it comes.
  const bool gap = first != packets_.end();
  int n = gap ? int(std::min<int64_t>(first->first - next_, span_)) : 480;
  n = std::max(120, n / 120 * 120);
  if (opus_decode_float(dec_, nullptr, 0, pcm, n, 0) != n) std::fill(pcm, pcm + n * 2, 0.f);
  put(pcm, size_t(n));
  stats_.filled += uint64_t(n);
  if (gap) next_ += std::min<int64_t>(n, first->first - next_); // never past the one that's there
  else missed_ += n;
}

double SoundPlayout::error(int64_t now) const {
  return double(now) / 1000 - (base_ + ms(double(next_ - int64_t(ready_.size() / 2 - read_)))) - wants();
}

// Too late or too soon: a few ms, a whole number of its waves, are left out or played twice, one fading into the other.
void SoundPlayout::even(int64_t now) {
  const double e = error(now);
  if ((e < 5 && e > -4) || since_ < size_t(kSoundRate) / (std::fabs(e) > 60 ? 50 : 12)) return;
  if (e > 400) { // far off (the computer slept): begun anew, with the one whose time it is
    ready_.clear(), read_ = 0, playing_ = false;
    return;
  }
  const size_t most = std::clamp(size_t(std::fabs(e) * kSoundRate / 1000) + (e < 0 ? 96 : 0), kLeastLag * 2, kMostLag), need = most + kFade;
  while (ready_.size() / 2 - read_ < need) {
    if (packets_.empty() || packets_.begin()->first != next_) return; // not enough to do it with
    decode(now);
  }
  const float *x = ready_.data() + read_ * 2;
  const auto mono = [&](size_t k) { return x[k * 2] + x[k * 2 + 1]; };
  double best = -1, own = 0;
  size_t lag = most;
  for (size_t k = 0; k < kFade; k += 2) own += double(mono(k)) * mono(k);
  for (size_t l = kLeastLag; l <= most; l += 2) {
    double with = 0, theirs = 0;
    for (size_t k = 0; k < kFade; k += 4) with += double(mono(k)) * mono(k + l), theirs += double(mono(k + l)) * mono(k + l);
    const double c = with / std::sqrt(own / 2 * theirs + 1e-9);
    if (c > best) best = c, lag = l;
  }
  const bool quiet = own / (kFade / 2) < 1e-6;
  if (best < 0.85 && !quiet && std::fabs(e) < 40) return; // it would be heard: a better place comes
  std::vector<float> y;
  const auto fade = [&](const float *from, const float *to) {
    for (size_t k = 0; k < kFade; k++) for (size_t c = 0; c < 2; c++) {
      const float w = float(k) / float(kFade);
      y.push_back(from[k * 2 + c] * (1 - w) + to[k * 2 + c] * w);
    }
  };
  if (e > 0) fade(x, x + lag * 2), read_ += lag + kFade, stats_.cut += lag;
  else y.assign(x, x + lag * 2), fade(x + lag * 2, x), read_ += kFade, stats_.added += lag;
  y.insert(y.end(), ready_.begin() + ptrdiff_t(read_ * 2), ready_.end());
  ready_ = std::move(y), read_ = 0, since_ = 0;
}

void SoundPlayout::pull(float *out, size_t frames, int64_t now, int64_t after) {
  std::lock_guard<std::mutex> l(lock_);
  const double lead = double(after) / 1000;
  lead_ = lead > lead_ ? lead : lead_ + (lead - lead_) * 0.002; // its longest of late
  now += after;
  std::fill(out, out + frames * 2, 0.f);
  chunk_ = std::min<size_t>(std::max(frames, chunk_ - chunk_ / 64), 4800);
  for (size_t done = 0; done < frames;) {
    const int64_t at = now + int64_t(ms(double(done)) * 1000);
    if (!playing_) {
      const auto first = packets_.begin();
      if (!dec_ || first == packets_.end() || double(at) / 1000 < base_ + ms(double(first->first)) + wants()) {
        stats_.silent += 48; // its time hasn't come
        done += 48;
        continue;
      }
      // Some are waiting already (the speaker took its time): the newest whose time has come.
      for (auto x = std::next(packets_.begin()); x != packets_.end() && double(at) / 1000 >= base_ + ms(double(x->first)) + wants(); ++x) {
        stats_.cut += uint64_t(x->first - packets_.begin()->first);
        packets_.erase(packets_.begin());
      }
      playing_ = true, next_ = packets_.begin()->first, missed_ = 0, gain_ = 0, since_ = 0;
    }
    if (ready_.size() / 2 == read_) {
      ready_.clear(), read_ = 0;
      if (missed_ >= kSoundRate / 10) { // nothing for a tenth of a second: quiet until there is
        playing_ = false;
        opus_decoder_ctl(dec_, OPUS_RESET_STATE);
        continue;
      }
      decode(at);
    }
    even(at);
    const size_t n = std::min({frames - done, ready_.size() / 2 - read_, size_t(240)});
    for (size_t k = 0; k < n; k++) {
      if (gain_ < 1) gain_ = std::min(1.f, gain_ + 1.f / 240);
      out[(done + k) * 2] = ready_[(read_ + k) * 2] * gain_, out[(done + k) * 2 + 1] = ready_[(read_ + k) * 2 + 1] * gain_;
    }
    done += n, read_ += n, since_ += n;
  }
}

SoundPlayout::Stats SoundPlayout::stats() {
  std::lock_guard<std::mutex> l(lock_);
  stats_.wait = wants();
  return stats_;
}

} // namespace td
