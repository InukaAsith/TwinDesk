// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "sharing.h"

namespace td {

namespace {
constexpr int kRetry = 2000; // a capture that ended by itself (the session locked): tried again, doubling up to 30 s

double jsRound(double v) { return std::floor(v + 0.5); }
double even(double v) { return jsRound(v / 2) * 2; }
bool phoneOs(const std::string &os) { return os == "android" || os == "ios"; }

// /^(\d+)x(\d+)$/
bool sizeOf(const std::string &s, int &w, int &h) {
  const size_t x = s.find('x');
  const auto digits = [](const std::string &p) { return !p.empty() && p.size() < 8 && p.find_first_not_of("0123456789") == std::string::npos; };
  if (x == std::string::npos || !digits(s.substr(0, x)) || !digits(s.substr(x + 1))) return false;
  return w = atoi(s.c_str()), h = atoi(s.c_str() + x + 1), true;
}
} // namespace

Sharing::Sharing(Clock &loop, Hooks hooks, std::shared_ptr<Picked> picked, bool wayland, int channel)
    : loop_(loop), on_(std::move(hooks)), picked_(std::move(picked)), wayland_(wayland), channel_(channel) {}

Sharing::~Sharing() {
  *alive_ = false;
  loop_.cancel(retryTimer_), loop_.cancel(policyTimer_);
}

// X11 works in physical pixels; a Wayland compositor's logical pixels are Electron's.
ScreenRect Sharing::rect(const ScreenDisplay &d, bool wayland) {
  const double k = wayland || d.scale == 0 ? 1 : d.scale;
  return {jsRound(d.x * k), jsRound(d.y * k), jsRound(d.w * k), jsRound(d.h * k)};
}

// Frames a second to send: the display's (30 to 120), so motion is never decimated. cap: 30 or 60, 0 the display's.
int Sharing::fps(const ScreenDisplay &d, int cap) {
  const int hz = int(std::min(120.0, std::max(30.0, jsRound(d.hz ? d.hz : 60))));
  return cap == 30 || cap == 60 ? std::min(cap, hz) : hz;
}

// The device is there.
void Sharing::welcome() {
  viewer_ = {};
  stateKey_.clear();
  loop_.cancel(policyTimer_);
  policyTimer_ = loop_.after(1500, [this] { // never told: an older app, always watching
    policyTimer_ = 0;
    if (!viewer_.told && channel_ <= 0) viewer_.accept = true, apply(); // an extra stream waits for its viewer
  });
  apply();
}

void Sharing::closed() {
  loop_.cancel(policyTimer_), policyTimer_ = 0;
  viewer_.accept = false;
  stateKey_.clear();
  apply();
}

void Sharing::message(const Json &m) {
  const Json &t = m["t"];
  if (t.is("screen.ctl")) return control(m);
  if (t.is("screen.policy")) return policy(m);
  if (t.s().compare(0, 3, "in.") != 0 || !sending_ || m["wid"].kind() != Json::Null) return; // wid: an app's window
  on_.input(m, sending_->rect);
}

void Sharing::policy(const Json &m) {
  const auto side = [&](const char *k, int was) { // a viewer that only says accept keeps the size it told before
    if (!m.has(k)) return was;
    const double v = m[k].kind() == Json::Number ? m[k].num() : 0;
    return v == std::floor(v) && v >= 320 && v <= 7680 ? int(v) : 0;
  };
  const int width = side("width", viewer_.width), height = side("height", viewer_.height);
  const bool same = width == viewer_.width && height == viewer_.height;
  viewer_.accept = m["accept"].yes(), viewer_.told = true, viewer_.multi = m["multi"].yes();
  viewer_.width = width, viewer_.height = height;
  if (mode_ == "extend" && on_.config().extendSize == "mac" && !same) sizeExtend();
  else apply();
}

void Sharing::sender(int session, const std::string &status, const std::string &error) {
  if (!sending_ || session != sending_->session) return;
  status_.status = status, status_.error = error;
  if (status == "ended" || status == "failed") {
    const bool live = live_, reused = sending_->reused; // a start that never got live failed the capture itself
    const std::string pickKey = sending_->pickKey;
    // The capture failed, not the connection to the viewer: only then is the remembered source no good any more.
    const bool capture = status == "ended" || error.compare(0, 10, "Capturing:") == 0;
    stopSend(true);
    if (!live && !pickKey.empty() && capture) picked_->erase(pickKey);
    if (live) retryLater();
    else if (reused && capture) apply(); // the picker once more, not an error
    else failedBeforeLive("The screen couldn’t be captured. Start sharing again.");
  }
  if (status == "live") {
    live_ = true, retries_ = 0;
    loop_.cancel(retryTimer_); // a retry on its way finds it sending
  }
  on_.change();
}

// A locked session can't be captured. Unlocked or awake: at once, and again a moment later.
void Sharing::awake() {
  retries_ = 0;
  apply();
  retryLater();
}

bool Sharing::wanted() const { // Bluetooth can't carry the picture: it starts once the session is on the network
  return on_.connected() && mode_ != "off" && !busy_ && viewer_.accept && on_.transport() != "ble";
}

void Sharing::retryLater() {
  loop_.cancel(retryTimer_), retryTimer_ = 0;
  if (!wanted()) return;
  const int ms = std::min(30000, kRetry << std::min(retries_++, 4));
  retryTimer_ = loop_.after(ms, [this] {
    retryTimer_ = 0;
    if (!sending_) apply();
  });
}

// Wayland: a source just picked that never gets live isn't tried again, since every try opens the desktop's picker.
void Sharing::failedBeforeLive(const std::string &message) {
  if (!wayland_) return retryLater();
  gaveUp(message);
}

void Sharing::gaveUp(const std::string &message) {
  loop_.cancel(retryTimer_), retryTimer_ = 0;
  retries_ = 0;
  const std::string was = mode_;
  mode_ = "off";
  if (was == "extend") on_.virtualOn(false, [](std::optional<Monitor>) {});
  stateKey_.clear(); // the next sendState tells the viewer it's off
  status_.status = "off", status_.error = message;
  on_.change();
}

void Sharing::setMode(std::string mode) {
  // last: this side's own switch, in the mode last picked here (the viewer's start is Mirror).
  if (mode == "last") return lastMode_ == "extend" ? extend() : setMode("mirror");
  if ((mode != "off" && mode != "mirror" && mode != "extend") || busy_) return;
  if (mode == "extend" && !on_.virtualState().installed) mode = "mirror"; // this desktop can't add a virtual monitor
  if (mode == "extend" && on_.extendFree && !on_.extendFree()) {
    status_.error = "The virtual display is already used by another device";
    return on_.change();
  }
  const std::string was = mode_;
  // Stopped by the person here: the next start asks again, so another screen can be picked. Not when the viewer stops it.
  if (mode == "off" && !pickKey_.empty() && !viewerStop_) picked_->erase(pickKey_), pickKey_.clear();
  if (mode != "off") lastMode_ = mode;
  mode_ = mode;
  status_.error.clear();
  on_.change();
  if (mode == "extend" && was != "extend") {
    busy_ = true;
    on_.change();
    const auto size = extendSize();
    const auto end = safe([this, size] {
      busy_ = false;
      // The viewer told its size meanwhile: that size now.
      if (mode_ == "extend" && extendSize() != size) return sizeExtend();
      apply();
    });
    const auto on = safe([this, size, end] {
      on_.virtualOn(true, safe([this, size, end](std::optional<Monitor> m) {
        if (!m) return mode_ = "off", end();
        if (m->name.empty()) return end();
        on_.virtualSize(*m, size.first, size.second, end);
      }));
    });
    if (on_.addMode(size.first, size.second)) on_.virtualOn(false, [on](std::optional<Monitor>) { on(); }); // still on, at another size
    else on();
    return;
  }
  if (was == "extend" && mode != "extend") {
    stopSend(true);
    on_.virtualOn(false, [](std::optional<Monitor>) {});
  }
  apply();
}

// The virtual monitor's size: chosen, or what the viewer asks for (else 1920 × 1080).
std::pair<int, int> Sharing::extendSize() const {
  int w, h;
  if (sizeOf(on_.config().extendSize, w, h)) return {w, h};
  if (!viewer_.width) return {1920, 1080};
  // A phone tells its pixels: a monitor half that size, so text is readable there.
  if (phoneOs(on_.peerOs())) return {std::max(480, int(jsRound(viewer_.width / 4.0)) * 2), std::max(360, int(jsRound(viewer_.height / 4.0)) * 2)};
  return {viewer_.width, viewer_.height};
}

// The size changed while Extend is on: one the desktop doesn't know yet has to switch it off and on.
void Sharing::sizeExtend() {
  if (mode_ != "extend" || busy_) return apply();
  busy_ = true;
  on_.change();
  const auto size = extendSize();
  const auto end = safe([this] { busy_ = false, apply(); });
  const auto fit = safe([this, size, end] {
    on_.virtualFind(safe([this, size, end](std::optional<Monitor> m) {
      if (m) on_.virtualSize(*m, size.first, size.second, end);
      else end();
    }));
  });
  if (!on_.addMode(size.first, size.second)) return fit();
  stopSend(true);
  on_.virtualOn(false, safe([this, fit](std::optional<Monitor>) { on_.virtualOn(true, [fit](std::optional<Monitor>) { fit(); }); }));
}

// Scaled down to at most maxHeight, keeping the shape.
std::pair<int, int> Sharing::streamSize(double w, double h) const {
  const int max = on_.config().maxHeight;
  if (!max || h <= max) return {int(w), int(h)};
  return {int(even(w * max / h)), max};
}

// Extend: the virtual monitor. Mirror: the chosen one, else the main one.
void Sharing::target(std::function<void(std::optional<ScreenDisplay>)> fn) {
  const auto all = on_.displays();
  if (mode_ == "extend") {
    return on_.virtualFind(safe([this, fn, all](std::optional<Monitor> m) {
      if (!m) return fn({});
      for (const auto &d : all) {
        const ScreenRect r = rect(d, wayland_);
        if (r.x == m->x && r.y == m->y) return fn(d);
      }
      if (!wayland_) return fn({});
      ScreenDisplay d; // not listed (yet): the compositor's own word for where it is
      d.id = m->name, d.label = "Virtual remote monitor", d.x = m->x, d.y = m->y, d.w = m->w, d.h = m->h;
      fn(d);
    }));
  }
  const std::string want = monitorId_.empty() ? on_.config().monitor : monitorId_;
  for (const auto &d : all) if (d.id == want) return fn(d);
  for (const auto &d : all) if (d.primary) return fn(d);
  fn({});
}

// After welcome, a policy, a settings or display change. One at a time; asked meanwhile: once more after.
void Sharing::apply() {
  if (applying_) return void(again_ = true);
  applying_ = true, again_ = false;
  applyOnce(safe([this] {
    applying_ = false;
    if (again_) return apply();
    on_.change();
  }));
}

void Sharing::applyOnce(Next done) {
  const bool connected = on_.connected(), want = wanted();
  why(want || mode_ == "off" ? "" : !connected ? "its device isn’t connected" : busy_ ? "the screen is starting" : !viewer_.accept ? "nobody watches there (its viewer’s screen.policy)" : "the session is on Bluetooth");
  if (!want) return stopSend(connected), done();
  target([this, done](std::optional<ScreenDisplay> d) {
    if (d) return begin(*d, done);
    why(mode_ == "extend" ? "the virtual monitor isn’t among the displays (its position as the helper sees it didn’t match any)" : "no display to share");
    stopSend(true), done();
  });
}

void Sharing::begin(const ScreenDisplay &d, Next done) {
  const Config cfg = on_.config();
  Start o;
  o.rect = rect(d, wayland_);
  // Wayland: that's in logical pixels, right for input; the stream is in physical ones (#421).
  const double k = wayland_ && d.scale != 0 ? d.scale : 1;
  std::tie(o.width, o.height) = streamSize(even(o.rect.w * k), even(o.rect.h * k));
  o.fps = fps(d, cfg.fps), o.mbps = cfg.mbps, o.steady = cfg.steady;
  std::string key = d.id;
  for (const double v : {o.rect.x, o.rect.y, o.rect.w, o.rect.h, double(o.width), cfg.mbps, double(cfg.sound), double(o.fps), double(cfg.steady)}) key += "," + Json::number(v);
  key += "," + on_.transport();
  if (sending_ && sending_->key == key) return done();
  const std::string pickKey = wayland_ ? mode_ + ":" + d.id : "";
  const auto was = pickKey.empty() ? picked_->end() : picked_->find(pickKey);
  const bool reused = was != picked_->end();
  const auto have = [=](std::optional<Source> src) {
    if (!src) return done();
    if (!pickKey.empty() && mode_ == "off") return done(); // stopped while the picker was open
    if (!pickKey.empty() && !reused) (*picked_)[pickKey] = *src;
    pickKey_ = pickKey;
    const auto go = [=](const std::string &label, const std::string &error) {
      if (!error.empty()) status_.error = "Sound: " + error;
      if (mode_ == "off" || !viewer_.accept) {
        if (!label.empty()) on_.soundOff();
        return done();
      }
      Start x = o;
      x.sourceId = src->id, x.audioLabel = label;
      send(d, *src, x, key, pickKey, reused, !label.empty());
      done();
    };
    if (on_.config().sound) on_.sound(safe(go));
    else go("", "");
  };
  if (reused) have(was->second);
  else pick(d, have);
}

void Sharing::send(const ScreenDisplay &d, const Source &src, Start o, const std::string &key, const std::string &pickKey, bool reused, bool loop) {
  stopSend(true);
  const Config cfg = on_.config();
  o.mbps = cfg.mbps;
  const int session = on_.start(o);
  live_ = false;
  sending_ = Sending{session, o.rect, key, pickKey, loop, reused};
  status_.status = "starting", status_.error.clear(), status_.name = d.label.empty() ? src.name : d.label;
  status_.width = o.rect.w, status_.height = o.rect.h;
}

// What to capture for display d. Wayland: the portal hands back the one screen the person picked, without its id.
void Sharing::pick(const ScreenDisplay &d, std::function<void(std::optional<Source>)> fn) {
  if (wayland_ && mode_ == "extend" && on_.popup) on_.popup(on_.virtualState().kind == "sway" ? "Choose the new extra screen to extend onto {name}" : "Choose “Virtual remote monitor” to extend onto {name}");
  on_.sources(safe([this, id = d.id, fn](std::vector<Source> all) {
    for (const auto &s : all) if (s.displayId == id) return fn(s);
    if (!all.empty() && (wayland_ || all.size() == 1)) return fn(all[0]);
    const std::string why = wayland_ ? "No screen was picked to share" : "The desktop didn’t offer that monitor for capture";
    status_.error = why;
    stopSend(true);
    if (wayland_) failedBeforeLive(why);
    fn({});
  }));
}

void Sharing::why(const std::string &reason) { // once for each change
  if (reason == whyNot_) return;
  whyNot_ = reason;
  if (!reason.empty() && on_.log) on_.log(mode_ + ": not sending, " + reason);
}

// Extend from a menu or the viewer. Without the driver: Mirror for now, and the page here where Install is.
void Sharing::extend() {
  const Virtual v = on_.virtualState();
  if (v.checked && !v.installed) {
    if (on_.needDriver) on_.needDriver();
    return setMode("mirror");
  }
  setMode("extend");
}

// Both, always. Multi-device: an extra stream, or a device given another monitor, just shows that screen.
std::vector<std::string> Sharing::modes() const {
  if (channel_ > 0) return {};
  if (channel_ == 0 && mode_ == "mirror" && !monitorId_.empty())
    for (const auto &d : on_.displays()) if (d.primary && d.id != monitorId_) return {};
  return {"extend", "mirror"};
}

// screen.state after welcome, and whenever any of it changes (called with every state push).
void Sharing::sendState() {
  if (!on_.connected()) return stateKey_.clear();
  const Config cfg = on_.config();
  Json list = Json::List{};
  for (const auto &m : modes()) list.push(m);
  Json m{{"t", "screen.state"}, {"on", mode_ != "off"}, {"mode", mode_}, {"remote", cfg.remote}, {"input", cfg.input && on_.inputAllowed()}, {"modes", list}, {"touch", true}};
  if (!place_.empty() && mode_ != "off") m.set("place", place_);
  const std::string key = m.text();
  if (key == stateKey_) return;
  stateKey_ = key;
  on_.send(m);
}

void Sharing::viewerOff() { // the picked screen is kept, so its next start goes without the picker
  viewerStop_ = true;
  setMode("off");
  viewerStop_ = false;
}

// The viewer starts and stops our sharing, or switches Extend and Mirror, if we let it.
void Sharing::control(const Json &m) {
  const bool no = m["share"].kind() == Json::Bool && !m["share"].yes(), yes = m["share"].yes();
  if (no && m["close"].yes()) return viewerOff(); // the phone viewer's Close stops it anyway
  if (!on_.config().remote) {
    stateKey_.clear(); // again: remote false
    return on_.change();
  }
  const std::string mode = m["mode"].is("extend") || m["mode"].is("mirror") ? m["mode"].s() : "";
  if (no) return viewerOff();
  // Multi-device: Mirror asked by the viewer is the main card's screen, not a monitor the map gave it before.
  if (mode == "mirror" && channel_ == 0) monitorId_.clear(), place_.clear(), stateKey_.clear();
  if (!mode.empty() && (yes || mode_ != "off")) return mode == "extend" ? extend() : setMode(mode);
  if (!mode.empty()) return lastMode_ = mode, on_.change();
  // Mirror: a virtual display doesn't always start; Extend is its switch.
  if (yes && mode_ == "off") setMode("mirror");
}

void Sharing::stopSend(bool tell) {
  on_.inputRelease();
  live_ = false;
  if (!sending_) return;
  const Sending was = *sending_;
  if (was.loop) on_.soundOff();
  sending_.reset();
  status_.status = "off";
  on_.stop(was.session, tell);
}

void Sharing::shutdown() {
  stopSend(true);
  if (mode_ == "extend") on_.virtualOn(false, [](std::optional<Monitor>) {});
}

Json Sharing::view() const {
  Json mac{{"accept", viewer_.accept}, {"width", viewer_.width}, {"height", viewer_.height}, {"told", viewer_.told}};
  if (viewer_.multi) mac.set("multi", *viewer_.multi);
  const auto px = extendSize();
  return Json{{"mode", mode_}, {"busy", busy_}, {"mac", mac}, {"status", status_.status}, {"error", status_.error}, {"name", status_.name},
    {"width", status_.width}, {"height", status_.height}, {"extendPx", Json::List{px.first, px.second}}, {"sending", bool(sending_)}};
}

} // namespace td
