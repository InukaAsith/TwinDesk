// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › Microphone and a phone's call on a real Mac's Core Audio, with BlackHole's two virtual cables (brew install --cask blackhole-2ch
// blackhole-16ch): a voice (a tone in syllables) into one, which is the microphone here, comes out of the other, the "other computer's" output,
// also after the microphone took another rate. Then a call over the same two.
#import <AVFoundation/AVFoundation.h>
#import <CoreAudio/CoreAudio.h>
#include "../../engine/js.h"
#include "../mic.h"
#include <atomic>
#include <cmath>
#include <cstdio>
#include <thread>

using namespace td;

namespace {
int bad = 0;
void check(const char *what, bool ok, const std::string &said) {
  printf("%s %s: %s\n", ok ? "ok  " : "FAIL", what, said.c_str());
  fflush(stdout);
  bad += !ok;
}
std::string find(const std::vector<Speaker> &l, const char *name) {
  for (const Speaker &s : l) if (s.name.find(name) != std::string::npos) return s.id;
  return "";
}
AudioDeviceID device(const std::string &uid) {
  const AudioObjectPropertyAddress a{kAudioHardwarePropertyTranslateUIDToDevice, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};
  CFStringRef s = CFStringCreateWithCString(nullptr, uid.c_str(), kCFStringEncodingUTF8);
  AudioDeviceID d = 0;
  UInt32 n = sizeof d;
  AudioObjectGetPropertyData(kAudioObjectSystemObject, &a, sizeof s, &s, &n, &d);
  CFRelease(s);
  return d;
}
bool put(AudioObjectID o, AudioObjectPropertySelector what, const void *v, UInt32 n) {
  const AudioObjectPropertyAddress a{what, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};
  return AudioObjectSetPropertyData(o, &a, 0, nullptr, n, v) == noErr;
}
// What's in it at 300 Hz and its harmonics, and everything, over pieces of 50 ms.
struct Ear {
  std::mutex lock;
  std::vector<float> l;
  void add(const float *b, size_t n) {
    std::lock_guard<std::mutex> g(lock);
    for (size_t k = 0; k < n; k++) l.push_back(b[k * 2]);
  }
  void clear() { std::lock_guard<std::mutex> g(lock); l.clear(); }
  std::pair<double, double> tone(double rate = kSoundRate) { // its share, its level
    std::lock_guard<std::mutex> g(lock);
    double in = 0, all = 0;
    const size_t piece = size_t(rate / 20);
    for (size_t k = 0; k + piece <= l.size(); k += piece) for (const int h : {1, 2, 3, 5}) {
      double a = 0, b = 0;
      for (size_t i = 0; i < piece; i++) {
        const double p = 6.283185307179586 * 300 * h * double(k + i) / rate;
        a += l[k + i] * std::cos(p), b += l[k + i] * std::sin(p);
        if (h == 1) all += l[k + i] * l[k + i];
      }
      in += 2 * (a * a + b * b) / double(piece);
    }
    return {all > 0 ? in / all : 0, std::sqrt(all / double(std::max<size_t>(l.size(), 1)))};
  }
};
} // namespace

