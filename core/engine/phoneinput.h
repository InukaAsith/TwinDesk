// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a computer's mouse and keyboard do on a phone: */android-keys.js, shared/{phoneinput,phonemodes}.js. Two ways there: scrcpy's
// control (scrcpy.h) and TwinDesk on the phone (PhoneInput); both are a PhoneHand. None of it knows a thread: it lives where
// the pointer does.
#pragma once
#include "json.h"
#include "loop.h"
#include <set>
#include <string_view>

namespace td {

namespace android {
enum Action { Down = 0, Up = 1, Move = 2, HoverMove = 7, HoverExit = 10 }; // MotionEvent's and KeyEvent's
enum Key { Back = 4, Home = 3, AppSwitch = 187, AllApps = 284, Power = 26, Wakeup = 224, Menu = 82, Notification = 83, VolumeUp = 24, VolumeDown = 25, VolumeMute = 164 };
int keycode(const std::string &code); // of a KeyboardEvent.code; 0: none
int meta(const std::string &code); // a modifier's bits

// Keeps the held modifiers, so every key goes with the right meta state.
class KeyState {
public:
  struct Event {
    int keycode, meta; // keycode 0: Android has none for it
  };
  Event event(const std::string &code, bool down);
  int meta() const;
  void clear() { held_.clear(); }
  const std::vector<std::string> &held() const { return held_; } // in the order they went down
  bool shift() const;

private:
  std::vector<std::string> held_;
};
} // namespace android

class PhoneHand {
public:
  virtual ~PhoneHand() = default;
  // At (x, y) of a w × h screen. actionButton: the one pressed or let go of now, buttons: all held (MotionEvent.BUTTON_*).
  virtual void mouse(int action, double x, double y, double w, double h, int actionButton, int buttons) = 0;
  virtual void scroll(double x, double y, double w, double h, double hs, double vs, int buttons = 0) = 0; // notches
  virtual void key(int action, double keycode, double meta = 0, const std::string &text = "") = 0;
  virtual void backOrScreenOn(int action) = 0;
  virtual void stop() = 0;
  virtual bool fingers() const { return false; } // finger() works: held between two calls
  virtual void finger(int /*action*/, int64_t /*which*/, double /*x*/, double /*y*/, double /*w*/, double /*h*/) {}
  virtual void pinch(double /*x*/, double /*y*/, double /*from*/, double /*to*/, bool /*vertical*/) {} // a whole one, without fingers()
  void tap(int keycode, int meta = 0) { key(android::Down, keycode, meta), key(android::Up, keycode, meta); }
};

// What takes a phone's screen over TdStream (phonetake.h), for as long as it's kept. What the phone is told goes back on it, beside the
// way it always had: numbered on both, and the phone does each once and in order, whichever way brings it first (InOrder.kt). So
// neither a lost packet of the one nor the end of the other holds a finger down.
class PhoneLine {
public:
  virtual ~PhoneLine() = default;
  virtual void tell(std::string_view b) = 0; // at most kMost
  static constexpr size_t kMost = 800;
};

// scrcpy's (scrcpy.h), with what only it can.
class PhoneControl : public PhoneHand {
public:
  virtual bool closed() const = 0;
  virtual void touch(int action, int64_t pointer, double x, double y, double w, double h, double pressure = 1, int actionButton = 0, int buttons = 0) = 0;
  virtual void text(const std::string &s) = 0;
  virtual void uhidCreate(int id, int vendor, int product, const std::string &name, const std::string &descriptor) = 0; // a keyboard of ours there
  virtual void uhidInput(int id, const std::string &report) = 0;
};

// Sent as phone.in messages, which TwinDesk on the phone applies itself (its Accessibility service).
class PhoneInput final : public PhoneHand {
public:
  PhoneInput(Clock &clock, std::function<void(const Json &)> send) : clock_(clock), send_(std::move(send)) {}
  ~PhoneInput() override { stop(); }
  void mouse(int action, double x, double y, double w, double h, int actionButton, int buttons) override;
  void scroll(double x, double y, double w, double h, double hs, double vs, int buttons = 0) override;
  void pinch(double x, double y, double from, double to, bool vertical) override;
  void key(int action, double keycode, double meta = 0, const std::string &text = "") override;
  void system(const std::string &name); // back | home | recents | prevApp | notifications | quickSettings
  void backOrScreenOn(int action) override { if (action == android::Down) tap(android::Back); }
  void stop() override;
  bool closed = false;

private:
  Clock &clock_;
  const std::function<void(const Json &)> send_;
  int64_t moved_ = 0;
  int timer_ = 0; // of the scrolls being added up
  double x_ = 0, y_ = 0, h_ = 0, v_ = 0;
};

// ADB or Native, for each thing a computer does with a phone. Each is Auto until picked.
namespace phonemodes {
enum Mode { Auto, ByAdb, Native };
const char *name(Mode m);
Mode picked(const Json &phone, const char *key); // settings.phone.mirror, soundVia
Mode inputPicked(const Json &phone);
Mode resolve(Mode m, bool adbReady, bool nativeOk = true); // what it goes through now
std::set<std::string> caps(const Json &info);
bool need(const Json &phone, bool known, bool setup, bool adbOnly); // wireless debugging, now
} // namespace phonemodes

} // namespace td
