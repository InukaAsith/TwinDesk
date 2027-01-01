// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phoneshow.h"
#include "crypto.h"
#include <future>

namespace td {
namespace {
Scrcpy::Hooks hooks(PhoneViews::ShowHooks h, ShowTo to, std::vector<std::string> relays, std::function<bool()> opus) {
  Scrcpy::Hooks s;
  s.size = std::move(h.size), s.closed = std::move(h.closed), s.video = std::move(to.video), s.audio = std::move(to.audio), s.log = std::move(to.log), s.line = std::move(to.line), s.relays = std::move(relays);
  s.take = std::move(to.take), s.sound = std::move(to.sound), s.host = std::move(to.host);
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

// ---- on a thread of their own ----

ShowThread::ShowThread(Loop &main, Make adb) : main_(main), make_(std::move(adb)) {
  std::promise<Loop *> ready;
  auto its = ready.get_future();
  thread_ = std::thread([&ready] {
    Loop l;
    ready.set_value(&l);
    l.run();
  });
  its_ = its.get();
}
ShowThread::~ShowThread() {
  post([this] { adb_.reset(), its_->stop(); }); // after all it was told before
  thread_.join();
}
Adb &ShowThread::adb() {
  if (!adb_) adb_ = make_(*its_);
  return *adb_;
}

AwayShow::AwayShow(ShowThread &on, const PhoneViews::Want &want, PhoneViews::ShowHooks h, std::function<ShowTo(std::function<bool()>)> to, std::vector<std::string> relays) : on_(on) {
  me_->h = std::move(h);
  on.post([&on, want, to = std::move(to), relays = std::move(relays), theirs = far_, ours = std::weak_ptr<Near>(me_)] {
    const auto up = [&main = on.main(), ours](std::function<void(Near &)> fn) {
      main.post([ours, fn = std::move(fn)] { if (const auto n = ours.lock()) fn(*n); });
    };
    const std::weak_ptr<Far> its = theirs;
    ShowTo t = to([its] { const auto f = its.lock(); return f && f->s && f->s->opus(); });
    t.line = [up](const std::string &l) {
      up([l](Near &n) {
        n.lines.push_back(l);
        if (n.lines.size() > 50) n.lines.erase(n.lines.begin());
      });
    };
    t.video = [its, up, out = std::move(t.video)](Scrcpy::Frame &&f) {
      const auto a = its.lock();
      if (!a) return;
      if (!f.config && !std::exchange(a->pictured, true)) up([](Near &n) { n.pictured = true; });
      if (!a->sizes) return out(std::move(f));
      a->held.push_back([out, f = std::make_shared<Scrcpy::Frame>(std::move(f))] { out(std::move(*f)); });
    };
    PhoneViews::ShowHooks s;
    s.size = [&on, its, ours](uint32_t w, uint32_t t) {
      if (const auto a = its.lock()) a->sizes++;
      on.main().post([&on, its, ours, w, t] {
        const auto n = ours.lock();
        if (!n) return;
        if (!n->closed && n->h.size) n->h.size(w, t);
        on.post([its] {
          const auto a = its.lock();
          if (a && !--a->sizes) for (const auto &fn : std::exchange(a->held, {})) fn();
        });
      });
    };
    s.closed = [up](const Scrcpy::Why &w) { up([w](Near &n) { if (!std::exchange(n.closed, true) && n.h.closed) n.h.closed(w); }); };
    s.noOpus = [up] { up([](Near &n) { if (!n.closed && n.h.noOpus) n.h.noOpus(); }); };
    theirs->s = std::make_unique<ScrcpyShow>(on.loop(), on.adb(), want, std::move(s), std::move(t), relays);
    up([id = theirs->s->id()](Near &n) { n.id = id; });
  });
}
AwayShow::~AwayShow() {
  on_.post([theirs = far_] { theirs->s.reset(); });
}
void AwayShow::start(std::function<void(const Scrcpy::Why *)> done) {
  me_->done = std::move(done);
  if (me_->closed) return ended();
  on_.post([&main = on_.main(), theirs = far_, ours = std::weak_ptr<Near>(me_)] {
    theirs->s->start([&main, ours](const Scrcpy::Why *e) {
      main.post([ours, why = e ? std::make_optional(*e) : std::nullopt] {
        const auto n = ours.lock();
        if (const auto fn = n ? std::exchange(n->done, nullptr) : nullptr) fn(why ? &*why : nullptr);
      });
    });
  });
}
void AwayShow::stop() {
  if (std::exchange(me_->closed, true)) return;
  on_.post([theirs = far_] { if (theirs->s) theirs->s->stop(); });
  if (me_->done) ended();
  if (const auto fn = me_->h.closed) fn(Scrcpy::Why{"stopped", "stopped", Json({})});
}
void AwayShow::ended() { // it was still starting
  on_.main().post([done = std::exchange(me_->done, nullptr)] {
    const Scrcpy::Why why{"stopped", "stopped", Json({})};
    done(&why);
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
