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
#ifdef _WIN32
#include <windows.h>
#else
#include <unistd.h>
#endif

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
  if (argc > 2) SoundSystem::known(atoi(argv[2]));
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
  // The other program: first one that isn't TwinDesk's, then as if it were (all this one started is left out), and started later.
  std::vector<float> heard[3];
  std::string failed;
  std::mutex lock;
  for (int round = 0; round < 3; round++) {
    const auto play = [&] {
      const std::string c = std::string("\"") + argv[0] + "\" 2000" + (round ? " " + std::to_string(round) : "");
#ifdef _WIN32
      ::system(("\"" + c + "\"").c_str());
#else
      if (::system(c.c_str())) printf("the second copy failed\n");
#endif
    };
    std::thread other;
    if (!round) other = std::thread(play), sleep(500);
#ifdef _WIN32
    const std::string without = round ? std::to_string(GetCurrentProcessId()) : "4";
#else
    const std::string without = std::to_string(round ? getpid() : 99999999);
#endif
    {
      const auto c = system->capture(without, [&](const float *b, size_t n) {
        std::lock_guard<std::mutex> g(lock);
        if (heard[round].size() < size_t(kSoundRate) * 20) heard[round].insert(heard[round].end(), b, b + n * 2);
      }, [&](const std::string &why) {
        std::lock_guard<std::mutex> g(lock);
        failed = why;
      });
      if (round) sleep(300), other = std::thread(play), sleep(2500); // until it's noticed
      if (round) {
        std::lock_guard<std::mutex> g(lock);
        heard[round].clear();
      }
      sleep(round ? 1800 : 3500);
    }
    other.join();
  }
  printf("played %.2f s in 4.0 s or more, sounds %.1f ms after it's asked for\n", double(own.asked) / kSoundRate, double(own.after) / 1000);
  if (!l.empty() && own.asked < uint64_t(kSoundRate) * 3) printf("FAIL: the speaker doesn't ask for sound\n"), bad = 1;
  s.reset();
  const auto level = [&](const std::vector<float> &heard, double hz) {
    double re = 0, im = 0;
    const size_t n = heard.size() / 2, from = n / 3;
    for (size_t k = from; k < n; k++) re += double(heard[k * 2]) * std::cos(6.283185307179586 * hz * double(k) / kSoundRate), im += double(heard[k * 2]) * std::sin(6.283185307179586 * hz * double(k) / kSoundRate);
    return n > from ? 2 * std::sqrt(re * re + im * im) / double(n - from) : 0;
  };
  const double theirs = level(heard[0], 2000), mine = level(heard[0], 1000), family = level(heard[1], 2000), hidden = level(heard[2], 2000);
  printf("captured %.2f s in 3.5 s; another program's tone %.4f, our own %.4f, one of ours that started later: as an app %.4f, with a window %.4f (%.2f s) of 0.05%s%s\n", double(heard[0].size()) / 2 / kSoundRate, theirs, mine, family, hidden,
         double(heard[2].size()) / 2 / kSoundRate, failed.empty() ? "" : "; ", failed.c_str());
  if (theirs > 0.04 && (mine > 0.001 || hidden > 0.001)) printf("FAIL: TwinDesk's own sound is in it\n"), bad = 1;
  return bad;
}
