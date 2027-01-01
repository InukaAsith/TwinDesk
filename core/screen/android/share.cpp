// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This phone's own screen over TdStream: what android/…/Mirror.kt asks before it encodes, and sends after. Each picture holds scrcpy's
// packets (engine/packets.h), a key frame the size and the decoder's setup before them, so any key frame can be the first.
#include "../gate.h"
#include "../here.h"
#include <chrono>
#include <condition_variable>
#include <deque>
#include <jni.h>
#include <memory>
#include <mutex>
#include <vector>

namespace td {
namespace {

// What the computer says on the line, until shareHeard takes it.
struct Ears {
  std::mutex m;
  std::condition_variable some;
  std::deque<std::vector<uint8_t>> said;
  static void message(void *ctx, const uint8_t *d, size_t n) {
    auto *e = static_cast<Ears *>(ctx);
    {
      std::lock_guard<std::mutex> l(e->m);
      if (e->said.size() < 4096) e->said.emplace_back(d, d + n); // more: nobody listens, and the connection has them too
    }
    e->some.notify_one();
  }
};
struct PhoneSharer {
  PhoneSharer(tds *t, std::unique_ptr<Ears> e) : ears(std::move(e)), line(t), gate([t] { To to(t); to.strict = true; return to; }()) { tds_strict(t), tds_here(t, here().c_str()); }
  ~PhoneSharer() { tds_close(line); }
  PhoneSharer(const PhoneSharer &) = delete;
  const std::unique_ptr<Ears> ears; // tds_close ends its callbacks first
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
  auto ears = std::make_unique<td::Ears>();
  tds_callbacks cb{};
  cb.ctx = ears.get(), cb.message = td::Ears::message;
  tds *t = tds_open(1, k, 0, fps, start, least, most, cb);
  return t ? reinterpret_cast<jlong>(new td::PhoneSharer(t, std::move(ears))) : 0;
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
extern "C" JNIEXPORT jbyteArray JNICALL Java_com_twindesk_android_TdNative_shareHeard(JNIEnv *env, jobject, jlong h, jint ms) {
  td::Ears &e = *td::sharer(h)->ears;
  std::vector<uint8_t> b;
  {
    std::unique_lock<std::mutex> l(e.m);
    if (!e.some.wait_for(l, std::chrono::milliseconds(ms), [&] { return !e.said.empty(); })) return nullptr;
    b = std::move(e.said.front()), e.said.pop_front();
  }
  const jbyteArray out = env->NewByteArray(jsize(b.size()));
  if (out) env->SetByteArrayRegion(out, 0, jsize(b.size()), reinterpret_cast<const jbyte *>(b.data()));
  return out;
}
extern "C" JNIEXPORT void JNICALL Java_com_twindesk_android_TdNative_shareClose(JNIEnv *, jobject, jlong h) { delete td::sharer(h); }
