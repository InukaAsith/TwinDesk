// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Android app's viewer (android/view.cpp) on Linux: a real TdStream line to this computer itself, and a decoder that
// isn't there (ndk/), as quick as it's told. What counts: pictures shown a second, evenly, soon, and no new starts.
#include VIEW
#include <algorithm>
#include <cmath>
#include <map>

namespace td { // no sound here
ScreenSoundIn::ScreenSoundIn() {}
ScreenSoundIn::~ScreenSoundIn() {}
void ScreenSoundIn::push(int64_t, const uint8_t *, size_t) {}
void ScreenSoundIn::end() {}
}
struct ANativeWindow { int x; };
void ANativeWindow_release(ANativeWindow *) {}
ANativeWindow *ANativeWindow_fromSurface(JNIEnv *, jobject) { return nullptr; }
struct AMediaFormat { std::map<std::string, int> n; };

using Clock = std::chrono::steady_clock;
static double ms() { return std::chrono::duration<double, std::milli>(Clock::now().time_since_epoch()).count(); }
static std::atomic<double> g_takes{4}; // ms for a picture
static std::atomic<bool> g_mtk{false}; // was MediaTek's word said?
static std::mutex g_m;
struct Shown { double at, late; };
static std::vector<Shown> g_shown;
static std::map<uint32_t, double> g_sent; // number -> when

struct AMediaCodec {
  static constexpr size_t kPlaces = 8;
  struct Place { std::vector<uint8_t> b = std::vector<uint8_t>(1 << 20); size_t len = 0; uint64_t pts = 0; };
  std::mutex m;
  std::condition_variable cv;
  Place in[kPlaces], out[kPlaces];
  std::deque<size_t> inFree, inFull, outFree, outFull;
  bool stop = false;
  std::thread t;
  AMediaCodec() { for (size_t i = 0; i < kPlaces; i++) inFree.push_back(i), outFree.push_back(i); }
  void run() {
    std::unique_lock<std::mutex> l(m);
    for (;;) {
      cv.wait(l, [&] { return stop || (!inFull.empty() && !outFree.empty()); });
      if (stop) return;
      const size_t i = inFull.front();
      inFull.pop_front();
      l.unlock();
      std::this_thread::sleep_for(std::chrono::duration<double, std::milli>(g_takes.load()));
      l.lock();
      const size_t o = outFree.front();
      outFree.pop_front();
      std::swap(in[i], out[o]);
      inFree.push_back(i), outFull.push_back(o);
      cv.notify_all();
    }
  }
  ssize_t take(std::deque<size_t> &q, int64_t us) {
    std::unique_lock<std::mutex> l(m);
    if (!cv.wait_for(l, std::chrono::microseconds(us), [&] { return !q.empty(); })) return AMEDIACODEC_INFO_TRY_AGAIN_LATER;
    const size_t i = q.front();
    q.pop_front();
    return ssize_t(i);
  }
};
AMediaCodec *AMediaCodec_createDecoderByType(const char *) { return new AMediaCodec; }
media_status_t AMediaCodec_configure(AMediaCodec *, const AMediaFormat *f, ANativeWindow *, AMediaCrypto *, uint32_t) { g_mtk = f->n.count("vdec-lowlatency") > 0; return AMEDIA_OK; }
media_status_t AMediaCodec_start(AMediaCodec *c) { c->t = std::thread([c] { c->run(); }); return AMEDIA_OK; }
media_status_t AMediaCodec_stop(AMediaCodec *c) {
  { std::lock_guard<std::mutex> l(c->m); c->stop = true; }
  c->cv.notify_all();
  if (c->t.joinable()) c->t.join();
  return AMEDIA_OK;
}
media_status_t AMediaCodec_delete(AMediaCodec *c) { delete c; return AMEDIA_OK; }
ssize_t AMediaCodec_dequeueInputBuffer(AMediaCodec *c, int64_t us) { return c->take(c->inFree, us); }
uint8_t *AMediaCodec_getInputBuffer(AMediaCodec *c, size_t i, size_t *n) { *n = c->in[i].b.size(); return c->in[i].b.data(); }
media_status_t AMediaCodec_queueInputBuffer(AMediaCodec *c, size_t i, off_t, size_t n, uint64_t pts, uint32_t) {
  { std::lock_guard<std::mutex> l(c->m); c->in[i].len = n, c->in[i].pts = pts; (n ? c->inFull : c->inFree).push_back(i); }
  c->cv.notify_all();
  return AMEDIA_OK;
}
ssize_t AMediaCodec_dequeueOutputBuffer(AMediaCodec *c, AMediaCodecBufferInfo *info, int64_t us) {
  const ssize_t i = c->take(c->outFull, us);
  if (i >= 0) *info = {0, int32_t(c->out[i].len), int64_t(c->out[i].pts), 0};
  return i;
}
media_status_t AMediaCodec_releaseOutputBuffer(AMediaCodec *c, size_t i, bool show) {
  if (show) {
    uint32_t n = 0;
    for (int k = 0; k < 8; k++) n = n << 4 | (c->out[i].b[c->out[i].len - 8 + size_t(k)] & 15);
    std::lock_guard<std::mutex> l(g_m);
    if (const auto s = g_sent.find(n); s != g_sent.end()) g_shown.push_back({ms(), ms() - s->second});
  }
  { std::lock_guard<std::mutex> l(c->m); c->outFree.push_back(i); }
  c->cv.notify_all();
  return AMEDIA_OK;
}
AMediaFormat *AMediaFormat_new() { return new AMediaFormat; }
void AMediaFormat_delete(AMediaFormat *f) { delete f; }
void AMediaFormat_setString(AMediaFormat *, const char *, const char *) {}
void AMediaFormat_setInt32(AMediaFormat *f, const char *k, int32_t v) { f->n[k] = v; }
void AMediaFormat_setBuffer(AMediaFormat *, const char *, const void *, size_t) {}

