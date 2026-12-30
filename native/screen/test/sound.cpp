// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The encoder and the playout over a simulated line, in simulated time: a tone in, what comes out measured. sound-test [seed]
#include "../sound.h"
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <random>

using namespace td;

namespace {

constexpr double kPi = 3.14159265358979323846;
struct Line {
  const char *name;
  double delay, jitter, loss; // ms (the jitter as a random walk's peaks), a share
  double drift;               // the speaker's clock against the sender's, a share
  int stallEvery, stall;      // ms: nothing gets through for that long, then all at once
  int chunk;                  // frames the speaker asks for at once
  double hold;
  double lead;                // ms until what it asks for sounds
  double most;                // ms the sound may be late at the end, the line's delay left out
  double bad;                 // share of 5 ms pieces that may be off
  int late = 0, sleep = 0;    // ms: until the speaker asks at all; and how long it doesn't, from second 12 on
  int odd = 0;                // the sender's times aren't whole packets
};
int g_bad = 0;

void run(const Line &l, unsigned seed) {
  std::mt19937 r(seed);
  const auto rnd = [&] { return std::uniform_real_distribution<double>(0, 1)(r); };
  struct Sent { int64_t time; std::string data; int64_t at; };
  std::vector<Sent> sent;
  int64_t now = 0;
  double busy = 0;
  SoundEncoder enc(20, [&](int64_t time, const uint8_t *b, size_t n) {
    if (rnd() < l.loss) return;
    double at = double(now) / 1000 + l.delay + l.jitter * -std::log(1 - rnd() * 0.98) / 3;
    if (l.stall && std::fmod(at, l.stallEvery) < l.stall) at += l.stall - std::fmod(at, l.stallEvery);
    busy = std::max(at, busy); // in order
    sent.push_back({time + 4000000 + l.odd, std::string(reinterpret_cast<const char *>(b), n), int64_t(busy * 1000)});
  });
  SoundPlayout p;
  p.hold(l.hold);
  constexpr int kSecs = 40;
  std::vector<float> heard;
  std::vector<int64_t> when;
  double spoke = 0, asked = 1234 + l.late * 1000.0;
  bool slept = false;
  size_t next = 0;
  int64_t n = 0;
  while (now < int64_t(kSecs) * 1000000) {
    now += 1000;
    // The sender: a 440 Hz tone, with a mark every second (100 ms at 1500 Hz) to tell the delay by.
    for (; spoke + 10000 <= double(now); spoke += 10000) {
      float b[960];
      for (int k = 0; k < 480; k++, n++) {
        const double t = double(n) / kSoundRate;
        b[k * 2] = float(0.3 * std::sin(2 * kPi * 440 * t)), b[k * 2 + 1] = float(std::fmod(t, 1) < 0.1 ? 0.3 * std::sin(2 * kPi * 1500 * t) : 0);
      }
      enc.push(b, 480, now);
    }
    for (; next < sent.size() && sent[next].at <= now; next++) p.push(sent[next].time, reinterpret_cast<const uint8_t *>(sent[next].data.data()), sent[next].data.size(), now);
    if (l.sleep && !slept && now >= 12000000) slept = true, asked += l.sleep * 1000.0;
    const double step = l.chunk * 1e6 / kSoundRate / (1 + l.drift);
    for (; asked + step <= double(now); asked += step) {
      std::vector<float> b(size_t(l.chunk) * 2);
      p.pull(b.data(), size_t(l.chunk), now, int64_t((l.lead + (l.lead > 0 ? rnd() * 4 : 0)) * 1000));
      for (int k = 0; k < l.chunk; k++) when.push_back(now + k * 1000000 / kSoundRate);
      heard.insert(heard.end(), b.begin(), b.end());
    }
  }
  // The level of the tone in each 5 ms from second 5 on; clicks: a sample far from where its neighbours put it.
  size_t pieces = 0, off = 0, clicks = 0;
  const size_t frames = heard.size() / 2;
  size_t from = 0;
  while (when[from] < 5000000) from++;
  for (size_t at = from; at + 240 <= frames; at += 240, pieces++) {
    double sum = 0;
    for (size_t k = 0; k < 240; k++) sum += double(heard[(at + k) * 2]) * heard[(at + k) * 2];
    const double level = std::sqrt(sum / 240 * 2);
    if (level < 0.2 || level > 0.4) off++;
  }
  for (size_t k = from + 1; k + 1 < frames; k++) if (std::fabs(heard[k * 2 - 2] - 2 * heard[k * 2] + heard[k * 2 + 2]) > 0.02) clicks++;
  // The delay: where the marks start, in the last ten seconds.
  double late = 0;
  int marks = 0;
  for (size_t k = 480; k < frames; k++) {
    if (when[k] < (kSecs - 10) * 1000000ll || std::fabs(heard[k * 2 + 1]) < 0.1) continue;
    const double ms = std::fmod(double(when[k]) / 1000, 1000);
    late += ms, marks++;
    k += kSoundRate / 2;
  }
  late = marks ? late / marks - l.delay - 10 : 999; // 10: the piece it was taken in
  const double share = double(off) / double(pieces);
  const auto s = p.stats();
  const bool ok = share <= l.bad && late <= l.most && late >= l.hold - 15 && marks >= 9 && clicks < pieces / 200 + 3;
  printf("%s %-34s late %5.1f ms (waits for %5.1f, waited %5.1f), off %.2f%%, clicks %zu, filled %.2f%%, cut %llu, added %llu\n", ok ? "ok  " : "FAIL", l.name, late, s.wait, s.waited, share * 100, clicks,
         100.0 * double(s.filled) / double(frames), static_cast<unsigned long long>(s.cut), static_cast<unsigned long long>(s.added));
  if (!ok) g_bad++;
}

} // namespace

