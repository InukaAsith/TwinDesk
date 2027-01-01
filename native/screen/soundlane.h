// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Sound over TdStream's sound lane alone (docs/protocol.md "The sound lane"): encrypted UDP, 5 ms of sound in a packet, and each
// packet carries the two before it, so that a lost one costs no wait. The one that sends opens it and says its port and key; the one
// that plays joins. Both keep to the best way between them (tds_here). WebRTC is for those that don't know it, and where it can't get through.
#pragma once
#include "here.h"
#include "sound.h"
#include "tdstream.h"
#include <array>
#include <atomic>

namespace td {

constexpr int kLaneMs = 5; // in one packet
constexpr uint64_t kLaneGone = 3000; // ms without a word from the other side
constexpr int kLaneWait = 1200; // ms to get through, then it's WebRTC

class SoundLane {
public:
  using Key = std::array<uint8_t, 32>;
  using Got = std::function<void(int64_t time, const uint8_t *opus, size_t len)>; // time: in samples; on the lane's own thread
  // got missing: this one sends.
  explicit SoundLane(const Key &key, Got got = nullptr, int ms = kLaneMs) : got_(std::move(got)), span_(ms * kSoundRate / 1000) {
    tds_callbacks cb{};
    cb.ctx = this;
    if (got_) cb.sound = [](void *c, uint32_t n, const uint8_t *d, size_t len) {
      auto *const l = static_cast<SoundLane *>(c);
      l->packets++;
      l->got_(int64_t(n) * l->span_, d, len);
    };
    else cb.state = [](void *c, const uint8_t *d, size_t len) { if (len == 2) static_cast<SoundLane *>(c)->lost_ = d[0] | d[1] << 8; };
    line_ = tds_open(!got_, key.data(), 0, 0, 0, 0, 0, cb);
    if (line_) tds_here(line_, here().c_str());
  }
  ~SoundLane() { if (line_) tds_close(line_); } // no callback after it
  SoundLane(const SoundLane &) = delete;

  bool ok() const { return line_ != nullptr; }
  uint16_t port() const { return line_ ? tds_port(line_) : 0; }
  bool to(const std::string &ip, uint16_t port) { return line_ && port && tds_peer(line_, ip.c_str(), port); }
  void send(const uint8_t *opus, size_t len) { if (line_) tds_sound(line_, opus, len); }
  // ms since the other side was heard; UINT64_MAX: never
  uint64_t heard() const { return line_ ? tds_get_stats(line_).heard_ms : UINT64_MAX; }
  double rtt() const { return line_ ? tds_get_stats(line_).rtt_ms : 0; }
  // The one that plays, every second or two: how many of 1000 packets were lost.
  void tell() {
    if (!line_) return;
    const int l = int(tds_get_stats(line_).loss * 1000);
    const uint8_t b[2] = {uint8_t(l), uint8_t(l >> 8)};
    tds_state(line_, b, 2);
  }
  // The one that sends: bits a second for this line. Each goes out three times; a far or lossy one gets less.
  int bits() const { return lost_ > 50 || rtt() > 60 ? 96000 : lost_ > 20 || rtt() > 25 ? 160000 : 256000; }
  std::atomic<uint64_t> packets{0};

private:
  const Got got_;
  const int span_;
  std::atomic<int> lost_{0};
  tds *line_ = nullptr;
};

inline std::string laneHex(const SoundLane::Key &k) {
  std::string s;
  for (const uint8_t b : k) s += "0123456789abcdef"[b >> 4], s += "0123456789abcdef"[b & 15];
  return s;
}
inline bool laneKey(const std::string &hex, SoundLane::Key &k) {
  if (hex.size() != k.size() * 2 || hex.find_first_not_of("0123456789abcdef") != std::string::npos) return false;
  for (size_t i = 0; i < k.size(); i++) k[i] = uint8_t(std::stoi(hex.substr(i * 2, 2), nullptr, 16));
  return true;
}

} // namespace td
