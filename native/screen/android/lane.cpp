// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The sound lane on Android (../soundlane.h): a computer's sound here, on the phone's own low-latency path, and this phone's sound there.
// android/…/SoundLane.kt opens, asks and closes.
#include "../screensound.h"
#include "../soundlane.h"
#include <jni.h>
#include <memory>

namespace td {
namespace {

struct Lane {
  // A computer's: played as it comes.
  Lane(const SoundLane::Key &key, int ms, double hold) : in(std::make_unique<ScreenSoundIn>()) {
    in->hold(hold);
    line = std::make_unique<SoundLane>(key, [this](int64_t time, const uint8_t *b, size_t n) { in->push(time, b, n); }, ms);
  }
  // This phone's.
  explicit Lane(const SoundLane::Key &key) : line(std::make_unique<SoundLane>(key)), enc(std::make_unique<SoundEncoder>(kLaneMs, [this](int64_t, const uint8_t *b, size_t n) { line->send(b, n); })) {}
  std::unique_ptr<ScreenSoundIn> in;
  std::unique_ptr<SoundLane> line; // its thread uses `in`: ended first
  std::unique_ptr<SoundEncoder> enc;
  std::vector<float> floats;
};
Lane *lane(jlong h) { return reinterpret_cast<Lane *>(h); }
bool key(JNIEnv *env, jbyteArray from, SoundLane::Key &k) {
  if (env->GetArrayLength(from) != jsize(k.size())) return false;
  env->GetByteArrayRegion(from, 0, jsize(k.size()), reinterpret_cast<jbyte *>(k.data()));
  return true;
}

} // namespace
} // namespace td

extern "C" JNIEXPORT jlong JNICALL Java_com_twindesk_android_TdNative_laneHear(JNIEnv *env, jobject, jbyteArray key, jint ms, jint hold) {
  td::SoundLane::Key k;
  if (!td::key(env, key, k) || ms < 2 || ms > 60) return 0;
  auto l = std::make_unique<td::Lane>(k, ms, hold);
  return l->line->ok() ? reinterpret_cast<jlong>(l.release()) : 0;
}
extern "C" JNIEXPORT jlong JNICALL Java_com_twindesk_android_TdNative_laneSay(JNIEnv *env, jobject, jbyteArray key) {
  td::SoundLane::Key k;
  if (!td::key(env, key, k)) return 0;
  auto l = std::make_unique<td::Lane>(k);
  return l->line->ok() ? reinterpret_cast<jlong>(l.release()) : 0;
}
extern "C" JNIEXPORT jint JNICALL Java_com_twindesk_android_TdNative_lanePort(JNIEnv *, jobject, jlong h) { return td::lane(h)->line->port(); }
extern "C" JNIEXPORT jboolean JNICALL Java_com_twindesk_android_TdNative_laneTo(JNIEnv *env, jobject, jlong h, jstring ip, jint port) {
  const char *a = env->GetStringUTFChars(ip, nullptr);
  const bool ok = a && port > 0 && port < 65536 && td::lane(h)->line->to(a, uint16_t(port));
  if (a) env->ReleaseStringUTFChars(ip, a);
  return ok;
}
// 48 kHz stereo, 16 bits. One thread.
extern "C" JNIEXPORT void JNICALL Java_com_twindesk_android_TdNative_lanePush(JNIEnv *env, jobject, jlong h, jobject data, jint bytes) {
  td::Lane *const l = td::lane(h);
  const auto *d = static_cast<const int16_t *>(env->GetDirectBufferAddress(data));
  if (!d || !l->enc || bytes < 4 || bytes > env->GetDirectBufferCapacity(data)) return;
  const size_t frames = size_t(bytes) / 4;
  l->floats.resize(frames * 2);
  for (size_t k = 0; k < frames * 2; k++) l->floats[k] = float(d[k]) / 32768.f;
  l->enc->push(l->floats.data(), frames, td::soundClock());
}
// ms since the other side was heard (-1: never), packets that came. Every second or so: what was lost is told, and the bitrate follows the line.
extern "C" JNIEXPORT void JNICALL Java_com_twindesk_android_TdNative_laneStats(JNIEnv *env, jobject, jlong h, jlongArray out) {
  td::Lane *const l = td::lane(h);
  const uint64_t heard = l->line->heard();
  if (l->enc) l->enc->bitrate(l->line->bits());
  else l->line->tell();
  const jlong x[2] = {heard == UINT64_MAX ? -1 : jlong(heard), jlong(l->line->packets)};
  env->SetLongArrayRegion(out, 0, 2, x);
}
extern "C" JNIEXPORT void JNICALL Java_com_twindesk_android_TdNative_laneClose(JNIEnv *, jobject, jlong h) { delete td::lane(h); }
