// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Sound, as every system has it: stereo floats, 48 kHz, Opus on the way (what Chromium does for today's hidden windows).
// The systems' own parts: linux/sound.cpp, mac/, windows/.
#pragma once
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

struct OpusEncoder;
struct OpusDecoder;

namespace td {

inline int64_t soundClock() { return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count(); } // µs
constexpr int kSoundRate = 48000;

// Floats in, packets out. On one thread.
class SoundEncoder {
public:
  // time: of its first sample, counted on in samples. ms: 10 or 20.
  using Out = std::function<void(int64_t time, const uint8_t *opus, size_t len)>;
  SoundEncoder(int ms, Out out);
  ~SoundEncoder();
  void push(const float *stereo, size_t frames, int64_t nowUs);
  void bitrate(int bps) { bitrate_ = bps; } // from any thread

private:
  std::atomic<int> bitrate_{128000}; // as sound-renderer.js opusStereo()
  int set_ = 0;
  const size_t frame_;
  const Out out_;
  OpusEncoder *enc_;
  std::vector<float> rest_;
  int64_t time_ = 0, began_ = -1; // began_: µs, when sample 0 was
};

// Packets in as they come, floats out evenly: one for each speaker, as each has a clock of its own. Waits as long as this line
// makes needed and no longer; what's lost is filled in, what drifts is evened out without a change of pitch.
class SoundPlayout {
public:
  SoundPlayout();
  ~SoundPlayout();
  SoundPlayout(const SoundPlayout &) = delete;

  void push(int64_t time, const uint8_t *opus, size_t len, int64_t nowUs); // from any thread
  void pull(float *stereo, size_t frames, int64_t nowUs, int64_t afterUs = 0); // after: until the first of them sounds
  void hold(double least, double more = 0); // ms: wait at least this long, and the speaker's own delay on top

  struct Stats {
    double waited = 0; // ms from a packet's coming to its sound, on average, without `more` and the speaker's own delay
    double wait = 0;   // … as it wants it now
    uint64_t packets = 0, filled = 0, cut = 0, added = 0, silent = 0; // samples but the first
  };
  Stats stats();

private:
  struct Packet {
    std::string data;
    int64_t at = 0; // µs
  };
  void decode(int64_t nowUs);
  void put(const float *pcm, size_t frames);
  double error(int64_t nowUs) const; // ms it plays later than it should; below 0: sooner
  void even(int64_t nowUs);
  double wants() const { return std::max(wait_ + double(chunk_) * 1000 / kSoundRate, least_) + lead_ + more_; }

  std::mutex lock_;
  OpusDecoder *dec_;
  std::map<int64_t, Packet> packets_; // by time
  std::deque<std::pair<int64_t, double>> came_; // when (µs), and how late against its time (ms)
  double base_ = 0, wait_ = 30, least_ = 0, more_ = 0, lead_ = 0; // base_: the least of those; lead_: the speaker's own delay
  std::vector<float> ready_; // decoded; from read_ on
  size_t read_ = 0, chunk_ = 480, since_ = 0; // since_: samples since the last evening out
  int64_t next_ = 0; // the time of the next sample to decode
  int span_ = 960;   // samples in a packet
  int missed_ = 0;   // samples filled in at a stretch with nothing there
  bool playing_ = false;
  float gain_ = 0; // up from 0 after a silence
  double waitedSum_ = 0;
  uint64_t packetsPlayed_ = 0;
  Stats stats_;
};

// ---- the system ----

struct Speaker {
  std::string id, name;
  bool def = false;
};

class SoundStream { // a speaker that plays, or a capture; gone: ended
public:
  virtual ~SoundStream() = default;
  virtual bool dead() const { return false; } // the system ended it
};

class SoundSystem {
public:
  virtual ~SoundSystem() = default;
  // The speakers, without TwinDesk's own.
  virtual std::vector<Speaker> speakers() = 0;
  // id "": the default one, also when that changes. `pull` runs on a thread of the system's: it gives `frames` that sound
  // `after` µs from now.
  using Pull = std::function<void(float *stereo, size_t frames, int64_t after)>;
  virtual std::unique_ptr<SoundStream> play(const std::string &id, Pull pull) = 0; // nullptr: it can't
  // This computer's sound without TwinDesk's own. what: as start-send has it (Linux: the label of the source; Windows: the
  // program whose sound is left out). Its failing comes through `failed`, on any thread.
  using Got = std::function<void(const float *stereo, size_t frames)>;
  virtual std::unique_ptr<SoundStream> capture(const std::string &what, Got got, std::function<void(const std::string &why)> failed) = 0;
  // The microphone (Audio › Microphone), where tdsound has it itself: Linux and the Mac (linux/mic.cpp).
  virtual std::vector<Speaker> outputs() { return speakers(); } // TwinDesk's own too
  virtual std::vector<Speaker> microphones() { return {}; }
  // at: when the first of them was heard or, of a speaker, sounds (soundClock).
  using Heard = std::function<void(const float *stereo, size_t frames, int64_t at)>;
  // id "": the default one. speaker: what the default speaker plays instead, every program's.
  virtual std::unique_ptr<SoundStream> listen(const std::string &, bool /* speaker */, Heard, std::function<void(const std::string &why)>) { return nullptr; }
  // First, on the main thread, in a program that plays what others may have to leave out: a Mac can leave out only an app
  // with a window. This makes it one: a window nobody sees, no Dock icon.
  static void known();
  // changed: the speakers did; on any thread.
  static std::unique_ptr<SoundSystem> make(std::function<void()> changed);
};

} // namespace td
