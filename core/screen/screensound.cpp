// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "screensound.h"
#include <cmath>

namespace td {

ScreenSoundOut::ScreenSoundOut(const std::string &what, SoundEncoder::Out out)
    : system_(SoundSystem::make([] {})), enc_(kScreenSoundMs, std::move(out)),
      stream_(system_->capture(what, [this](const float *b, size_t n) { enc_.push(b, n, soundClock()); }, [](const std::string &) {})) {}

ScreenSoundIn::ScreenSoundIn() : thread_([this] { run(); }) {}

ScreenSoundIn::~ScreenSoundIn() {
  {
    std::lock_guard<std::mutex> l(lock_);
    stop_ = true;
  }
  woken_.notify_one();
  thread_.join();
}

void ScreenSoundIn::push(int64_t time, const uint8_t *opus, size_t len) {
  std::shared_ptr<SoundPlayout> p;
  bool first = false;
  {
    std::lock_guard<std::mutex> l(lock_);
    if (!playout_) playout_ = std::make_shared<SoundPlayout>(), playout_->hold(hold_), first = true;
    p = playout_;
  }
  if (first) woken_.notify_one();
  p->push(time, opus, len, soundClock());
}

void ScreenSoundIn::volume(bool on, double v) { volume_ = on ? float(std::clamp(v, 0.0, 1.0)) : 0.f; }

void ScreenSoundIn::end() {
  {
    std::lock_guard<std::mutex> l(lock_);
    playout_.reset();
  }
  woken_.notify_one();
}

void ScreenSoundIn::run() {
  std::unique_ptr<SoundSystem> system;
  std::unique_ptr<SoundStream> stream;
  std::shared_ptr<SoundPlayout> playing;
  std::unique_lock<std::mutex> l(lock_);
  while (!stop_) {
    if (playing != playout_ || (stream && stream->dead()) || (playing && !stream)) {
      const auto next = playout_;
      l.unlock();
      stream.reset();
      if (next) {
        if (!system) system = SoundSystem::make([] {});
        stream = system->play("", [this, next](float *b, size_t frames, int64_t after) {
          next->pull(b, frames, soundClock(), after);
          const float v = volume_;
          if (v != 1) for (size_t k = 0; k < frames * 2; k++) b[k] *= v;
          float top = peak_;
          for (size_t k = 0; k < frames * 2; k++) top = std::max(top, std::fabs(b[k]));
          peak_ = top;
        });
      } else system.reset();
      playing = next;
      l.lock();
      if (playing != playout_) continue;
    }
    // A speaker that went, or wasn't there: looked for again in a second.
    if (playing) woken_.wait_for(l, std::chrono::seconds(1), [&] { return stop_ || playing != playout_; });
    else woken_.wait(l, [&] { return stop_ || playout_; });
  }
  l.unlock();
  stream.reset();
}

} // namespace td
