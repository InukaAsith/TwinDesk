// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// What kvm.cpp and meshkvm.cpp have in common: the times, reading messages, a trackpad's gestures.
#pragma once
#include "layout.h"
#include "moves.h"
#include <algorithm>
#include <cmath>

namespace td {
namespace kvmpart {

constexpr int kTakeMs = 1000, kSilenceMs = 2000, kSilenceBleMs = 6000, kMoveBleMs = 16, kMoveMaxMs = 16, kFlickMs = 150, kKeepaliveMs = 500, kDeadmanMs = 1500, kDoubleTapMs = 400,
              kToggleGapMs = 300, kRequestMs = 3000, kPortalVersion = 3;
constexpr double kBleBacklog = 512, kIpBacklog = 64 * 1024;
// Stop quick flicks (`stopFlicks`, off): a push has to last before it crosses, and be one: the helpers don't wait with no resistance.
inline int dwellMs(const Json &kvm) { return kvm["stopFlicks"].is(true) ? kFlickMs : 0; }
inline Json resistance(const Json &kvm) { return kvm["stopFlicks"].is(true) && kvm["resistancePx"].num() < 1 ? Json(1) : kvm["resistancePx"]; }
inline const char *const kOffBle = "Cursor sharing is off over Bluetooth";
[[maybe_unused]] inline const char *const kOs[] = {"mac", "win", "linux"}, *const kMode[] = {"home", "driving", "driven"};

inline bool no(const Json &v) { return v.kind() == Json::Bool && !v; } // === false
inline double number(const Json &v) { // Number(v) || 0
  if (v.kind() == Json::String) {
    char *end = nullptr;
    const double d = strtod(v.c(), &end);
    return v.s().empty() || *end || !std::isfinite(d) ? 0 : d;
  }
  return std::isfinite(v.num()) ? v.num() : 0;
}
inline double finite(const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()) ? v.num() : 0; }
inline bool isNumber(const Json &v) { return v.kind() == Json::Number; }
inline bool isInt(const Json &v) { return isNumber(v) && std::isfinite(v.num()) && v.num() == std::floor(v.num()); }
inline std::string said(const Json &m, const char *key) { return m.has(key) ? js::str(m[key]) : "undefined"; } // for the log
inline std::string word(bool b) { return b ? "true" : "false"; }
inline Json name(Side s) { return s == NoSide ? Json() : Json(kSides[s]); }
inline std::string text(Side s) { return s == NoSide ? "null" : kSides[s]; }
inline Json names(const std::vector<Side> &l) {
  Json o = Json::List{};
  for (const Side s : l) o.push(kSides[s]);
  return o;
}
inline std::string joined(const Json &l) {
  std::string o;
  for (const Json &x : l.list()) o += (o.empty() ? "" : ",") + x.s();
  return o;
}
inline std::vector<std::string> strings(const Json &l) {
  std::vector<std::string> o;
  for (const Json &x : l.list()) if (x.kind() == Json::String) o.push_back(x.s());
  return o;
}
inline Json list(const std::vector<std::string> &l) {
  Json o = Json::List{};
  for (const std::string &x : l) o.push(x);
  return o;
}
inline Json message(const char *t) { return Json{{"t", t}}; }
inline Json onOff(bool on) { return Json{{"on", on}}; }
inline Json placed(const Json &side, Json offset) { return Json{{"side", side}, {"offset", std::move(offset)}}; }
inline void add(Json &to, const Json &from) { // ...from
  for (const auto &[key, v] : from.map()) to.set(key, v);
}
inline void copy(Json &to, const Json &from, const char *key) { // a field that isn't there stays so
  if (from.has(key)) to.set(key, from[key]);
}
inline bool isKey(const Json &m) { return m["t"].is("k.kd") || m["t"].is("k.ku"); }
inline bool isInput(const Json &m) { return isKey(m) || m["t"].is("k.mm") || m["t"].is("k.md") || m["t"].is("k.mu") || m["t"].is("k.wh"); }
inline std::string fixed(double v, int digits) { // toFixed of 0 to 1: halves go up, where printf has them go to the even one
  char b[32];
  const double n = v * (2 << digits), ten = std::pow(10, digits); // the only halves there are: odd ones of these
  if (n == std::floor(n) && std::fmod(n, 2) == 1) v = (std::floor(v * ten) + 1) / ten;
  snprintf(b, sizeof b, "%.*f", digits, v);
  for (char &c : b) if (c == ',') c = '.'; // where people write it so
  return b;
}

// A trackpad's gestures from another computer, done this system's way (kvm.js _onGesture). Who may, its caller asked.
class Gestures {
public:
  struct Options {
    int os = 2; // 0 Mac, 1 Windows, 2 Linux
    bool dockSwipes = true, keys = false; // the Mac's: it takes made-up swipes; all of them as keys
    bool atOnce = false; // Windows with one device: a pinch's steps as one, none beyond what a hand does
    std::function<void(const std::string &, Json)> helper;
    std::function<void(const std::string &)> missionControl;
    std::function<void(std::function<void()>)> launcher;
  };
  Gestures(Clock &clock, Options o) : clock_(clock), o_(std::move(o)), mac_(o_.os == 0), win_(o_.os == 1) {}
  ~Gestures() { clock_.cancel(pinch_); }
  Gestures(const Gestures &) = delete;
  Gestures &operator=(const Gestures &) = delete;
  void on(const Json &m);
  void reset() { zoom_ = 0; }

private:
  void combo(const std::vector<const char *> &codes);
  Clock &clock_;
  const Options o_;
  const bool mac_, win_;
  std::shared_ptr<int> alive_ = std::make_shared<int>();
  double zoom_ = 0;
  bool pinching_ = false;
  int pinch_ = 0;
};

} // namespace kvmpart

// KDE's own moving on Wayland (kdemoves.h): where a window dropped on that edge goes.
struct WindowTo {
  std::string to; // the device's id
  std::optional<double> offset; // over there
  Json displays; // its
};
} // namespace td
