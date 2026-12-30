// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's or tablet's speaker, through AAudio: what a computer's screen brings with it (../screensound.h). Nothing is captured here.
#include "../sound.h"
#include <aaudio/AAudio.h>
#include <atomic>
#include <ctime>

namespace td {

namespace {

class Out final : public SoundStream {
public:
  explicit Out(SoundSystem::Pull pull) : pull_(std::move(pull)) {}
  ~Out() override {
    if (s_) AAudioStream_requestStop(s_), AAudioStream_close(s_); // no callback after it
  }
  bool begin() {
    AAudioStreamBuilder *b = nullptr;
    if (AAudio_createStreamBuilder(&b) != AAUDIO_OK) return false;
    AAudioStreamBuilder_setPerformanceMode(b, AAUDIO_PERFORMANCE_MODE_LOW_LATENCY);
    AAudioStreamBuilder_setSampleRate(b, kSoundRate);
    AAudioStreamBuilder_setChannelCount(b, 2);
    AAudioStreamBuilder_setFormat(b, AAUDIO_FORMAT_PCM_FLOAT);
    AAudioStreamBuilder_setUsage(b, AAUDIO_USAGE_MEDIA);
    AAudioStreamBuilder_setDataCallback(b, [](AAudioStream *s, void *me, void *to, int32_t frames) -> aaudio_data_callback_result_t {
      static_cast<Out *>(me)->pull_(static_cast<float *>(to), size_t(frames), after(s));
      return AAUDIO_CALLBACK_RESULT_CONTINUE;
    }, this);
    AAudioStreamBuilder_setErrorCallback(b, [](AAudioStream *, void *me, aaudio_result_t) { static_cast<Out *>(me)->dead_ = true; }, this); // headphones in or out: opened anew
    const bool ok = AAudioStreamBuilder_openStream(b, &s_) == AAUDIO_OK;
    AAudioStreamBuilder_delete(b);
    if (!ok) return s_ = nullptr, false;
    AAudioStream_setBufferSizeInFrames(s_, AAudioStream_getFramesPerBurst(s_) * 2);
    return AAudioStream_requestStart(s_) == AAUDIO_OK;
  }
  bool dead() const override { return dead_; }

private:
  // When what's written now is heard, µs from now.
  static int64_t after(AAudioStream *s) {
    int64_t at = 0, ns = 0;
    const int64_t next = AAudioStream_getFramesWritten(s);
    if (AAudioStream_getTimestamp(s, CLOCK_MONOTONIC, &at, &ns) != AAUDIO_OK) return int64_t(AAudioStream_getBufferSizeInFrames(s)) * 1000000 / kSoundRate; // it has only begun
    timespec t{};
    clock_gettime(CLOCK_MONOTONIC, &t);
    return std::clamp<int64_t>((ns - (int64_t(t.tv_sec) * 1000000000 + t.tv_nsec)) / 1000 + (next - at) * 1000000 / kSoundRate, 0, 2000000);
  }

  const SoundSystem::Pull pull_;
  AAudioStream *s_ = nullptr;
  std::atomic<bool> dead_{false};
};

class Android final : public SoundSystem {
public:
  std::vector<Speaker> speakers() override { return {{"default", "Speaker", true}}; }
  std::unique_ptr<SoundStream> play(const std::string &, Pull pull) override {
    auto o = std::make_unique<Out>(std::move(pull));
    if (!o->begin()) return nullptr;
    return o;
  }
  std::unique_ptr<SoundStream> capture(const std::string &, Got, std::function<void(const std::string &)>) override { return nullptr; }
};

} // namespace

void SoundSystem::known(int) {}
std::unique_ptr<SoundSystem> SoundSystem::make(std::function<void()>) { return std::make_unique<Android>(); }

} // namespace td
