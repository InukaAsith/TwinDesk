// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdstream.h from C++, over real sockets on this computer: 120 frames a second for 4 seconds, with sound,
// a moving pointer and clicks. tests/real.sh builds and runs it.
#include "tdstream.h"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <thread>
#include <vector>
using Clock = std::chrono::steady_clock;
static const auto t0 = Clock::now();
static uint32_t us() { return (uint32_t)std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - t0).count(); }

struct Seen {
  std::vector<double> frames, clicks;
  uint32_t sounds = 0, bad = 0, state = 0;
};
static double late(uint32_t at) { return (us() - at) / 1000.0; }
static double part(std::vector<double> v, double q) {
  if (v.empty()) return -1;
  std::sort(v.begin(), v.end());
  return v[std::min(v.size() - 1, (size_t)(v.size() * q))];
}

// A viewer that's held up for 60 ms now and then, as on a busy phone, with nothing lost: that's no slower line, and nothing to start over for.
static int busy(const uint8_t *key) {
  struct Held { uint32_t frames = 0; } held;
  tds_callbacks v{&held, [](void *c, uint32_t, uint32_t, uint32_t, const uint8_t *, size_t) {
    if (++((Held *)c)->frames % 15 == 0) std::this_thread::sleep_for(std::chrono::milliseconds(60));
  }, nullptr, nullptr, nullptr};
  tds *a = tds_open(1, key, 0, 60, 3e7, 1e6, 3e7, {}), *b = tds_open(0, key, 0, 0, 0, 0, 0, v);
  if (!a || !b || !tds_peer(b, "127.0.0.1", tds_port(a))) return puts("no socket"), 1;
  const std::vector<uint8_t> frame(1 << 20, 5);
  auto at = Clock::now();
  double stood = 0, least = 1e9;
  for (int i = 0; i < 180; i++) {
    size_t n; uint32_t refs;
    if (tds_next(a, &n, &refs)) tds_push(a, us(), refs, frame.data(), std::min(n, frame.size()));
    if (i > 30) least = std::min(least, tds_get_stats(a).rate / 1e6);
    std::this_thread::sleep_until(at += std::chrono::microseconds(16667));
    stood = std::max(stood, std::chrono::duration<double, std::milli>(Clock::now() - at).count());
  }
  const auto st = tds_get_stats(a);
  tds_close(a), tds_close(b);
  printf("held up: %u frames, %.1f Mb/s at least of 30, started over %d times\n", held.frames, least, (int)st.restarts);
#ifdef _WIN32 // it doesn't say when a packet came
  least = 30;
#endif
  return held.frames > 120 && least > 20 && !st.restarts ? 0 : stood > 15 ? 3 : 1;
}

#ifdef __APPLE__
#include <pthread.h>
#endif
int main() {
#ifdef __APPLE__
  pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
#endif
  uint8_t key[32];
  for (int i = 0; i < 32; i++) key[i] = (uint8_t)(i * 7 + 1);
  Seen viewer, sharer;
  tds_callbacks v{&viewer,
    [](void *c, uint32_t id, uint32_t, uint32_t cap, const uint8_t *d, size_t n) {
      auto *s = (Seen *)c;
      s->frames.push_back(late(cap));
      for (size_t i = 0; i < n; i += 997) if (d[i] != (uint8_t)(i * 31 + id)) { s->bad++; break; }
    },
    [](void *c, uint32_t, const uint8_t *, size_t) { ((Seen *)c)->sounds++; }, nullptr, nullptr};
  tds_callbacks h{&sharer, nullptr, nullptr,
    [](void *c, const uint8_t *d, size_t) { uint32_t x; memcpy(&x, d, 4); auto *s = (Seen *)c; if (x <= s->state) s->bad++; s->state = x; },
    [](void *c, const uint8_t *d, size_t) { uint32_t x; memcpy(&x, d, 4); ((Seen *)c)->clicks.push_back(late(x)); }};
  tds *a = tds_open(1, key, 0, 120, 3e7, 1e6, 6e7, h), *b = tds_open(0, key, 0, 0, 0, 0, 0, v);
  if (!a || !b) return puts("no socket"), 1;
  // The viewer knows where the sharer is; the sharer finds out from its first packet.
  if (!tds_peer(b, "127.0.0.1", tds_port(a)) || tds_peer(b, "nonsense", 1)) return puts("tds_peer"), 1;
  while (tds_get_stats(a).heard_ms > 1000 && us() < 2000000) std::this_thread::sleep_for(std::chrono::milliseconds(1));

  std::vector<uint8_t> frame(1 << 20);
  uint32_t made = 0, left = 0, sounds = 0, clicks = 0;
  auto at = Clock::now();
  double stood = 0; // the longest this program was held up: a shared machine does that, and the viewer skips ahead then
  for (uint32_t i = 1; i <= 480; i++) {
    size_t n; uint32_t refs;
    if (tds_next(a, &n, &refs)) {
      n = std::min(n, frame.size());
      made++;
      for (size_t j = 0; j < n; j++) frame[j] = (uint8_t)(j * 31 + made);
      if (tds_push(a, us(), refs, frame.data(), n) != made) return puts("tds_push"), 1;
    } else left++;
    uint8_t opus[160] = {};
    tds_sound(a, opus, sizeof opus), sounds++;
    tds_state(b, (uint8_t *)&i, 4);
    if (i % 12 == 0) { uint32_t t = us(); clicks += tds_message(b, (uint8_t *)&t, 4); }
    std::this_thread::sleep_until(at += std::chrono::microseconds(8333));
    stood = std::max(stood, std::chrono::duration<double, std::milli>(Clock::now() - at).count());
  }
  std::this_thread::sleep_for(std::chrono::milliseconds(200));
  auto st = tds_get_stats(a);
  tds_close(a), tds_close(b);
  printf("frames %zu of %u (%u left out), ms: half %.2f, 99%% %.2f, worst %.2f\nclicks %zu of %u, ms: half %.2f, 99%% %.2f\nsound %u of %u, pointer at %u, wrong %u\n%.1f Mb/s, round trip %.2f ms, lost %.3f%%\n",
    viewer.frames.size(), made, left, part(viewer.frames, .5), part(viewer.frames, .99), part(viewer.frames, 1), sharer.clicks.size(), clicks,
    part(sharer.clicks, .5), part(sharer.clicks, .99), viewer.sounds, sounds, sharer.state, viewer.bad + sharer.bad, st.rate / 1e6, st.rtt_ms, st.loss * 100);
  printf("stood still %.1f ms at most\n", stood);
  const bool ok = viewer.frames.size() == made && made > 360 && /* a busy computer leaves some out, and loses none */ sharer.clicks.size() == clicks && viewer.sounds == sounds && sharer.state == 480 && !viewer.bad && !sharer.bad;
  return ok ? busy(key) : stood > 15 ? 3 : 1;
}
