// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "nativescreen.h"
#include "js.h"
#include <algorithm>
#include <cmath>

namespace td {

namespace {
constexpr int kStart = 120000; // how long Start on the phone may take
constexpr size_t kFrame = 8u << 20;
constexpr int kNotification = 83; // the keycode

double num(const Json &v) {
  const double d = v.kind() == Json::Number ? v.num() : 0;
  return d > 0 && d < 100000 ? std::floor(d + 0.5) : 0;
}
bool phone(const std::string &os) { return os == "android" || os == "ios"; }
uint64_t big(const std::string &b, size_t at, int n) {
  uint64_t v = 0;
  for (int k = 0; k < n; k++) v = v << 8 | uint8_t(b[at + k]);
  return v;
}
} // namespace

NativeScreen *NativeScreens::find(const std::string &secret) const {
  for (NativeScreen *s : live_) if (s->secret() == secret && !s->closed()) return s;
  return nullptr;
}
void NativeScreens::state(const Json &m) { // the one it's for, or the newest
  NativeScreen *s = m["key"].kind() == Json::String ? find(m["key"].s()) : nullptr;
  if (!s && !live_.empty()) s = live_.back();
  if (s) s->state(m);
}
void NativeScreens::closeAll(const std::string &why) {
  for (NativeScreen *s : std::list<NativeScreen *>(live_))
    if (std::find(live_.begin(), live_.end(), s) != live_.end()) s->close({why, "", Json()});
}

NativeScreen::NativeScreen(Clock &clock, NativeScreens &all, Options o, Hooks h, std::string secret)
    : clock_(clock), all_(all), o_(o), h_(std::move(h)), secret_(std::move(secret)), input_(clock, [this](const Json &m) { h_.send(m); }) {}
NativeScreen::~NativeScreen() {
  all_.live_.remove(this);
  if (timer_) clock_.cancel(timer_);
  if (drop_) drop_();
}

void NativeScreen::start(std::function<void(const Scrcpy::Why *)> done) {
  const auto refuse = [&](const char *key) {
    const Scrcpy::Why w{key, key, Json()};
    done(&w);
  };
  const std::optional<Peer> c = h_.peer();
  if (!c || !phone(c->os)) return refuse("the connection closed");
  if (c->ble) return refuse("Screens need Wi-Fi: the phone is connected through Bluetooth");
  all_.live_.push_back(this);
  Json m{{"t", "phone.mirror.want"}, {"on", true}, {"key", secret_}, {"maxSize", o_.maxSize}, {"bitrate", o_.videoBitRate ? o_.videoBitRate : 8000000}, {"fps", o_.maxFps ? o_.maxFps : 60}};
  if (c->os == "ios" && h_.airplay) {
    const auto [name, off] = h_.airplay();
    if (!name.empty()) m.set("airplay", js::cut(name, 100));
    if (!name.empty() && off) m.set("airplayOff", true);
  }
  done_ = std::move(done);
  timer_ = clock_.after(kStart, [this] { timer_ = 0, fail("Start wasn’t tapped on the phone"); });
  h_.send(m);
}

void NativeScreen::fail(const std::string &key) {
  const Scrcpy::Why w{key, key, Json()};
  const auto done = std::exchange(done_, nullptr);
  const std::weak_ptr<bool> alive = alive_;
  close(w);
  if (done && !alive.expired()) done(&w);
}

void NativeScreen::state(const Json &m) {
  if (closed_) return;
  if (num(m["sw"]) > 0 && num(m["sh"]) > 0) screenW_ = num(m["sw"]), screenH_ = num(m["sh"]);
  const bool on = js::truthy(m["on"]);
  const std::weak_ptr<bool> alive = alive_;
  if (js::truthy(m["waiting"])) h_.waiting();
  if (alive.expired() || closed_) return;
  if (js::truthy(m["airplay"]) && !on) return fail("Mirroring over AirPlay instead");
  if (!m["error"].s().empty() && !on) return fail(js::cut(m["error"].s(), 200));
  if (on) {
    on_ = true;
    if (timer_) clock_.cancel(std::exchange(timer_, 0));
    if (const auto done = std::exchange(done_, nullptr)) done(nullptr);
  } else if (on_) close({"stopped", "", Json()});
}

void NativeScreen::stop() {
  if (!closed_) {
    const auto c = h_.peer();
    if (c && phone(c->os)) h_.send(Json{{"t", "phone.mirror.want"}, {"on", false}, {"key", secret_}});
  }
  close({"stopped", "", Json()});
  if (done_) clock_.after(0, [done = std::exchange(done_, nullptr)] {}); // never answered then; it may be all that keeps this
}

void NativeScreen::close(const Scrcpy::Why &w) {
  if (std::exchange(closed_, true)) return;
  all_.live_.remove(this);
  if (timer_) clock_.cancel(std::exchange(timer_, 0));
  stream_ = 0;
  if (const auto drop = std::exchange(drop_, nullptr)) drop();
  h_.closed(w);
}

// ---- the picture: scrcpy's packets ----

int NativeScreen::stream(std::function<void()> drop) {
  if (const auto old = std::exchange(drop_, std::move(drop))) old();
  buf_.clear(), head_ = false;
  return stream_ = ++streams_;
}

bool NativeScreen::feed(int stream, std::string_view b) {
  const std::weak_ptr<bool> alive = alive_;
  if (closed_ || stream != stream_) return false;
  size_t at = 0; // a frame's bytes are copied once: straight to where they stay
  const auto fill = [&](size_t n) {
    const size_t k = std::min(n - buf_.size(), b.size() - at);
    buf_.append(b.substr(at, k)), at += k;
    return buf_.size() == n;
  };
  for (;;) {
    if (!head_) {
      if (!fill(12)) return true;
      const std::string h = std::exchange(buf_, {});
      if (uint8_t(h[0]) & 0x80) {
        const uint32_t w = uint32_t(big(h, 4, 4)), t = uint32_t(big(h, 8, 4));
        if (w && t && w < 16384 && t < 16384) width_ = w, height_ = t, h_.size(w, t);
      } else {
        want_ = big(h, 8, 4), flags_ = big(h, 0, 8);
        if (want_ > kFrame) return stream_ = 0, drop_ = nullptr, false;
        head_ = true;
      }
    } else {
      if (!fill(want_)) return true;
      head_ = false;
      Scrcpy::Frame f;
      f.config = flags_ >> 62 & 1, f.key = flags_ >> 61 & 1, f.pts = int64_t(flags_ & ((uint64_t(1) << 61) - 1)), f.data = std::exchange(buf_, {});
      h_.video(std::move(f));
    }
    if (alive.expired() || closed_ || stream != stream_) return false;
  }
}

// ---- input ----

NativeScreen::At NativeScreen::at(double x, double y, double w, double h) const {
  const double sw = screenW_ ? screenW_ : width_ ? width_ : w, sh = screenH_ ? screenH_ : height_ ? height_ : h;
  return {x * sw / std::max(1.0, w), y * sh / std::max(1.0, h), sw, sh};
}
void NativeScreen::touch(int action, int64_t pointer, double x, double y, double w, double h, double, int, int) {
  if (pointer > 0) return; // a second finger (pinch): Accessibility plays one
  mouse(action, x, y, w, h, 1, action == android::Up ? 0 : 1);
}
void NativeScreen::mouse(int action, double x, double y, double w, double h, int, int buttons) {
  if (action == android::HoverMove || action == android::HoverExit) return;
  const At p = at(x, y, w, h);
  input_.mouse(action, p.x, p.y, p.w, p.h, action == android::Move ? 0 : 1, buttons);
}
void NativeScreen::scroll(double x, double y, double w, double h, double hs, double vs, int) {
  const At p = at(x, y, w, h);
  input_.scroll(p.x, p.y, p.w, p.h, hs, vs);
}
void NativeScreen::simple(Scrcpy::Simple what) {
  if (what == Scrcpy::ResetVideo) h_.send(Json{{"t", "phone.mirror.want"}, {"on", true}, {"key", secret_}, {"sync", true}});
  else if (what == Scrcpy::ExpandNotifications) tap(kNotification);
}

} // namespace td
