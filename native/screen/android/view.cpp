// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A computer's screen on Android: TdStream -> the phone's own decoder -> a Surface, with no Java on the way.
// android/…/TdPicture.kt opens, asks and closes; ../picture.h is what a frame holds.
#include "../picture.h"
#include "../screensound.h"
#include "tdstream.h"
#include <android/native_window_jni.h>
#include <media/NdkMediaCodec.h>
#include <atomic>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

namespace td {
namespace {

constexpr int64_t kRoom = 8000, kWait = 10000; // µs: for the decoder to take a frame, and to give one

class AndroidView {
public:
  ~AndroidView() {
    if (tds_) tds_close(tds_); // after it no callback runs
    std::lock_guard<std::mutex> l(m_);
    shut();
    if (win_) ANativeWindow_release(win_);
  }

  bool join(const uint8_t *key, const char *ip, uint16_t port) {
    tds_callbacks cb{};
    cb.ctx = this;
    cb.frame = [](void *c, uint32_t, uint32_t, uint32_t, const uint8_t *d, size_t n) {
      auto *v = static_cast<AndroidView *>(c);
      if (v->frame(d, n)) return;
      v->refused++;
      if (tds *t = v->rx_) tds_key(t);
    };
    cb.sound = [](void *c, uint32_t n, const uint8_t *d, size_t len) {
      auto *v = static_cast<AndroidView *>(c);
      v->sounds++;
      if (v->loud_) v->sound_.push(int64_t(n) * kScreenSoundMs * kSoundRate / 1000, d, len);
    };
    tds_ = tds_open(0, key, 0, 0, 0, 0, 0, cb);
    rx_ = tds_;
    return tds_ && tds_peer(tds_, ip, port);
  }
  uint16_t port() const { return tds_port(tds_); }
  tds_stats line() const { return tds_get_stats(tds_); }

  // The page's Sound: not even the speaker is opened while it's off.
  void sound(bool on) {
    loud_ = on;
    if (!on) sound_.end();
  }

  // Where to draw; null while there's none (the app is away). Its own one is held until this returns.
  void surface(ANativeWindow *w) {
    {
      std::lock_guard<std::mutex> l(m_);
      shut();
      if (win_) ANativeWindow_release(win_);
      win_ = w;
      need_ = true;
    }
    if (w && tds_) tds_key(tds_);
  }

  uint32_t loudest() { return uint32_t(sound_.peak() * 1000); }

  std::atomic<uint32_t> size{0}; // of the newest picture shown: width << 16 | height
  std::atomic<uint64_t> pictures{0}, refused{0}, bytes{0}, sounds{0};

private:
  // On TdStream's thread. False: a key frame is needed.
  bool frame(const uint8_t *data, size_t len) {
    Picture p;
    if (!read(data, len, p)) return false;
    bytes += len;
    std::lock_guard<std::mutex> l(m_);
    if (!win_) return need_ = true; // nobody looks: the Surface asks for a key frame when it's there
    if (broken_) shut(), need_ = true;
    if (!p.key && need_) return false;
    if (p.key && !open(p)) return !(need_ = true);
    const ssize_t i = codec_ ? AMediaCodec_dequeueInputBuffer(codec_, kRoom) : -1;
    size_t room = 0;
    uint8_t *to = i >= 0 ? AMediaCodec_getInputBuffer(codec_, size_t(i), &room) : nullptr;
    if (!to || room < p.len) {
      if (i >= 0) AMediaCodec_queueInputBuffer(codec_, size_t(i), 0, 0, 0, 0);
      return !(need_ = true);
    }
    memcpy(to, p.data, p.len);
    if (AMediaCodec_queueInputBuffer(codec_, size_t(i), 0, p.len, ++at_, 0) != AMEDIA_OK) return !(need_ = true);
    need_ = false;
    return true;
  }

  // The decoder for this key frame: the one there is, unless the picture is another kind or size.
  bool open(const Picture &p) {
    std::string sets;
    std::string first, rest;
    for (const Nal &n : nals(p.data, p.len)) {
      const int t = nalType(p.codec, n);
      if (!isParameter(p.codec, t)) continue;
      const std::string nal = std::string("\0\0\0\1", 4) + std::string(reinterpret_cast<const char *>(n.data), n.len);
      sets += nal;
      (p.codec == H264 && t == 8 ? rest : first) += nal;
    }
    if (codec_ && sets == sets_ && p.codec == kind_) return true;
    shut();
    if (first.empty()) return false;
    for (const bool quick : {true, false}) { // a decoder may refuse what it doesn't know
      codec_ = AMediaCodec_createDecoderByType(p.codec == H265 ? "video/hevc" : "video/avc");
      if (!codec_) return false;
      AMediaFormat *f = AMediaFormat_new();
      AMediaFormat_setString(f, AMEDIAFORMAT_KEY_MIME, p.codec == H265 ? "video/hevc" : "video/avc");
      AMediaFormat_setInt32(f, AMEDIAFORMAT_KEY_WIDTH, p.w);
      AMediaFormat_setInt32(f, AMEDIAFORMAT_KEY_HEIGHT, p.h);
      AMediaFormat_setBuffer(f, "csd-0", first.data(), first.size());
      if (!rest.empty()) AMediaFormat_setBuffer(f, "csd-1", rest.data(), rest.size());
      if (quick) {
        AMediaFormat_setInt32(f, "low-latency", 1); // Android 11: no picture held back
        AMediaFormat_setInt32(f, "priority", 0);    // now, not when there's time
      }
      const bool ok = AMediaCodec_configure(codec_, f, win_, nullptr, 0) == AMEDIA_OK && AMediaCodec_start(codec_) == AMEDIA_OK;
      AMediaFormat_delete(f);
      if (ok) break;
      AMediaCodec_delete(codec_);
      codec_ = nullptr;
    }
    if (!codec_) return false;
    sets_ = sets, kind_ = p.codec, stop_ = false;
    out_ = std::thread([this, c = codec_, now = uint32_t(p.w) << 16 | p.h] { show(c, now); });
    return true;
  }

