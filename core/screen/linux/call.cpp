// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// CallVoice (../mic.h): a call at 16 kHz, a third of what the devices here run at.
#include "../mic.h"
#include "../../engine/js.h"
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>

namespace td {

namespace {

constexpr int kTaps = 48;
// Lets through what 16 kHz can hold.
const std::array<float, kTaps> &filter() {
  static const auto f = [] {
    std::array<float, kTaps> o{};
    double sum = 0;
    const auto at = [](int k) {
      const double x = k - (kTaps - 1) / 2.0, w = 2 * 3.14159265358979 * (k + 0.5) / kTaps;
      return std::sin(3.14159265358979 * x * 0.3) / (3.14159265358979 * x) * (0.42 - 0.5 * std::cos(w) + 0.08 * std::cos(2 * w));
    };
    for (int k = 0; k < kTaps; k++) sum += at(k);
    for (int k = 0; k < kTaps; k++) o[size_t(k)] = float(at(k) / sum);
    return o;
  }();
  return f;
}

// The call's other end, on the speaker (shared/callsound-worklet.js call-player): 60 ms before it plays, 200 ms at most.
struct Ears {
  static constexpr size_t kStart = 960, kMost = 3200;
  std::mutex lock;
  std::deque<float> l;
  bool playing = false; // the speaker's from here
  std::array<float, kTaps / 3> past{};
  int phase = 0;
  void add(const std::string &pcm) {
    std::lock_guard<std::mutex> g(lock);
    for (size_t k = 0; k + 1 < pcm.size(); k += 2) l.push_back(float(int16_t(uint16_t(uint8_t(pcm[k])) | uint16_t(uint8_t(pcm[k + 1])) << 8)) / 32768);
    if (l.size() > kMost) l.erase(l.begin(), l.end() - kStart);
  }
  void pull(float *out, size_t n) {
    std::lock_guard<std::mutex> g(lock);
    if (!playing && l.size() >= kStart) playing = true;
    for (size_t k = 0; k < n; k++) {
      if (!phase) {
        std::copy_backward(past.begin(), past.end() - 1, past.end());
        if (l.empty()) playing = false;
        past[0] = playing ? l.front() : 0;
        if (playing) l.pop_front();
      }
      float x = 0;
      for (size_t t = 0; t < past.size(); t++) x += past[t] * filter()[t * 3 + size_t(phase)];
      out[k * 2] = out[k * 2 + 1] = x * 3;
      phase = (phase + 1) % 3;
    }
  }
};

// The microphone to the call: 20 ms a go.
struct Mouth {
  std::array<float, kTaps> past{};
  int phase = 0;
  std::string pcm;
  template <class Say> void add(const float *stereo, size_t n, const Say &say) {
    for (size_t k = 0; k < n; k++) {
      std::copy_backward(past.begin(), past.end() - 1, past.end());
      past[0] = stereo[k * 2];
      if (phase = (phase + 1) % 3; phase) continue;
      float x = 0;
      for (size_t t = 0; t < past.size(); t++) x += past[t] * filter()[t];
      const int v = int(std::clamp(x, -1.f, 1.f) * 32767);
      pcm += char(v & 255), pcm += char(v >> 8 & 255);
      if (pcm.size() == 640) say(pcm), pcm.clear();
    }
  }
};

class Call final : public CallVoice {
public:
  Call(Loop &loop, SoundSystem &system, std::function<void(const Json &)> say) : loop_(loop), say_(std::move(say)) {
    const auto failed = [this, alive = alive_](const std::string &why) {
      loop_.post([this, alive, why] { if (*alive && !std::exchange(failed_, true)) say_(Json{{"error", why}}); });
    };
    voice_ = std::make_shared<Voice>([this, mouth = std::make_shared<Mouth>(), muted = muted_, alive = alive_](const float *b, size_t n, int64_t) {
      mouth->add(b, n, [&](const std::string &pcm) { // muted: silence, as a track that's off
        loop_.post([this, alive, x = js::base64(muted->load() ? std::string(pcm.size(), '\0') : pcm)] { if (*alive) say_(Json{{"mic", x}}); });
      });
    });
    speakers_ = system.listen("", true, [v = voice_](const float *b, size_t n, int64_t at) { v->played(b, n, at); }, [](const std::string &) {});
    mic_ = system.microphones().empty() ? (failed("no microphone"), std::unique_ptr<SoundStream>()) : system.listen("", false, [v = voice_](const float *b, size_t n, int64_t at) { v->heard(b, n, at); }, failed);
    if (mic_) out_ = system.play("", [e = ears_](float *b, size_t n, int64_t) { e->pull(b, n); });
    if (out_) say_(Json{{"on", true}});
    else if (mic_) failed("the speaker can’t be opened");
  }
  ~Call() override { *alive_ = false; }
  void told(const Json &m) override {
    if (m["pcm"].kind() == Json::String) ears_->add(js::unbase64(m["pcm"].s()));
    if (m["mute"].kind() == Json::Bool) *muted_ = m["mute"].yes();
  }
  void changed() override {
    if (!failed_ && mic_ && mic_->dead()) failed_ = true, say_(Json{{"error", "the microphone went"}});
  }

private:
  Loop &loop_;
  const std::function<void(const Json &)> say_;
  const std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  const std::shared_ptr<std::atomic<bool>> muted_ = std::make_shared<std::atomic<bool>>(false);
  const std::shared_ptr<Ears> ears_ = std::make_shared<Ears>();
  std::shared_ptr<Voice> voice_;
  bool failed_ = false;
  std::unique_ptr<SoundStream> speakers_, mic_, out_; // last: their threads use the above
};

} // namespace

std::unique_ptr<CallVoice> CallVoice::make(Loop &loop, SoundSystem &system, std::function<void(const Json &)> say) { return std::make_unique<Call>(loop, system, std::move(say)); }

} // namespace td
