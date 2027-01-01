// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "pcscreen.h"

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

PcScreen::PcScreen(Clock &loop, Hooks hooks, std::shared_ptr<Picked> picked, bool wayland, int channel)
    : loop_(loop), on_(std::move(hooks)), picked_(std::move(picked)), wayland_(wayland), channel_(channel) {}

PcScreen::~PcScreen() {
  *alive_ = false;
  loop_.cancel(retryTimer_), loop_.cancel(policyTimer_);
}

// X11 works in physical pixels; a Wayland compositor's logical pixels are Electron's.
ScreenRect PcScreen::screenRect(const ScreenDisplay &d, bool wayland) {
  const double k = wayland || d.scale == 0 ? 1 : d.scale;
  return {jsRound(d.x * k), jsRound(d.y * k), jsRound(d.w * k), jsRound(d.h * k)};
}

// The device is there.
void PcScreen::welcome() {
  mac_ = {};
  stateKey_.clear();
  loop_.cancel(policyTimer_);
  policyTimer_ = loop_.after(1500, [this] { // never told: an older app, always watching
    policyTimer_ = 0;
    if (!mac_.told && channel_ <= 0) mac_.accept = true, apply(); // an extra stream waits for its viewer
  });
  apply();
}

void PcScreen::closed() {
  loop_.cancel(policyTimer_), policyTimer_ = 0;
  mac_.accept = false;
  stateKey_.clear();
  apply();
}

void PcScreen::message(const Json &m) {
  const Json &t = m["t"];
  if (t.is("screen.ctl")) return onCtl(m);
  if (t.is("screen.policy")) return policy(m);
  if (t.s().compare(0, 3, "in.") == 0) input(m);
}

void PcScreen::policy(const Json &m) {
  const auto side = [&](const char *k, int was) { // a viewer that only says accept keeps the size it told before
    if (!m.has(k)) return was;
    const double v = m[k].kind() == Json::Number ? m[k].num() : 0;
    return v == std::floor(v) && v >= 320 && v <= 7680 ? int(v) : 0;
  };
  const int width = side("width", mac_.width), height = side("height", mac_.height);
  const bool same = width == mac_.width && height == mac_.height;
  mac_.accept = m["accept"].yes(), mac_.told = true, mac_.multi = m["multi"].yes();
  mac_.width = width, mac_.height = height;
  if (mode_ == "extend" && on_.config().extendSize == "mac" && !same) sizeExtend();
  else apply();
}

void PcScreen::sender(int session, const std::string &status, const std::string &error) {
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
    if (on_.windows) status_.status = status, status_.error = error; // what it ended with stays to be read
  }
  if (status == "live") {
    live_ = true, retries_ = 0;
    loop_.cancel(retryTimer_); // a retry on its way finds it sending
  }
  on_.change();
}

// The line didn't come up and there is another way: at once, with the source as it was picked (Wayland's picker isn't at fault).
void PcScreen::otherWay(int session) {
  if (!sending_ || session != sending_->session) return;
  stopSend(true);
  apply();
}

void PcScreen::senderStats(int session, const Json &st) {
  if (!sending_ || session != sending_->session) return;
  stats_ = st;
  on_.change();
}

// A locked session can't be captured. Unlocked or awake: at once, and again a moment later.
void PcScreen::awake() {
  retries_ = 0;
  apply();
  retryLater();
}

bool PcScreen::wanted() const { // Bluetooth can't carry the picture: it starts once the session is on the network
  return on_.connected() && mode_ != "off" && !busy_ && mac_.accept && on_.transport() != "ble";
}

void PcScreen::retryLater() {
  loop_.cancel(retryTimer_), retryTimer_ = 0;
  if (!wanted()) return;
  const int ms = std::min(30000, kRetry << std::min(retries_++, 4));
  retryTimer_ = loop_.after(ms, [this] {
    retryTimer_ = 0;
    if (!sending_) apply();
  });
}

// Wayland: a source just picked that never gets live isn't tried again, since every try opens the desktop's picker.
void PcScreen::failedBeforeLive(const std::string &message) {
  if (!wayland_) return retryLater();
  gaveUp(message);
}

