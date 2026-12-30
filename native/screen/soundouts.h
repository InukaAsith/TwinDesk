// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Another computer's sound on several of this computer's speakers at once, each at its own volume and with its own delay:
// shared/sound-outs.js. Also the speakers this computer has, the delay heard, and Keep speakers in sync: the sound held so
// that network + wait = the sender's delay, the same on every computer. All but feed() from one thread.
#pragma once
#include "../engine/json.h"
#include "sound.h"
#include <atomic>

namespace td {

class SoundOuts {
public:
  explicit SoundOuts(SoundSystem &system) : system_(system) {}

  void relist(); // the speakers now; a stream that ended is made again
  void play(); // something will be fed
  void stop();
  void feed(int64_t time, const uint8_t *opus, size_t len); // from any thread
  void route(const Json &m); // {outs, sync, volume, buffer}
  void volume(const Json &v);
  bool measure(double rttMs); // every 2 s while it plays; true: the delay heard has changed
  Json info() const; // {outs, lat}

private:
  struct Out {
    SoundPlayout playout;
    std::atomic<float> gain{0};
    float now = -1; // on the speaker's thread
    double more = 0;
    std::unique_ptr<SoundStream> stream; // last: its thread uses the above
  };
  struct Target {
    std::string id;
    double vol, delay;
  };
  std::vector<Target> targets() const;
  void apply();
  void hold();

  SoundSystem &system_;
  std::mutex lock_; // of outs_
  std::map<std::string, std::shared_ptr<Out>> outs_;
  std::vector<Speaker> list_;
  Json route_;
  double master_ = 1, sync_ = 0, buffer_ = 0, oneWay_ = 0;
  int lat_ = 0;
  bool playing_ = false;
};

int64_t soundClock(); // µs

} // namespace td
