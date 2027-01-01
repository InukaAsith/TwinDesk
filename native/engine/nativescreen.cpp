// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "nativescreen.h"
#include "js.h"
#include <algorithm>
#include <cmath>

namespace td {

namespace {
constexpr int kStart = 120000; // how long Start on the phone may take
constexpr int kNotification = 83; // the keycode

double num(const Json &v) {
  const double d = v.kind() == Json::Number ? v.num() : 0;
  return d > 0 && d < 100000 ? std::floor(d + 0.5) : 0;
}
bool phone(const std::string &os) { return os == "android" || os == "ios"; }
} // namespace

Mirrored *NativeScreens::find(const std::string &secret) const {
  for (Mirrored *s : live_) if (s->secret_ == secret && !s->closed_) return s;
  return nullptr;
}
void NativeScreens::state(const Json &m) { // the one it's for, or the newest
  Mirrored *s = m["key"].kind() == Json::String ? find(m["key"].s()) : nullptr;
  if (!s && !live_.empty()) s = live_.back();
  if (s) s->state(m);
}
void NativeScreens::closeAll(const std::string &why) {
  for (Mirrored *s : std::list<Mirrored *>(live_))
    if (std::find(live_.begin(), live_.end(), s) != live_.end()) s->shut({why, "", Json()});
}

NativeScreen::NativeScreen(Clock &clock, NativeScreens &all, Options o, Hooks h, std::string secret)
    : Mirrored(all, std::move(secret)), clock_(clock), o_(o), h_(std::move(h)), input_(clock, [this](const Json &m) { tell(m); }) {}
NativeScreen::~NativeScreen() {
  if (timer_) clock_.cancel(timer_);
}

void NativeScreen::start(std::function<void(const Scrcpy::Why *)> done) {
  const auto refuse = [&](const char *key) {
    const Scrcpy::Why w{key, key, Json()};
    done(&w);
  };
  const std::optional<Peer> c = h_.peer();
  if (!c || !phone(c->os)) return refuse("the connection closed");
  if (c->ble) return refuse("Screens need Wi-Fi: the phone is connected through Bluetooth");
  live();
  Json m{{"t", "phone.mirror.want"}, {"on", true}, {"key", secret_}, {"maxSize", o_.maxSize}, {"bitrate", o_.videoBitRate ? o_.videoBitRate : 8000000}, {"fps", o_.maxFps ? o_.maxFps : 60}};
  if (h_.take) m.set("tds", true);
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
  shut(w);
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
    if (!alive.expired() && !closed_) take(m["tds"]);
  } else if (on_) shut({"stopped", "", Json()});
}

// Each start of the phone's has a key of its own; a turned phone says the same one again.
void NativeScreen::take(const Json &from) {
  const std::string &key = from["key"].s();
  const int port = from["port"].i();
  if (!h_.take || port <= 0 || port > 65535 || key.size() != 64 || key == taken_) return;
  taken_ = key;
  const auto it = std::make_shared<std::shared_ptr<PhoneLine>>();
  const auto drop = [&clock = clock_, it] { // it may be what's calling
    if (*it) clock.after(0, [gone = std::move(*it)] {});
  };
  const int n = stream(drop);
  const auto over = [this, n, drop, alive = std::weak_ptr<bool>(alive_)] {
    if (!alive.expired()) end(n);
    drop();
  };
  *it = h_.take(port, key, [this, n, over, alive = std::weak_ptr<bool>(alive_)](std::string_view b) {
    if (alive.expired() || !feed(n, b)) over();
  }, over);
  line_.reset();
  if (from["hands"].yes()) line_ = *it, told_ = std::max(told_, 1u);
}

// Both ways (phoneinput.h, PhoneLine). Numbered from the first one on that a line may bring.
void NativeScreen::tell(Json m) {
  if (!told_) return h_.send(m);
  m.set("no", int64_t(told_++)), m.set("for", secret_);
  const std::string text = m.text();
  if (const auto line = line_.lock(); line && text.size() <= PhoneLine::kMost) line->tell(text);
  h_.send(m);
}

void NativeScreen::stop() {
  if (!closed_) {
    const auto c = h_.peer();
    if (c && phone(c->os)) h_.send(Json{{"t", "phone.mirror.want"}, {"on", false}, {"key", secret_}});
  }
  shut({"stopped", "", Json()});
  if (done_) clock_.after(0, [done = std::exchange(done_, nullptr)] {}); // never answered then; it may be all that keeps this
}

void NativeScreen::shut(const Scrcpy::Why &w) {
  if (std::exchange(closed_, true)) return;
  if (timer_) clock_.cancel(std::exchange(timer_, 0));
  over();
  h_.closed(w);
}

// ---- the picture: scrcpy's packets ----

int Mirrored::stream(std::function<void()> drop) {
  if (const auto old = std::exchange(drop_, std::move(drop))) old();
  in_.clear();
  return stream_ = ++streams_;
}

bool Mirrored::feed(int stream, std::string_view b) {
  if (closed_ || stream != stream_) return false;
  const std::weak_ptr<bool> here = here_;
  const auto on = [&] { return !here.expired() && !closed_ && stream == stream_; };
  const auto fed = in_.feed(b, [&](uint32_t w, uint32_t h) { return sized(w, h), on(); }, [&](Scrcpy::Frame &&f) { return framed(std::move(f)), on(); });
  if (fed == Packets::Rubbish) stream_ = 0, drop_ = nullptr;
  return fed == Packets::More;
}

void Mirrored::over() {
  all_.live_.remove(this);
  stream_ = 0;
  if (const auto drop = std::exchange(drop_, nullptr)) drop();
}
Mirrored::~Mirrored() { over(); }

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