  void shut() { // m_ is held; show() never takes it
    stop_ = true;
    if (out_.joinable()) out_.join();
    if (codec_) AMediaCodec_stop(codec_), AMediaCodec_delete(codec_);
    codec_ = nullptr, broken_ = false;
    sets_.clear();
  }

  // The decoder's pictures onto the Surface as they come, the newest only.
  void show(AMediaCodec *c, uint32_t now) {
    while (!stop_) {
      AMediaCodecBufferInfo info;
      ssize_t i = AMediaCodec_dequeueOutputBuffer(c, &info, kWait), next = i;
      while (i >= 0 && (next = AMediaCodec_dequeueOutputBuffer(c, &info, 0)) >= 0) AMediaCodec_releaseOutputBuffer(c, size_t(i), false), pictures++, i = next;
      if (i >= 0) {
        AMediaCodec_releaseOutputBuffer(c, size_t(i), true);
        pictures++;
        size = now;
      }
      if (next < AMEDIACODEC_INFO_OUTPUT_BUFFERS_CHANGED) return void(broken_ = true); // an error, not one of the three words
    }
  }

  ScreenSoundIn sound_;
  std::atomic<bool> loud_{false};
  tds *tds_ = nullptr;
  std::atomic<tds *> rx_{nullptr};
  std::mutex m_;
  ANativeWindow *win_ = nullptr;
  AMediaCodec *codec_ = nullptr;
  std::string sets_;
  uint8_t kind_ = 0;
  uint64_t at_ = 0;
  bool need_ = true;
  std::atomic<bool> stop_{false}, broken_{false};
  std::thread out_;
};

AndroidView *of(jlong h) { return reinterpret_cast<AndroidView *>(h); }

} // namespace
} // namespace td


extern "C" JNIEXPORT jlong JNICALL Java_com_twindesk_android_TdNative_open(JNIEnv *env, jobject, jbyteArray key, jstring ip, jint port) {
  uint8_t k[32];
  if (env->GetArrayLength(key) != 32) return 0;
  env->GetByteArrayRegion(key, 0, 32, reinterpret_cast<jbyte *>(k));
  auto v = std::make_unique<td::AndroidView>();
  const char *a = env->GetStringUTFChars(ip, nullptr);
  const bool ok = a && v->join(k, a, uint16_t(port));
  if (a) env->ReleaseStringUTFChars(ip, a);
  return ok ? reinterpret_cast<jlong>(v.release()) : 0;
}
extern "C" JNIEXPORT jint JNICALL Java_com_twindesk_android_TdNative_port(JNIEnv *, jobject, jlong h) { return td::of(h)->port(); }
extern "C" JNIEXPORT void JNICALL Java_com_twindesk_android_TdNative_surface(JNIEnv *env, jobject, jlong h, jobject s) { td::of(h)->surface(s ? ANativeWindow_fromSurface(env, s) : nullptr); }
extern "C" JNIEXPORT void JNICALL Java_com_twindesk_android_TdNative_sound(JNIEnv *, jobject, jlong h, jboolean on) { td::of(h)->sound(on); }
// heard (ms ago, -1: never), width, height, pictures, refused, bytes, packets of sound, how loud it was played since the last time (0 to 1000)
extern "C" JNIEXPORT void JNICALL Java_com_twindesk_android_TdNative_stats(JNIEnv *env, jobject, jlong h, jlongArray out) {
  auto *v = td::of(h);
  const uint64_t heard = v->line().heard_ms;
  const uint32_t s = v->size;
  const jlong x[8] = {heard == UINT64_MAX ? -1 : jlong(heard), jlong(s >> 16), jlong(s & 0xffff), jlong(v->pictures), jlong(v->refused), jlong(v->bytes), jlong(v->sounds), jlong(v->loudest())};
  env->SetLongArrayRegion(out, 0, 8, x);
}
extern "C" JNIEXPORT void JNICALL Java_com_twindesk_android_TdNative_close(JNIEnv *, jobject, jlong h) { delete td::of(h); }