void PcScreen::gaveUp(const std::string &message) {
  loop_.cancel(retryTimer_), retryTimer_ = 0;
  retries_ = 0;
  const std::string was = mode_;
  mode_ = "off";
  if (was == "extend") on_.virtualOn(false, [](std::optional<Monitor>) {});
  stateKey_.clear(); // the next sendState tells the viewer it's off
  status_.status = "off", status_.error = message;
  on_.change();
}

void PcScreen::setMode(std::string mode) {
  // last: this side's own switch, in the mode last picked here (the viewer's start is Mirror).
  if (mode == "last") return lastMode_ == "extend" ? extend() : setMode("mirror");
  if (mode != "off" && mode != "mirror" && mode != "extend") return;
  if (busy_) { // Windows, one device: Off while Extend starts ends it; what's starting sees it
    if (on_.windows && channel_ < 0 && mode == "off") mode_ = "off", stopSend(true), apply();
    return;
  }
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
      const auto last = safe([this, size] {
        busy_ = false;
        // The viewer told its size meanwhile: that size now.
        if (mode_ == "extend" && extendSize() != size) return sizeExtend();
        apply();
      });
      if (on_.windows && mode_ != "extend") on_.virtualOn(false, [last](std::optional<Monitor>) { last(); });
      else last();
    });
    const auto on = safe([this, size, end] {
      on_.virtualOn(true, safe([this, size, end](std::optional<Monitor> m) {
        if (!m) return mode_ = "off", end();
        if (m->name.empty() || (on_.windows && mode_ != "extend")) return end();
        on_.virtualSize(*m, size.first, size.second, end);
      }));
    });
    // True: still on, at another size, from a device that left (screenset.h).
    const bool again = on_.addMode(size.first, size.second);
    if (again && on_.virtualRestart) on_.virtualRestart(on);
    else if (again && !on_.windows) on_.virtualOn(false, [on](std::optional<Monitor>) { on(); });
    else on();
    return;
  }
  if (was == "extend" && mode != "extend") {
    stopSend(true);
    if (on_.windows && channel_ < 0) return on_.virtualOn(false, safe([this](std::optional<Monitor>) { apply(); }));
    on_.virtualOn(false, [](std::optional<Monitor>) {});
  }
  apply();
}

// The virtual monitor's size: chosen, or what the viewer asks for (else 1920 × 1080).
std::pair<int, int> PcScreen::extendSize() const {
  int w, h;
  if (sizeOf(on_.config().extendSize, w, h)) return {w, h};
  if (!mac_.width) return {1920, 1080};
  // A phone tells its pixels: a monitor half that size, so text is readable there.
  if (on_.windows && !mac_.height) return {1920, 1080};
  if (on_.windows && phoneOs(on_.peerOs())) { // Windows takes none with a side under 640 × 480: grown to a short side of 720, in the phone's shape
    const double w2 = mac_.width / 2.0, h2 = mac_.height / 2.0, k = std::max(1.0, 720 / std::min(w2, h2));
    return {int(even(w2 * k)), int(even(h2 * k))};
  }
  if (phoneOs(on_.peerOs())) return {std::max(480, int(jsRound(mac_.width / 4.0)) * 2), std::max(360, int(jsRound(mac_.height / 4.0)) * 2)};
  return {mac_.width, mac_.height};
}

// The size changed while Extend is on: one the desktop doesn't know yet has to switch it off and on.
void PcScreen::sizeExtend() {
  if (mode_ != "extend" || busy_) return apply();
  busy_ = true;
  on_.change();
  const auto size = extendSize();
  const auto end = safe([this, size] {
    const auto last = safe([this, size] {
      busy_ = false;
      if (on_.windows && mode_ == "extend" && extendSize() != size) return sizeExtend(); // changed again meanwhile
      apply();
    });
    if (on_.windows && mode_ != "extend") on_.virtualOn(false, [last](std::optional<Monitor>) { last(); });
    else last();
  });
  const auto fit = safe([this, size, end] {
    if (on_.windows && mode_ != "extend") return end();
    on_.virtualFind(safe([this, size, end](std::optional<Monitor> m) {
      if (m && (!on_.windows || mode_ == "extend")) on_.virtualSize(*m, size.first, size.second, end);
      else end();
    }));
  });
  if (!on_.addMode(size.first, size.second)) return fit();
  stopSend(true);
  if (on_.virtualRestart) return on_.virtualRestart(safe([this, fit, end] { mode_ == "extend" ? fit() : end(); }));
  on_.virtualOn(false, safe([this, fit, end](std::optional<Monitor>) {
    if (on_.windows && mode_ != "extend") return end();
    on_.virtualOn(true, [fit](std::optional<Monitor>) { fit(); });
  }));
}