struct Result { double shown, mid, worst, uneven; uint64_t restarts; double mbps; int asked; };
// fps pictures a second for `secs`; counted after the first 4. hears: a sharer that knows pace.h.
static Result run(double fps, double takes, double secs, bool hears) {
  static std::atomic<int> asked;
  static std::atomic<tds *> line;
  g_takes = takes, asked = 0, line = nullptr;
  { std::lock_guard<std::mutex> l(g_m); g_shown.clear(), g_sent.clear(); }
  uint8_t key[32] = {7};
  tds_callbacks cb{};
  cb.message = [](void *, const uint8_t *d, size_t n) {
    int f = 0;
    if (sscanf(std::string(reinterpret_cast<const char *>(d), n).c_str(), "{\"t\":\"pace\",\"fps\":%d}", &f) != 1) return;
    asked++;
#ifndef OLD
    if (tds *t = line) tds_fps(t, f);
#endif
  };
  tds *s = tds_open(1, key, 0, fps, 30e6, 1e6, 30e6, cb);
  tds_strict(s);
  if (hears) line = s;
  ANativeWindow win{};
  auto v = std::make_unique<td::AndroidView>();
  v->join(key, "127.0.0.1", tds_port(s));
  tds_peer(s, "127.0.0.1", v->port());
  v->surface(&win);
  uint32_t last = 0, n = 0;
  const double from = ms();
  for (double at = from; at < from + secs * 1000; at += 1000 / fps) {
    std::this_thread::sleep_for(std::chrono::duration<double, std::milli>(at - ms()));
    size_t bytes;
    uint32_t refs;
    if (!tds_next(s, &bytes, &refs)) continue;
    const bool k = !last || refs != last;
    std::vector<uint8_t> f;
    td::putHead(f, td::H264, k, 1920, 1080);
    const auto nal = [&](uint8_t type, size_t len) { f.insert(f.end(), {0, 0, 0, 1, type}); f.insert(f.end(), len, 0x55); };
    if (k) nal(0x67, 12), nal(0x68, 4);
    nal(k ? 0x65 : 0x41, std::max<size_t>(bytes * (k ? 4 : 1), 20));
    for (int b = 0; b < 8; b++) f[f.size() - 8 + size_t(b)] = uint8_t(0x50 | (n >> (28 - 4 * b) & 15));
    { std::lock_guard<std::mutex> l(g_m); g_sent[n++] = ms(); }
    last = tds_push(s, uint32_t(ms() * 1000), k ? 0 : refs, f.data(), f.size());
  }
  const auto st = tds_get_stats(s);
  line = nullptr;
  v.reset();
  tds_close(s);
  std::lock_guard<std::mutex> l(g_m);
  std::vector<double> late, gaps;
  for (size_t i = 1; i < g_shown.size(); i++) if (g_shown[i].at > from + 4000) late.push_back(g_shown[i].late), gaps.push_back(g_shown[i].at - g_shown[i - 1].at);
  if (late.size() < 10) return {double(late.size()), 1e9, 1e9, 1e9, st.restarts, st.rate / 1e6, asked};
  std::sort(late.begin(), late.end()), std::sort(gaps.begin(), gaps.end());
  return {double(late.size()) / (secs - 4), late[late.size() / 2], late.back(), gaps[gaps.size() * 99 / 100], st.restarts, st.rate / 1e6, asked};
}

int main() {
  bool bad = false;
  const auto check = [&](const char *name, const Result &r, bool ok) {
    printf("%-38s %6.1f shown, %6.1f ms, worst %7.1f, 1%% of gaps over %6.1f ms, %llu new starts, %.0f Mb/s, %d asked\n", name, r.shown, r.mid, r.worst, r.uneven, static_cast<unsigned long long>(r.restarts), r.mbps, r.asked);
    if (!ok) puts("  that's wrong"), bad = true;
  };
  Result r = run(120, 4, 10, true);
  check("120, a quick decoder", r, r.shown > 110 && r.mid < 12 && r.restarts <= 1 && r.asked == 0 && g_mtk);
  r = run(120, 13, 12, true);
  check("120, a decoder of 75", r, r.shown > 55 && r.mid < 25 && r.restarts <= 2 && r.asked >= 1 && r.uneven < 30);
  r = run(60, 24, 12, true);
  check("60, a decoder of 40", r, r.shown > 27 && r.mid < 40 && r.restarts <= 2 && r.asked >= 1);
  r = run(120, 13, 12, false); // an older TwinDesk shares: it can't slow down, and must not fall behind without end either
  check("120, a decoder of 75, an older sharer", r, r.shown > 30 && r.worst < 700);
  puts(bad ? "FAILED" : "androidview: all well");
  return bad;
}
