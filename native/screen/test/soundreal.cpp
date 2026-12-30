// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's speakers and its sound, for real: a tone played by a second copy of this program is looked for in what the first
// one captures, and what this one plays itself must not be in it. A computer without speakers (GitHub's) says so.
#include "../sound.h"
#include "../soundouts.h"
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <thread>

using namespace td;

namespace {
void sleep(int ms) { std::this_thread::sleep_for(std::chrono::milliseconds(ms)); }
struct Tone {
  double hz;
  int64_t n = 0;
  std::atomic<uint64_t> asked{0};
  std::atomic<int64_t> after{0};
  void operator()(float *b, size_t frames, int64_t a) {
    for (size_t k = 0; k < frames; k++, n++) b[k * 2] = b[k * 2 + 1] = float(0.05 * std::sin(6.283185307179586 * hz * double(n) / kSoundRate));
    asked += frames, after = a;
  }
};
} // namespace

int main(int argc, char **argv) {
  auto system = SoundSystem::make([] {});
  if (argc > 1) { // the second copy
    Tone t{atof(argv[1])};
    const auto s = system->play("", [&](float *b, size_t n, int64_t a) { t(b, n, a); });
    sleep(5000);
    return 0;
  }
  const auto l = system->speakers();
  for (const auto &s : l) printf("speaker: %s%s\n", s.name.c_str(), s.def ? " (the default)" : "");
  if (l.empty()) printf("no speakers here\n");
  int bad = 0;
  Tone own{1000};
  auto s = system->play("", [&](float *b, size_t n, int64_t a) { own(b, n, a); });
  std::thread other([&] {
    const std::string c = std::string("\"") + argv[0] + "\" 2000";
#ifdef _WIN32
    ::system(("\"" + c + "\"").c_str());
#else
    if (::system(c.c_str())) printf("the second copy failed\n");
#endif
  });
  sleep(500);
  std::mutex lock;
  std::vector<float> heard;
  std::string failed;
  {
    // Not the family of this one: Windows leaves out a process and all it started, a Mac this very process.
#ifdef _WIN32
    const char *without = "4";
#else
    const char *without = "1";
#endif
    const auto c = system->capture(without, [&](const float *b, size_t n) {
      std::lock_guard<std::mutex> g(lock);
      if (heard.size() < size_t(kSoundRate) * 20) heard.insert(heard.end(), b, b + n * 2);
    }, [&](const std::string &why) {
      std::lock_guard<std::mutex> g(lock);
      failed = why;
    });
    sleep(3500);
  }
  other.join();
  printf("played %.2f s in 4.0 s or more, sounds %.1f ms after it's asked for\n", double(own.asked) / kSoundRate, double(own.after) / 1000);
  if (!l.empty() && own.asked < uint64_t(kSoundRate) * 3) printf("FAIL: the speaker doesn't ask for sound\n"), bad = 1;
  s.reset();
  const auto level = [&](double hz) {
    double re = 0, im = 0;
    const size_t n = heard.size() / 2, from = n / 3;
    for (size_t k = from; k < n; k++) re += double(heard[k * 2]) * std::cos(6.283185307179586 * hz * double(k) / kSoundRate), im += double(heard[k * 2]) * std::sin(6.283185307179586 * hz * double(k) / kSoundRate);
    return n > from ? 2 * std::sqrt(re * re + im * im) / double(n - from) : 0;
  };
  printf("captured %.2f s in 3.5 s; the other's tone %.4f, our own %.4f of 0.05%s%s\n", double(heard.size()) / 2 / kSoundRate, level(2000), level(1000), failed.empty() ? "" : "; ", failed.c_str());
  return bad;
}