int main() {
  printf("the microphone's leave: %ld (3: given)\n", long([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio]));
  Loop loop;
  auto system = SoundSystem::make([] {});
  const std::string from = find(system->microphones(), "BlackHole 16ch"), to = find(system->outputs(), "BlackHole 2ch");
  for (const Speaker &s : system->microphones()) printf("microphone: %s%s\n", s.name.c_str(), s.def ? " (the default)" : "");
  check("the two cables", !from.empty() && !to.empty(), from + ", " + to);
  if (bad) return 1;

  const auto voice = [n = int64_t(0)](float *b, size_t frames, int64_t) mutable {
    for (size_t k = 0; k < frames; k++, n++) {
      const double t = double(n) / kSoundRate, e = std::pow(std::max(0.0, std::sin(6.283185307179586 * 2.3 * t + std::sin(t * 1.7))), 1.5);
      double x = 0;
      for (const int h : {1, 2, 3, 5}) x += std::sin(6.283185307179586 * 300 * h * t + h) / h;
      b[k * 2] = b[k * 2 + 1] = float(0.15 * e * x);
    }
  };
  const auto said = system->play(from, voice);
  Ear ear;
  const auto heard = system->listen(to, false, [&](const float *b, size_t n, int64_t) { ear.add(b, n); }, [&](const std::string &e) { printf("the ear: %s\n", e.c_str()); });
  std::unique_ptr<MicPeer> here, there;
  Json a, b;
  const auto hands = [&](Json &state, std::unique_ptr<MicPeer> &other) {
    return [&](const Json &m) {
      if (m.has("state")) state = m["state"];
      else loop.post([&other, m] { if (other) other->told(m); });
    };
  };
  const auto report = [&](const char *what) {
    const auto [share, level] = ear.tone();
    char s[200];
    snprintf(s, sizeof s, "%.0f %% of it is the voice, level %.4f", share * 100, level);
    check(what, share > 0.5 && level > 0.005, s);
  };
  here = MicPeer::make(loop, *system, hands(a, there)), there = MicPeer::make(loop, *system, hands(b, here));
  there->told(Json{{"t", "devices"}, {"input", ""}, {"output", to}, {"virtual", ""}});
  here->told(Json{{"t", "devices"}, {"input", from}, {"output", ""}, {"virtual", ""}});
  here->told(Json{{"t", "start-send"}, {"session", 1}, {"device", from}, {"ice", Json()}});
  int ear1 = 0;
  std::unique_ptr<CallVoice> call;
  Ear mic;
  bool on = false;
  std::string callError;
  loop.after(3000, [&] { ear.clear(); });
  loop.after(6000, [&] {
    check("sent and received", a["sending"].yes() && b["receiving"].yes(), a.text() + " " + b.text());
    check("into the cable", b["into"].s().find("BlackHole 2ch") == 0, b["into"].s());
    report("the voice at the other end");
    const Float64 rate = 44100;
    check("another rate", put(device(from), kAudioDevicePropertyNominalSampleRate, &rate, sizeof rate), "44100");
  });
  loop.after(8500, [&] { ear.clear(); });
  loop.after(11500, [&] {
    report("the voice at 44100 Hz");
    here->told(Json{{"t", "stop-send"}}), there->told(Json{{"t", "stop-recv"}});
    check("ended", !a["sending"].yes() && !b["receiving"].yes() && a["error"].s().empty(), a["error"].s());
    here.reset(), there.reset();
    const AudioDeviceID in = device(from), out = device(to);
    check("the defaults", put(kAudioObjectSystemObject, kAudioHardwarePropertyDefaultInputDevice, &in, sizeof in) && put(kAudioObjectSystemObject, kAudioHardwarePropertyDefaultOutputDevice, &out, sizeof out), "set");
  });
  loop.after(12000, [&] {
    call = CallVoice::make(loop, *system, [&](const Json &m) {
      if (m["on"].yes()) on = true;
      else if (m["error"]) callError = m["error"].s();
      else if (const std::string p = js::unbase64(m["mic"].s()); !p.empty()) {
        std::vector<float> x;
        for (size_t k = 0; k + 1 < p.size(); k += 2) x.insert(x.end(), 2, float(int16_t(uint16_t(uint8_t(p[k])) | uint16_t(uint8_t(p[k + 1])) << 8)) / 32768);
        mic.add(x.data(), x.size() / 2);
      }
    });
    ear.clear();
  });
  std::function<void()> far = [&] { // the phone's end: 300 Hz, 20 ms at 16 kHz
    if (call) {
      std::string p;
      for (int k = 0; k < 320; k++, ear1++) {
        const int v = int(6000 * std::sin(6.283185307179586 * 300 * ear1 / 16000));
        p += char(v & 255), p += char(v >> 8 & 255);
      }
      call->told(Json{{"pcm", js::base64(p)}});
    }
    loop.after(20, far);
  };
  far();
  loop.after(14000, [&] { mic.clear(), ear.clear(); });
  loop.after(16500, [&] {
    check("a call", on && callError.empty(), callError.empty() ? "on" : callError);
    report("the phone's end of it here");
    const auto [share, level] = mic.tone(16000);
    check("this end to the phone", share > 0.5 && level > 0.005, std::to_string(share) + ", level " + std::to_string(level));
    call.reset();
    loop.stop();
  });
  loop.run();
  return bad ? 1 : 0;
}
