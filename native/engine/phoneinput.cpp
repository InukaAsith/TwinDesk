// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phoneinput.h"
#include "js.h"
#include <algorithm>
#include <cmath>

namespace td {

namespace {
double rounded(double v) { return std::floor(v + 0.5); }
template <class... A> bool numbers(A... a) { return (std::isfinite(a) && ...); }
double within(double v, double low, double high) { return std::max(low, std::min(high, v)); }
} // namespace

namespace android {
namespace {
const std::map<std::string, int> &codes() {
  static const auto all = [] {
    std::map<std::string, int> m{
        {"Enter", 66}, {"NumpadEnter", 160}, {"Escape", 111}, {"Backspace", 67}, {"Delete", 112}, {"Tab", 61}, {"Space", 62},
        {"Minus", 69}, {"Equal", 70}, {"BracketLeft", 71}, {"BracketRight", 72}, {"Backslash", 73}, {"Semicolon", 74}, {"Quote", 75},
        {"Backquote", 68}, {"Comma", 55}, {"Period", 56}, {"Slash", 76}, {"IntlBackslash", 73},
        {"ArrowUp", 19}, {"ArrowDown", 20}, {"ArrowLeft", 21}, {"ArrowRight", 22}, {"PageUp", 92}, {"PageDown", 93},
        {"Home", 122}, {"End", 123}, {"Insert", 124}, {"CapsLock", 115}, {"NumLock", 143},
        {"ShiftLeft", 59}, {"ShiftRight", 60}, {"ControlLeft", 113}, {"ControlRight", 114}, {"AltLeft", 57}, {"AltRight", 58},
        {"MetaLeft", 117}, {"MetaRight", 118}, {"ContextMenu", 82},
        {"NumpadDivide", 154}, {"NumpadMultiply", 155}, {"NumpadSubtract", 156}, {"NumpadAdd", 157}, {"NumpadDecimal", 158}, {"NumpadEqual", 161},
        {"AudioVolumeUp", 24}, {"AudioVolumeDown", 25}, {"AudioVolumeMute", 164}, {"MediaPlayPause", 85}, {"MediaTrackNext", 87}, {"MediaTrackPrevious", 88},
        {"MissionControl", 187}}; // a Mac's F3: the phone's recent apps
    for (int i = 0; i < 26; i++) m[std::string("Key") + char('A' + i)] = 29 + i;
    for (int i = 0; i < 10; i++) m["Digit" + std::to_string(i)] = 7 + i, m["Numpad" + std::to_string(i)] = 144 + i;
    for (int i = 1; i <= 12; i++) m["F" + std::to_string(i)] = 130 + i;
    return m;
  }();
  return all;
}
} // namespace

int keycode(const std::string &code) {
  const auto i = codes().find(code);
  return i == codes().end() ? 0 : i->second;
}
int meta(const std::string &code) { // KeyEvent.META_*
  static const std::map<std::string, int> bits{{"ShiftLeft", 0x1 | 0x40}, {"ShiftRight", 0x1 | 0x80}, {"AltLeft", 0x2 | 0x10}, {"AltRight", 0x2 | 0x20},
                                               {"ControlLeft", 0x1000 | 0x2000}, {"ControlRight", 0x1000 | 0x4000}, {"MetaLeft", 0x10000 | 0x20000}, {"MetaRight", 0x10000 | 0x40000}};
  const auto i = bits.find(code);
  return i == bits.end() ? 0 : i->second;
}
int KeyState::meta() const {
  int m = 0;
  for (const auto &c : held_) m |= android::meta(c);
  return m;
}
bool KeyState::shift() const {
  return std::any_of(held_.begin(), held_.end(), [](const std::string &c) { return c == "ShiftLeft" || c == "ShiftRight"; });
}
KeyState::Event KeyState::event(const std::string &code, bool down) {
  if (android::meta(code)) {
    const auto at = std::find(held_.begin(), held_.end(), code);
    if (!down && at != held_.end()) held_.erase(at);
    if (down && at == held_.end()) held_.push_back(code);
  }
  const int k = android::keycode(code);
  // Numpad digits type digits only with Num Lock in the meta state; without it Android takes them for arrows and Home/End.
  return k ? Event{k, meta() | (code.compare(0, 6, "Numpad") == 0 ? 0x200000 : 0)} : Event{0, 0};
}
} // namespace android

void PhoneInput::mouse(int action, double x, double y, double w, double h, int actionButton, int) {
  if (!numbers(x, y, w, h)) return;
  x = within(rounded(x), 0, std::max(0.0, w - 1)), y = within(rounded(y), 0, std::max(0.0, h - 1));
  if (action == android::HoverMove || action == android::HoverExit) return; // only the pointer moves (phone.pointer)
  if (action == android::Move) {
    const int64_t now = clock_.now();
    if (now - moved_ < 30) return;
    moved_ = now;
    return send_(Json{{"t", "phone.in"}, {"a", "m"}, {"x", x}, {"y", y}});
  }
  if (actionButton != 1) return; // the left button touches; the others are mapped to keys by the bridge
  send_(Json{{"t", "phone.in"}, {"a", action == android::Down ? "d" : "u"}, {"x", x}, {"y", y}});
}

void PhoneInput::scroll(double x, double y, double w, double h, double hs, double vs, int) {
  if (!numbers(x, y, w, h, hs, vs)) return;
  if (!timer_) {
    x_ = x, y_ = y, h_ = v_ = 0;
    timer_ = clock_.after(60, [this] {
      timer_ = 0;
      if (h_ != 0 || v_ != 0) send_(Json{{"t", "phone.in"}, {"a", "s"}, {"x", rounded(x_)}, {"y", rounded(y_)}, {"h", h_}, {"v", v_}});
    });
  }
  h_ = within(h_ + hs, -1000, 1000), v_ = within(v_ + vs, -1000, 1000);
}

void PhoneInput::pinch(double x, double y, double from, double to, bool vertical) {
  if (closed || !numbers(x, y, from, to)) return;
  send_(Json{{"t", "phone.in"}, {"a", "z"}, {"x", rounded(x)}, {"y", rounded(y)}, {"from", rounded(from)}, {"to", rounded(to)}, {"vert", vertical ? 1 : 0}});
}

void PhoneInput::key(int action, double keycode, double meta, const std::string &text) {
  if (!numbers(keycode, meta)) return;
  Json m{{"t", "phone.in"}, {"a", "k"}, {"d", action == android::Down ? 1 : 0}, {"k", keycode}, {"m", meta}};
  if (!text.empty() && action == android::Down) m.set("c", js::cut(text, 8));
  send_(m);
}

void PhoneInput::system(const std::string &name) {
  for (const char *n : {"back", "home", "recents", "prevApp", "notifications", "quickSettings"}) if (name == n) send_(Json{{"t", "phone.in"}, {"a", "g"}, {"n", name}});
}

void PhoneInput::stop() {
  if (timer_) clock_.cancel(timer_);
  timer_ = 0, moved_ = 0;
}

namespace phonemodes {
const char *name(Mode m) { return m == ByAdb ? "adb" : m == Native ? "native" : "auto"; }
Mode picked(const Json &phone, const char *key) {
  const Json &v = phone[key];
  return v.is("adb") ? ByAdb : v.is("native") ? Native : Auto;
}
Mode inputPicked(const Json &phone) {
  const Json &v = phone["input"];
  return v.is("phone") ? Native : v.is("adb") && js::truthy(phone["inputPicked"]) ? ByAdb : Auto;
}
Mode resolve(Mode m, bool adbReady, bool nativeOk) { return m != Auto ? m : adbReady || !nativeOk ? ByAdb : Native; }
std::set<std::string> caps(const Json &info) {
  std::set<std::string> l;
  int n = 0;
  for (const Json &c : info["caps"].list()) if (c.kind() == Json::String && n++ < 50) l.insert(c.s());
  return l;
}
bool need(const Json &phone, bool known, bool setup, bool adbOnly) {
  bool byAdb = false, open = false;
  for (const Mode m : {inputPicked(phone), picked(phone, "mirror"), picked(phone, "soundVia")}) byAdb |= m == ByAdb, open |= m == Auto;
  return byAdb || setup || adbOnly || (known && open);
}
} // namespace phonemodes

} // namespace td