// Scaled down to at most maxHeight, keeping the shape.
std::pair<int, int> PcScreen::streamSize(double w, double h) const {
  const int max = on_.config().maxHeight;
  if (max < 0) { // it follows the screen made for the viewer
    const auto [ew, eh] = extendSize();
    const double k = std::min({1.0, ew / w, eh / h});
    return {std::max(2, int(std::floor(w * k / 2)) * 2), std::max(2, int(std::floor(h * k / 2)) * 2)};
  }
  if (!max || h <= max) return {int(w), int(h)};
  return {int(even(w * max / h)), max};
}

// Extend: the virtual monitor. Mirror: the chosen one, else the main one.
void PcScreen::target(std::function<void(std::optional<ScreenDisplay>)> fn) {
  const auto all = on_.displays();
  if (mode_ == "extend") {
    return on_.virtualFind(safe([this, fn, all](std::optional<Monitor> m) {
      if (!m) return fn({});
      if (on_.windows) { // with monitors at different scales the place can be a few pixels off (#256): the nearest within 16
        const ScreenDisplay *best = nullptr;
        double gap = 16;
        for (const auto &d : all) {
          const ScreenRect r = screenRect(d, wayland_);
          const double g = std::abs(r.x - m->x) + std::abs(r.y - m->y);
          if (g <= gap) best = &d, gap = g;
        }
        if (!best && !std::exchange(missLogged_, true) && on_.log) on_.log("Extend: the virtual monitor at " + Json::number(m->x) + "," + Json::number(m->y) + " isn't among the displays");
        if (!best) return fn({});
        return missLogged_ = false, fn(*best);
      }
      for (const auto &d : all) {
        const ScreenRect r = screenRect(d, wayland_);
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
void PcScreen::apply() {
  if (on_.windows && !wanted()) stopSend(on_.connected()); // at once, whatever is being asked
  if (applying_) return void(again_ = true);
  applying_ = true, again_ = false;
  applyOnce(safe([this] {
    applying_ = false;
    if (again_) return apply();
    on_.change();
  }));
}

void PcScreen::applyOnce(Next done) {
  const bool connected = on_.connected();
  // Bluetooth can't carry the picture: it starts once the session is on Wi-Fi (netlink.js).
  const std::string transport = on_.transport();
  const bool want = wanted();
  // Why nothing is sent, once per change (#256: "the virtual screen is there, the other side shows nothing").
  why(!want && mode_ != "off" ? (!connected ? "its device isn’t connected" : busy_ ? "the screen is starting"
    : !mac_.accept ? "nobody watches there (its viewer’s screen.policy)" : "the session is on Bluetooth") : "");
  if (!want) return stopSend(connected), done();
  const auto old = [this] { return on_.windows && (again_ || !wanted()); }; // asked again meanwhile: what came of this doesn't count
  target([=](std::optional<ScreenDisplay> d) {
    if (old()) return done();
    if (!d) {
      why(mode_ == "extend" ? "the virtual monitor isn’t among the displays (its position as the helper sees it didn’t match any)" : "no display to share");
      return stopSend(true), done();
    }
    const Config cfg = on_.config();
    const ScreenRect rect = screenRect(*d, wayland_);
    // Wayland: rect is in logical pixels (right for input), so a scaled screen (1920 × 1080 at 1.6×
    // is 1200 × 675) was captured below its real size. The stream is in physical pixels (#421).
    const double k = wayland_ && d->scale != 0 ? d->scale : 1;
    const auto [width, height] = streamSize(even(rect.w * k), even(rect.h * k));
    const int fps = PcScreen::fps(*d, cfg.fps);
    // Playback › Steady is set up per session (shared/screencodec.js steady()): a change starts a new one.
    const bool steady = cfg.steady;
    std::string key = d->id;
    for (const double v : {rect.x, rect.y, rect.w, rect.h, double(width), cfg.mbps, double(cfg.sound), double(fps), double(steady)}) key += "," + Json::number(v);
    key += "," + transport;
    if (cfg.webrtc) key += ",webrtc";
    if (cfg.soundKbps) key += ",sound" + std::to_string(cfg.soundKbps);
    for (const std::string &v : {cfg.codec, cfg.capture, cfg.colors}) if (!v.empty()) key += "," + v;
    if (sending_ && sending_->key == key) return done();
    const std::string pickKey = wayland_ ? mode_ + ":" + d->id : "";
    const auto was = pickKey.empty() ? picked_->end() : picked_->find(pickKey);
    const bool reused = was != picked_->end();
    const auto have = [=, d = *d, width = width, height = height](std::optional<Source> src) {
      if (!src || old()) return done();
      if (!pickKey.empty() && mode_ == "off") return done(); // stopped while the picker was open
      if (!pickKey.empty() && !reused) (*picked_)[pickKey] = *src;
      pickKey_ = pickKey;
      const auto start = [=](const std::string &audio, const std::string &error) {
        if (!error.empty()) status_.error = "Sound: " + error;
        if (mode_ == "off" || !mac_.accept) {
          if (!audio.empty()) on_.soundOff();
          return done();
        }
        stopSend(true);
        const double mbps = on_.config().mbps; // Share screen › Quality, for phones too
        const int session = on_.start({src->id, audio, rect, width, height, wayland_ ? 0 : rect.w, wayland_ ? 0 : rect.h, fps, mbps, steady}); // its size: a viewer shapes its window to it (#255)
        live_ = false;
        sending_ = Sending{session, d.id, rect, key, !audio.empty(), pickKey, reused};
        stats_ = Json();
        status_.status = "starting", status_.error.clear(), status_.name = d.label.empty() ? src->name : d.label;
        status_.width = rect.w, status_.height = rect.h;
        done();
      };
      if (on_.config().sound) on_.sound(safe(start));
      else start("", "");
    };
    if (reused) have(was->second);
    else pick(*d, have);
  });
}

// What to capture for display d. Wayland: the portal hands back the one screen the person picked, without its id.
void PcScreen::pick(const ScreenDisplay &d, std::function<void(std::optional<Source>)> fn) {
  if (wayland_ && mode_ == "extend" && on_.popup) on_.popup(on_.virtualState().kind == "sway" ? "Choose the new extra screen to extend onto {name}" : "Choose “Virtual remote monitor” to extend onto {name}");
  on_.sources(safe([this, id = d.id, fn](std::vector<Source> all) {
    if (on_.windows && (again_ || !wanted())) return fn({});
    for (const auto &s : all) if (s.displayId == id) return fn(s);
    if (!on_.windows && !all.empty() && (wayland_ || all.size() == 1)) return fn(all[0]);
    const std::string why = wayland_ ? "No screen was picked to share" : on_.windows ? "Windows didn’t offer that monitor for capture" : "The desktop didn’t offer that monitor for capture";
    status_.error = why;
    stopSend(true);
    if (wayland_) failedBeforeLive(why);
    fn({});
  }));
}

void PcScreen::why(const std::string &reason) { // once for each change
  if (reason == whyNot_) return;
  whyNot_ = reason;
  if (!reason.empty() && on_.log) on_.log(mode_ + ": not sending, " + reason);
}

// Extend from a menu or the viewer. Without the driver: Mirror for now, and the page here where Install is.
void PcScreen::extend() {
  const Virtual v = on_.virtualState();
  if (v.checked && !v.installed) {
    if (on_.needDriver) on_.needDriver();
    return setMode("mirror");
  }
  setMode("extend");
}

// Both, always. Multi-device: an extra stream, or a device given another monitor, just shows that screen.
std::vector<std::string> PcScreen::modes() const {
  if (channel_ > 0) return {};
  if (channel_ == 0 && mode_ == "mirror" && !monitorId_.empty())
    for (const auto &d : on_.displays()) if (d.primary && d.id != monitorId_) return {};
  return {"extend", "mirror"};
}

// screen.state after welcome, and whenever any of it changes (called with every state push).
void PcScreen::sendState() {
  if (!on_.connected()) return stateKey_.clear();
  const Config cfg = on_.config();
  Json list = Json::List{};
  for (const auto &m : modes()) list.push(m);
  Json m{{"t", "screen.state"}, {"on", mode_ != "off"}, {"mode", mode_}, {"remote", cfg.remote}, {"input", cfg.input && on_.inputAllowed()}, {"modes", list}};
  if (on_.touch) m.set("touch", true);
  if (!place_.empty() && mode_ != "off") m.set("place", place_);
  if (on_.state) on_.state(m);
  const std::string key = m.text();
  if (key == stateKey_) return;
  stateKey_ = key;
  on_.send(m);
}

Json PcScreen::seen() const {
  Json want;
  const auto all = on_.displays();
  if (mode_ == "extend") want = sending_ ? Json(sending_->displayId) : Json(); // the virtual one, once it's there
  else {
    const std::string id = monitorId_.empty() ? on_.config().monitor : monitorId_;
    for (const auto &d : all) if (d.primary) want = d.id;
    for (const auto &d : all) if (d.id == id) want = d.id;
  }
  return Json{{"viewer", mac_.accept}, {"waiting", policyTimer_ && !mac_.told}, {"sharing", mode_ != "off"}, {"mode", mode_}, {"want", want}, {"activeId", sending_ ? Json(sending_->displayId) : Json()}, {"session", sending_ ? sending_->session : 0}};
}

void PcScreen::viewerOff() { // the picked screen is kept, so its next start goes without the picker
  viewerStop_ = true;
  setMode("off");
  viewerStop_ = false;
}

// The viewer starts and stops our sharing, or switches Extend and Mirror, if we let it.
void PcScreen::onCtl(const Json &m) {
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

// Frames a second to send: the display's (30 to 120), so motion is never decimated. cap: 30 or 60, 0 the display's.
int PcScreen::fps(const ScreenDisplay &d, int cap) {
  const int hz = int(std::min(120.0, std::max(30.0, jsRound(d.hz ? d.hz : 60))));
  return cap == 30 || cap == 60 ? std::min(cap, hz) : hz;
}

void PcScreen::stopSend(bool tell) {
  on_.inputRelease();
  live_ = false;
  if (!sending_) return;
  const Sending was = *sending_;
  if (was.loop) on_.soundOff();
  sending_.reset();
  stats_ = Json();
  status_.status = "off";
  on_.stop(was.session, tell);
}

// in.* from the viewer's window (no `wid`; those are app windows, pcapps.js): coordinates are normalized over the shared
// monitor.
void PcScreen::input(const Json &m) {
  if (!sending_ || m["wid"].kind() != Json::Null) return;
  on_.input(m, sending_->rect);
}

void PcScreen::applyInput() {
  if (!on_.config().input) on_.inputRelease();
}

// Monitors for the Mirror picker.
Json PcScreen::monitors() const {
  const auto all = on_.displays();
  const Virtual v = on_.virtualState(); // the virtual monitor is Extend's, not Mirror's
  Json out = Json::List{};
  for (const auto &d : all) {
    const ScreenRect r = screenRect(d, wayland_);
    if (v.on && v.mon && r.x == v.mon->x && r.y == v.mon->y) continue;
    // The monitor's own name; a laptop panel often has none (real names, not 'Monitor').
    const std::string name = !d.label.empty() ? d.label : d.internal ? "Built-in screen" : "Monitor " + std::to_string(out.list().size() + 1);
    out.push(Json{{"id", d.id}, {"label", name + ", " + Json::number(r.w) + " × " + Json::number(r.h) + (d.primary ? " (main)" : "")}});
  }
  return out;
}

void PcScreen::shutdown() {
  const bool extended = mode_ == "extend" && !(on_.windows && busy_); // what's starting sees that it's off
  if (on_.windows) mode_ = "off", loop_.cancel(policyTimer_), policyTimer_ = 0;
  stopSend(true);
  if (extended) on_.virtualOn(false, [](std::optional<Monitor>) {});
}

Json PcScreen::view() const {
  Json mac{{"accept", mac_.accept}, {"width", mac_.width}, {"height", mac_.height}, {"told", mac_.told}};
  if (mac_.multi) mac.set("multi", *mac_.multi);
  const auto px = extendSize();
  return Json{{"mode", mode_}, {"busy", busy_}, {"mac", mac}, {"status", status_.status}, {"error", status_.error}, {"name", status_.name},
    {"width", status_.width}, {"height", status_.height}, {"extendPx", Json::List{px.first, px.second}}, {"sending", bool(sending_)}, {"stats", stats_}, {"monitors", monitors()}};
}

} // namespace td
