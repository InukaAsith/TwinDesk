// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This phone's own screen over TdStream: what android/…/Mirror.kt asks before it encodes, and sends after. Each picture holds scrcpy's
// packets (engine/packets.h), a key frame the size and the decoder's setup before them, so any key frame can be the first.
#include "../gate.h"
#include "../here.h"
#include <jni.h>
#include <memory>
#include <vector>

namespace td {
namespace {

struct PhoneSharer {
  explicit PhoneSharer(tds *t) : line(t), gate([t] { To to(t); to.strict = true; return to; }()) { tds_strict(t), tds_here(t, here().c_str()); }
  ~PhoneSharer() { tds_close(line); }
  PhoneSharer(const PhoneSharer &) = delete;
  tds *const line;
  Gate gate;
};
PhoneSharer *sharer(jlong h) { return reinterpret_cast<PhoneSharer *>(h); }

} // namespace
} // namespace td

extern "C" JNIEXPORT jlong JNICALL Java_com_twindesk_android_TdNative_shareOpen(JNIEnv *env, jobject, jbyteArray key, jint fps, jint start, jint least, jint most) {
  uint8_t k[32];
  if (env->GetArrayLength(key) != 32) return 0;
  env->GetByteArrayRegion(key, 0, 32, reinterpret_cast<jbyte *>(k));
  tds *t = tds_open(1, k, 0, fps, start, least, most, {});
  return t ? reinterpret_cast<jlong>(new td::PhoneSharer(t)) : 0;
}
extern "C" JNIEXPORT jint JNICALL Java_com_twindesk_android_TdNative_sharePort(JNIEnv *, jobject, jlong h) { return tds_port(td::sharer(h)->line); }
extern "C" JNIEXPORT jint JNICALL Java_com_twindesk_android_TdNative_shareNext(JNIEnv *, jobject, jlong h) {
  size_t bytes = 0;
  bool key = false;
  // Nobody there yet: the first picture is made when there is, and so is a key frame that's seen.
  if (tds_get_stats(td::sharer(h)->line).heard_ms > 3000) return 0;
  return !td::sharer(h)->gate.ask(bytes, key) ? 0 : key ? 2 : 1;
}
extern "C" JNIEXPORT void JNICALL Java_com_twindesk_android_TdNative_sharePush(JNIEnv *env, jobject, jlong h, jlong us, jboolean key, jbyteArray head, jobject data, jint from, jint size) {
  const auto *d = static_cast<const uint8_t *>(env->GetDirectBufferAddress(data));
  const jsize n = env->GetArrayLength(head);
  if (!d || from < 0 || size <= 0 || from > env->GetDirectBufferCapacity(data) - size) return;
  std::vector<uint8_t> all(size_t(n) + size_t(size));
  env->GetByteArrayRegion(head, 0, n, reinterpret_cast<jbyte *>(all.data()));
  std::copy(d + from, d + from + size, all.begin() + n);
  td::sharer(h)->gate.push(uint64_t(us), key, all.data(), all.size());
}
// bits a second, ms since the other side was heard (-1: never)
extern "C" JNIEXPORT void JNICALL Java_com_twindesk_android_TdNative_shareStats(JNIEnv *env, jobject, jlong h, jlongArray out) {
  const tds_stats s = tds_get_stats(td::sharer(h)->line);
  const jlong x[2] = {jlong(s.rate), s.heard_ms == UINT64_MAX ? -1 : jlong(s.heard_ms)};
  env->SetLongArrayRegion(out, 0, 2, x);
}
extern "C" JNIEXPORT void JNICALL Java_com_twindesk_android_TdNative_shareClose(JNIEnv *, jobject, jlong h) { delete td::sharer(h); }
