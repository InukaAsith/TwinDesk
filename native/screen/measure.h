// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdloop's measuring: this computer's screen to itself through TdStream, from the moment a picture was taken
// until it's decoded again.   tdloop [seconds=8] [fps=60] [h265|h264] [window]
#pragma once
#include "screen.h"
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <random>
#include <vector>

namespace td {

struct Args {
  double seconds = 8;
  int fps = 60;
  bool h265 = true, window = false;
  Args(int n, char **v) {
    if (n > 1) seconds = atof(v[1]);
    if (n > 2) fps = std::max(1, atoi(v[2]));
    h265 = !(n > 3 && !strcmp(v[3], "h264"));
    window = n > 4 && !strcmp(v[4], "window");
  }
};

inline std::function<void(View &)> onView; // tests: the window, once it's made

// page(n): draws the n-th step of something moving, and takes about a frame's time.
template <class PageFn> int measure(const Args &a, ShareOptions o, PageFn page) {
  struct Seen {
    std::unique_ptr<View> view;
    std::mutex m;
    std::vector<double> whole, arrive;
    int bad = 0, w = 0, h = 0;
    tds *rx = nullptr;
  } seen;
  seen.view = View::make(a.window, "TdStream");
  if (onView) onView(*seen.view);
  seen.view->decoded = [&](uint32_t at, int w, int h) {
    const double ms = double(uint32_t(clockUs()) - at) / 1000;
    std::lock_guard<std::mutex> l(seen.m);
    seen.whole.push_back(ms), seen.w = w, seen.h = h;
  };
  uint8_t key[32];
  std::random_device rnd;
  for (auto &k : key) k = uint8_t(rnd());
  tds_callbacks cb{};
  cb.ctx = &seen;
  cb.frame = [](void *c, uint32_t, uint32_t, uint32_t at, const uint8_t *d, size_t n) {
    auto *s = static_cast<Seen *>(c);
    {
      std::lock_guard<std::mutex> l(s->m);
      s->arrive.push_back(double(uint32_t(clockUs()) - at) / 1000);
    }
    if (!s->view->frame(d, n, at)) s->bad++, tds_key(s->rx);
  };
  tds *tx = tds_open(1, key, 0, a.fps, 3e7, 1e6, 6e7, tds_callbacks{}), *rx = tds_open(0, key, 0, 0, 0, 0, 0, cb);
  if (!tx || !rx) return puts("no socket"), 1;
  seen.rx = rx;
  tds_peer(rx, "127.0.0.1", tds_port(tx));
  o.fps = a.fps, o.h265 = a.h265;
  if (const char *c = getenv("TDLOOP_CAPTURE")) o.capture = c; // wgc, dda
  auto share = Share::start(tx, o);
  const uint64_t end = clockUs() + uint64_t(a.seconds * 1e6);
  for (int n = 0; clockUs() < end; n++) page(n);
  const auto st = share->stats();
  const auto line = tds_get_stats(tx);
  const std::string err = share->error();
  share.reset();
  tds_close(tx), tds_close(rx);
  seen.view.reset();
  auto part = [](std::vector<double> v, double q) {
    if (v.empty()) return -1.0;
    std::sort(v.begin(), v.end());
    return v[std::min(v.size() - 1, size_t(double(v.size()) * q))];
  };
  printf("%dx%d %s %s %s\n", seen.w, seen.h, st.codec == 2 ? "H.265" : "H.264", st.hardware ? "in hardware" : "in software", st.how);
  printf("captured %llu, encoded %llu, left out %llu, arrived %zu, decoded %zu, refused %d, let go by the encoder %llu\n", (unsigned long long)st.captured, (unsigned long long)st.encoded, (unsigned long long)st.left, seen.arrive.size(), seen.whole.size(), seen.bad, (unsigned long long)st.failed);
  printf("taken -> arrived ms: half %.1f, 99%% %.1f\n", part(seen.arrive, .5), part(seen.arrive, .99));
  printf("taken -> decoded ms: half %.1f, 95%% %.1f, 99%% %.1f\n", part(seen.whole, .5), part(seen.whole, .95), part(seen.whole, .99));
  printf("encoder %.1f ms, %.1f Mb/s allowed\n", st.encodeMs, line.rate / 1e6);
  printf("line: %.1f ms there and back, %.1f%% lost, started over %llu times\n", line.rtt_ms, line.loss * 100, (unsigned long long)line.restarts);
  if (!err.empty()) printf("error: %s\n", err.c_str());
  return !(err.empty() && seen.whole.size() > 30 && seen.bad == 0);
}

} // namespace td