int main(int argc, char **argv) {
  const unsigned seed = argc > 1 ? unsigned(atoi(argv[1])) : 1;
  const Line lines[] = {
    {"a good line", 1, 0.5, 0, 0, 0, 0, 480, 0, 0, 45, 0},
    {"small pieces for the speaker", 1, 0.5, 0, 0, 0, 0, 128, 0, 0, 40, 0},
    {"a speaker 25 ms behind", 1, 0.5, 0, 0, 0, 0, 480, 0, 25, 50, 0},
    {"Wi-Fi", 4, 12, 0, 0, 0, 0, 480, 0, 0, 65, 0.002},
    {"2% lost", 4, 3, 0.02, 0, 0, 0, 480, 0, 0, 55, 0.01},
    {"10% lost", 4, 3, 0.10, 0, 0, 0, 480, 0, 0, 55, 0.08},
    {"the speaker's clock is fast", 1, 0.5, 0, 0.0005, 0, 0, 480, 0, 0, 50, 0.002},
    {"the speaker's clock is slow", 1, 0.5, 0, -0.0005, 0, 0, 480, 0, 0, 50, 0.002},
    {"the line stops for 80 ms, each 3 s", 4, 2, 0, 0, 3000, 80, 480, 0, 0, 130, 0.02},
    {"kept in sync at 200 ms", 4, 6, 0, 0, 0, 0, 480, 200, 0, 235, 0},
    {"Sound buffer 100", 4, 30, 0.01, 0.0002, 0, 0, 1024, 100, 0, 160, 0.01},
    {"the speaker starts 2 s late", 1, 0.5, 0, 0, 0, 0, 480, 0, 0, 45, 0, 1987},
    {"the computer sleeps for 3 s", 1, 0.5, 0, 0, 0, 0, 480, 0, 0, 45, 0.002, 0, 3013},
    {"… and odd times, 2% lost", 4, 3, 0.02, 0, 0, 0, 480, 0, 0, 55, 0.012, 777, 1777, 101},
  };
  for (const Line &l : lines) run(l, seed);
  return g_bad ? 1 : 0;
}
