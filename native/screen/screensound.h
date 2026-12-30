// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The sound that goes with a shared screen, in tdscreen: through TdStream's own lane, or as a track of the WebRTC connection.
#pragma once
#include "sound.h"
#include <atomic>
#include <condition_variable>
#include <thread>

namespace td {

constexpr int kScreenSoundMs = 10; // in one packet

// The sharer's. what: SoundSystem::capture's. out: from the capture's thread, with the packet's number of samples since the start.
class ScreenSoundOut {
public:
  ScreenSoundOut(const std::string &what, SoundEncoder::Out out);
  bool on() const { return stream_ != nullptr; } // it may still fail: then it's silent, the picture goes on

private:
  std::unique_ptr<SoundSystem> system_;
  SoundEncoder enc_;
  std::unique_ptr<SoundStream> stream_; // last: its thread uses the encoder
};

// The viewer's, on the default speaker. The speaker is opened with the first packet, on a thread of its own: nothing waits for it.
class ScreenSoundIn {
public:
  ScreenSoundIn();
  ~ScreenSoundIn();
  void push(int64_t time, const uint8_t *opus, size_t len); // from any thread; time: in samples
  void volume(bool on, double volume); // its window's: Receive screen › sound
  float peak() { return peak_.exchange(0); } // the loudest that was played since the last time
  void end(); // this session's is over

private:
  void run();
  std::mutex lock_;
  std::condition_variable woken_;
  std::shared_ptr<SoundPlayout> playout_; // of this session; none yet: nothing came
  bool stop_ = false;
  std::atomic<float> volume_{1}, peak_{0};
  std::thread thread_;
};

} // namespace td
