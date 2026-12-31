// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "iosusb.h"
#include "js.h"
#include "phonekeys.h"

namespace td {
namespace {
constexpr int kRecents = 120, kDrag = 12, kNext = 30, kSteps = 8;
constexpr double kNotch = 0.06; // of the screen

std::vector<Json> devices(const std::string &text) {
  Json a;
  std::vector<Json> l;
  if (Json::parse(text, a)) for (const Json &d : a.list()) if (d["id"].kind() == Json::String) l.push_back(d);
  return l;
}
std::string word(const Json &v, const char *other, size_t most) { return js::cut(js::truthy(v) ? js::str(v) : other, most); }
IosDevice entry(const Json &d, bool mux) {
  IosDevice x{d["id"].s(), word(d["name"], "iPhone", 80), word(d["model"], "", 40), std::nullopt};
  if (mux) x.control = std::strtol(word(d["version"], "", 20).c_str(), nullptr, 10) >= 27;
  return x;
}
std::vector<IosDevice> entries(const std::vector<Json> &l, bool mux) {
  std::vector<IosDevice> o;
  for (const Json &d : l) o.push_back(entry(d, mux));
  return o;
}
int modifier(const std::string &code) {
  static const std::map<std::string, int> m{{"ControlLeft", 0xe0}, {"ShiftLeft", 0xe1}, {"AltLeft", 0xe2}, {"MetaLeft", 0xe3}, {"ControlRight", 0xe4}, {"ShiftRight", 0xe5}, {"AltRight", 0xe6}, {"MetaRight", 0xe7}};
  const auto at = m.find(code);
  return at == m.end() ? 0 : at->second;
}
std::pair<int, bool> typed(char c) { // on a US keyboard, and whether Shift is held; 0: no key has it
  static const std::map<char, std::pair<int, bool>> chars = [] {
    std::map<char, std::pair<int, bool>> m{{'\n', {0x28, false}}, {'\t', {0x2b, false}}, {' ', {0x2c, false}}};
    for (int i = 0; i < 26; i++) m[char('a' + i)] = {4 + i, false}, m[char('A' + i)] = {4 + i, true};
    for (int i = 0; i < 10; i++) m["1234567890"[i]] = {0x1e + i, false}, m["!@#$%^&*()"[i]] = {0x1e + i, true};
    const char *pairs[] = {"-_", "=+", "[{", "]}", "\\|", nullptr, ";:", "'\"", "`~", ",<", ".>", "/?"};
    for (int i = 0; i < 12; i++) if (pairs[i]) m[pairs[i][0]] = {0x2d + i, false}, m[pairs[i][1]] = {0x2d + i, true};
    return m;
  }();
  const auto at = chars.find(c);
  return at == chars.end() ? std::pair<int, bool>{0, false} : at->second;
}
double in(double v, double a, double b) { return std::max(a, std::min(b, v)); }
std::pair<double, double> point(double x, double y, double w, double h) { return {in(x / (w != 0 ? w : 1), 0, 1), in(y / (h != 0 ? h : 1), 0, 1)}; }
Json its(const char *s, std::pair<double, double> p) { return Json{{"op", "touch"}, {"s", s}, {"x", p.first}, {"y", p.second}}; }
} // namespace

IosPlaces IosPlaces::here(const std::string &app) {
#if defined(__aarch64__) || defined(_M_ARM64)
  const std::string arch = "arm64";
#else
  const std::string arch = "x64";
#endif
#ifdef _WIN32
  return {app + "\\ios-control\\bin\\" + arch + "\\twindesk-ios-control.exe", ""};
#elif defined(__APPLE__)
  return {app + "/ios-control/bin/" + arch + "/twindesk-ios-control", app + "/mac-helper/.build/release/macshare-iosusb"};
#else
  return {app + "/ios-control/bin/" + arch + "/twindesk-ios-control", ""};
#endif
}

IosRun IosRun::real(Loop &loop) {
  struct Real final : One {
    std::unique_ptr<Program> p;
    void write(std::string b) override { p->write(std::move(b)); }
    void letGo() override { p->letGo(); }
    void end() override { p->end(); }
  };
  IosRun r;
  r.start = [&loop](std::vector<std::string> command, Heard h) -> std::shared_ptr<One> {
    Program::Options o;
    o.input = "", o.hold = true, o.out = std::move(h.out), o.err = std::move(h.err), o.flow = true;
    auto one = std::make_shared<Real>();
    one->p = std::make_unique<Program>(loop, command, std::move(o), [done = std::move(h.done)](const Program::Result &r) {
      done(r.code, r.code == -1 && r.err.compare(0, 14, "Command failed") ? r.err : "");
    });
    return one;
  };
  r.ask = [&loop](std::vector<std::string> command, int ms, std::function<void(bool, const std::string &)> done) {
    Program::Options o;
    o.ms = ms;
    const auto p = std::make_shared<std::unique_ptr<Program>>();
    *p = std::make_unique<Program>(loop, command, std::move(o), [&loop, p, done = std::move(done)](const Program::Result &r) {
      loop.post([p] { p->reset(); }); // it's still in this
      done(!r.code, r.out);
    });
  };
  return r;
}

// ---- what's on the cable ----

IosUsb::~IosUsb() {
  if (timer_) clock.cancel(timer_);
  if (watch_) watch_->letGo();
}

void IosUsb::list(std::function<void(std::vector<IosDevice>)> done) {
  run.ask({places.control, "list"}, 15000, [this, alive = std::weak_ptr<bool>(alive_), done](bool ok, const std::string &out) {
    if (alive.expired()) return;
    const auto mux = ok ? devices(out) : std::vector<Json>();
    if (!mux.empty() || places.capture.empty()) return done(entries(mux, true));
    run.ask({places.capture, "list"}, 8000, [done](bool ok, const std::string &out) { done(ok ? entries(devices(out), false) : std::vector<IosDevice>()); });
  });
}

void IosUsb::watch(std::function<void(std::vector<IosDevice>)> change) { change_ = std::move(change), again(); }

void IosUsb::again() {
  buf_.clear();
  const auto safe = [alive = std::weak_ptr<bool>(alive_)](auto fn) {
    return [alive, fn](auto &&...a) { if (!alive.expired()) fn(a...); };
  };
  IosRun::Heard h;
  h.out = safe([this, alive = std::weak_ptr<bool>(alive_)](const std::string &b) {
    buf_ += b;
    for (size_t e; !alive.expired() && (e = buf_.find('\n')) != std::string::npos;) {
      const std::string line = buf_.substr(0, e);
      buf_.erase(0, e + 1);
      Json a;
      if (Json::parse(line, a) && a.kind() == Json::Array) change_(entries(devices(line), true));
    }
  });
  h.err = [](const std::string &) {};
  h.done = safe([this](int, const std::string &never) {
    watch_ = nullptr;
    if (never.empty()) timer_ = clock.after(10000, [this] { timer_ = 0, again(); });
  });
  watch_ = run.start({places.control, "watch"}, std::move(h));
}

// ---- a session ----

IosUsbScreen::Options IosUsbScreen::options(const PhoneViews::Want &w) {
  Options o;
  o.id = w.usb, o.maxSize = w.options["maxSize"].i(), o.videoBitRate = w.options["videoBitRate"].i();
  if (w.options["control"].kind() == Json::Bool) o.control = w.options["control"].yes();
  return o;
}
IosUsbScreen::IosUsbScreen(IosUsb &usb, Options o, PhoneViews::ShowHooks h, ShowTo to) : SharedShow(std::move(h), std::move(to)), usb_(usb), o_(std::move(o)) {}
IosUsbScreen::~IosUsbScreen() {
  if (wheelTimer_) usb_.clock.cancel(wheelTimer_);
  if (run_ && run_->one && !closed()) run_->one->letGo(), usb_.clock.after(controlled_ ? 6000 : 1000, [one = run_->one] { one->end(); });
  else if (run_) usb_.clock.after(0, [old = run_] {});
}

// The helper first when the device has the iOS for it; when it fails before the picture comes, macOS's capture.
void IosUsbScreen::start(Done done) {
  if (!o_.control.value_or(false)) return begin(false, std::move(done));
  begin(true, safe([this, done](const Scrcpy::Why *e) {
    if (!e || closed()) return done(e);
    usb_.log("[iosusb] control: " + e->text + "; the picture only");
    begin(false, done);
  }));
}

void IosUsbScreen::begin(bool control, Done done) {
  if (!control && usb_.places.capture.empty()) {
    static const std::string none = "No iPhone or iPad on a cable. Plug it in, unlock it and tap Trust.";
    usb_.clock.after(0, [done] {
      const Scrcpy::Why w{none, none, Json()};
      done(&w);
    });
    return;
  }
  std::vector<std::string> c{control ? usb_.places.control : usb_.places.capture};
  if (control) {
    c.push_back(o_.id);
    if (!usb_.ddi.empty()) c.push_back("--ddi"), c.push_back(usb_.ddi);
  } else for (const auto &a : {std::string("capture"), o_.control ? std::string() : o_.id, std::to_string(o_.maxSize), std::to_string(o_.videoBitRate ? o_.videoBitRate : 12000000)}) c.push_back(a);
  if (run_) usb_.clock.after(0, [old = run_] {}); // this may be inside its last word
  const auto r = run_ = std::make_shared<Run>();
  r->control = control, r->done = std::move(done);
  IosRun::Heard h;
  const std::weak_ptr<Run> its = r; // what it says is kept by it
  h.err = safe([this, its](const std::string &b) { if (const auto r = its.lock()) heard(r, b); });
  h.out = safe([this, its](const std::string &b) {
    const auto r = its.lock();
    if (!r || r->over) return;
    const auto fed = r->in.feed(b, [&](uint32_t w, uint32_t t) { return sized(w, t); }, [&](Scrcpy::Frame &&f) { return framed(std::move(f)); });
    if (fed == Packets::Rubbish) r->over = true, stop();
  });
  h.done = safe([this, its](int code, const std::string &never) {
    const auto r = its.lock();
    if (!r) return;
    if (const auto done = std::exchange(r->done, nullptr); done && !r->begun) {
      const Scrcpy::Why w = !never.empty() ? Scrcpy::Why{never, "", Json()} : Scrcpy::Why{r->error.empty() ? "the screen capture stopped (" + (code < 0 ? "null" : std::to_string(code)) + ")" : r->error, r->error, Json()};
      return done(&w);
    }
    if (run_ == r) shutNow(r->error.empty() ? "stopped" : r->error);
  });
  r->one = usb_.run.start(c, std::move(h));
}

void IosUsbScreen::heard(const std::shared_ptr<Run> &r, const std::string &b) {
  const auto there = here();
  r->line += b;
  for (size_t e; (e = r->line.find('\n')) != std::string::npos;) {
    const std::string line = r->line.substr(0, e);
    r->line.erase(0, e + 1);
    Json m;
    if (!Json::parse(line, m)) {
      usb_.log("[iosusb] " + js::utf8(line));
      continue;
    }
    const std::string &what = m["event"].s();
    if (what == "started") r->begun = true, controlled_ = r->control;
    else if (what == "error") r->error = js::cut(js::truthy(m["message"]) ? js::str(m["message"]) : "", 200);
    else if (what == "ended") {
      shutNow(m["why"].is("unplugged") ? "The cable came out" : "stopped");
      if (!there()) return;
    }
  }
  if (!r->begun) return;
  if (const auto done = std::exchange(r->done, nullptr)) done(nullptr); // it may be the end of this
}

void IosUsbScreen::shutNow(const std::string &why) {
  if (closed()) return;
  if (wheelTimer_) usb_.clock.cancel(wheelTimer_); // but it still counts as there
  if (run_ && run_->one) run_->one->letGo(), usb_.clock.after(controlled_ ? 6000 : 1000, [one = run_->one] { one->end(); }); // it lifts a held finger and ends the device's stream itself
  shut({why, "", Json()});
}

void IosUsbScreen::cmd(const Json &m) {
  if (controlled_ && !closed() && run_ && run_->one) run_->one->write(m.text() + "\n");
}

void IosUsbScreen::touch(int action, int64_t pointer, double x, double y, double w, double h, double, int, int) {
  if (pointer < -2 || (finger_ && *finger_ != pointer && action != android::Down)) return;
  const char *s = action == android::Down ? "down" : action == android::Move ? "move" : action == android::Up ? "up" : nullptr;
  if (!s || (action == android::Move && !finger_)) return; // hovering means nothing there
  if (action == android::Up) finger_.reset();
  else finger_ = pointer;
  cmd(its(s, point(x, y, w, h)));
}

// +vs is up: the content comes down, so the finger moves down. Notches that come while one runs make the next one longer.
void IosUsbScreen::scroll(double x, double y, double w, double h, double hs, double vs, int) {
  if (finger_) return;
  if (!wheel_) wheel_ = Wheel{0, 0, 0, 0};
  wheel_->hs += hs, wheel_->vs += vs;
  std::tie(wheel_->x, wheel_->y) = point(x, y, w, h);
  if (!wheelTimer_) wheel();
}
void IosUsbScreen::wheel() {
  const auto q = std::exchange(wheel_, std::nullopt);
  wheelTimer_ = 0;
  if (!q || closed() || (q->hs == 0 && q->vs == 0)) return;
  const std::pair<double, double> from{q->x, q->y}, to{in(q->x + in(-q->hs * kNotch, -0.4, 0.4), 0.02, 0.98), in(q->y + in(q->vs * kNotch, -0.4, 0.4), 0.02, 0.98)};
  cmd(its("down", from));
  wheelTimer_ = usb_.clock.after(kDrag, [this, from, to] { drag(1, from, to); });
}
void IosUsbScreen::drag(int i, std::pair<double, double> from, std::pair<double, double> to) {
  if (i < kSteps) {
    cmd(its("move", {from.first + (to.first - from.first) * i / kSteps, from.second + (to.second - from.second) * i / kSteps}));
    wheelTimer_ = usb_.clock.after(kDrag, [this, i, from, to] { drag(i + 1, from, to); });
    return;
  }
  cmd(its("up", to));
  wheelTimer_ = usb_.clock.after(kNext, [this] { wheel(); }); // what came meanwhile
}

void IosUsbScreen::keyCode(const std::string &code, bool down) {
  const int u = modifier(code) ? modifier(code) : phonekeys::usage(code);
  if (u) cmd(Json{{"op", "key"}, {"u", u}, {"s", down ? "down" : "up"}});
}
void IosUsbScreen::button(int k) {
  const auto press = [this](const char *b) { cmd(Json{{"op", "button"}, {"b", b}, {"s", "press"}}); };
  if (k == android::AppSwitch) {
    press("home"), usb_.clock.after(kRecents, safe([press] { press("home"); }));
    return;
  }
  const char *b = k == android::Home ? "home" : k == android::Power ? "lock" : k == android::VolumeUp ? "volume_up" : k == android::VolumeDown ? "volume_down" : k == android::VolumeMute ? "mute" : nullptr;
  if (b) press(b);
}
void IosUsbScreen::text(const std::string &s) {
  const auto key = [this](int u, const char *s) { cmd(Json{{"op", "key"}, {"u", u}, {"s", s}}); };
  for (const char c : js::cut(s, 300)) {
    const auto [u, shift] = typed(c);
    if (!u) continue;
    if (shift) key(0xe1, "down");
    key(u, "down"), key(u, "up");
    if (shift) key(0xe1, "up");
  }
}
void IosUsbScreen::simple(int what) {
  if (what == Scrcpy::ResetVideo) cmd(Json{{"op", "keyframe"}});
}

} // namespace td
