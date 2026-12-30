// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phoneshow.h"
#include "crypto.h"

namespace td {
namespace {
Scrcpy::Hooks hooks(PhoneViews::ShowHooks h, ShowTo to, std::vector<std::string> relays, std::function<bool()> opus) {
  Scrcpy::Hooks s;
  s.size = std::move(h.size), s.closed = std::move(h.closed), s.video = std::move(to.video), s.audio = std::move(to.audio), s.log = std::move(to.log), s.relays = std::move(relays);
  s.audioCodec = [codec = std::move(to.audioCodec), raw = std::move(h.noOpus), opus = std::move(opus)](uint32_t c) {
    if (codec) codec(c);
    if (c <= 1 && opus() && raw) raw();
  };
  return s;
}
NativeScreen::Options options(const Json &o) {
  NativeScreen::Options n;
  n.maxSize = o["maxSize"].i(), n.videoBitRate = o["videoBitRate"].i(), n.maxFps = o["maxFps"].i(), n.audio = o["audio"].yes();
  return n;
}
NativeScreen::Hooks hooks(PhoneViews::ShowHooks its, ShowTo to, NativeScreen::Hooks h) {
  h.size = std::move(its.size), h.closed = std::move(its.closed), h.waiting = std::move(its.waiting), h.video = std::move(to.video);
  return h;
}
} // namespace

ScrcpyShow::ScrcpyShow(Loop &loop, Adb &adb, const PhoneViews::Want &want, PhoneViews::ShowHooks h, ShowTo to, std::vector<std::string> relays)
    : loop_(loop), s_(loop, adb, want.serial, Scrcpy::options(want.options), hooks(std::move(h), std::move(to), std::move(relays), [this] { return s_.opus(); })) {}

void ScrcpyShow::start(std::function<void(const Scrcpy::Why *)> done) {
  s_.start([&loop = loop_, done = std::move(done)](const Scrcpy::Why *e) {
    loop.post([done] {}); // it may be all that keeps this session, which is still in this
    done(e);
  });
}

NativeShow::NativeShow(Clock &clock, NativeScreens &all, const PhoneViews::Want &want, PhoneViews::ShowHooks its, ShowTo to, NativeScreen::Hooks h)
    : clock_(clock), s_(clock, all, options(want.options), hooks(std::move(its), std::move(to), std::move(h)), randomHex(16)) {}

void NativeShow::start(std::function<void(const Scrcpy::Why *)> done) {
  s_.start([this, done = std::move(done)](const Scrcpy::Why *e) { // maybe inside the call
    clock_.after(0, [done, why = e ? std::make_optional(*e) : std::nullopt] { done(why ? &*why : nullptr); });
  });
}

} // namespace td
