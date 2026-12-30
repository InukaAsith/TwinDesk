// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// This computer's mouse and keyboard on an Android phone: the half of {linux,windows,mac}/{,mesh/}phone-bridge.js that the crossing
// (kvm.h, meshkvm.h) drives, with shared/{phonewake,phonechat,phonetype,uhidkbd,pinch}.js. A phone each.
//
// It lives on Input's thread, with the crossing: the crossing calls handle() straight, and the input goes straight on to the control
// session (a Scrcpy on Input's loop). What it has to know is left here by the main thread's half (know); nothing it does waits
// for that one. Hooks are called on Input's thread too: whoever joins them hands on what's the main thread's.
#pragma once
#include "phoneinput.h"
#include <memory>
#include <optional>
#include <set>
#include <vector>

namespace td {

// A touchpad's pinch: two fingers on the phone's screen, on each side of the pointer along the long side.
class KvmPinch {
public:
  struct At {
    double x, y;
    int buttons;
  };
  struct Screen {
    double w = 0, h = 0, dpi = 0;
    bool operator==(const Screen &o) const { return w == o.w && h == o.h; }
  };
  explicit KvmPinch(Clock &clock) : clock_(clock) {}
  ~KvmPinch();
  bool active() const { return on_ || batch_; } // the pointer and the wheel wait meanwhile
  void feed(PhoneControl *control, PhoneInput *input, const Json &m, const At *at, const Screen *d); // one of the first two, or none
  void cancel();
  void gone() { control_ = nullptr; } // the session it was on

private:
  struct Room {
    double x, y;
    bool vertical;
    double min, max;
  };
  static Room room(const At &at, const Screen &d);
  void down(const At &at, const Screen &d, double v);
  void at(int action);
  void up();
  void flush();
  void end() { flush(), up(); }

  Clock &clock_;
  bool on_ = false, batch_ = false; // fingers down (scrcpy); a stroke being gathered (Accessibility)
  int timer_ = 0, stroke_ = 0;
  PhoneControl *control_ = nullptr;
  PhoneInput *input_ = nullptr;
  Screen d_;
  Room g_{};
  double r_ = 0, from_ = 0, to_ = 0;
  int dir_ = 0;
};

class PhoneKvm {
public:
  enum Os { Linux, Windows, Mac };
  struct State { // as the main thread's half knows it
    std::string state = "off"; // the bridge's: ready, connecting, …
    std::string serial, name;  // adb's; the phone's
    Json display;              // phone.info's: {w, h, dpi}
    Json phone, kvm;           // the settings of those names
    bool swap = false;         // Ctrl and Command, between a Mac and this phone
    bool phoneInput = false;   // TwinDesk there applies phone.in now
    bool typesThere = false;   // …and types, as its on-screen keyboard is hidden (the Mac's)
    bool blocked = false;      // Xiaomi refuses adb's touches
    bool resting = false;      // adb is let go of until it's needed (shared/adbrest.js)
    bool tv = false;           // its caps have 'tv'
    bool a11y = false;         // the phone finds a chat's Send button itself
    std::string app;           // the phone window's in front
    bool finger = false;       // Touch ID or Windows Hello can open it (shared/phonekey.js)
  };
  struct Hooks {
    std::function<void(const Json &)> kvm;   // to the crossing: kvm.accept, kvm.refuse, kvm.home
    std::function<void(const Json &)> send;  // to the phone
    std::function<void(const Json &)> popup; // {key, vars}
    std::function<void()> kick;              // the connection is wanted now
    std::function<void()> change;
    std::function<void(std::function<void()>)> soon; // after what's running now
    // adb's shell. ok: it ran and said yes. A phone that isn't there answers no.
    std::function<void(const std::string &serial, const std::string &line, int ms, std::function<void(bool ok, const std::string &out)>)> shell;
    std::function<void(std::function<void(bool ok)>)> finger;
    std::function<void(const std::string &)> log;
  };
  PhoneKvm(Clock &clock, Os os, bool several, Hooks h);
  ~PhoneKvm();
  PhoneKvm(const PhoneKvm &) = delete;
  PhoneKvm &operator=(const PhoneKvm &) = delete;

  void know(State s) { s_ = std::move(s); }
  // The control session came up, back: after a rest. The caller keeps it until lost() or drop() returned.
  void up(PhoneControl *c, bool back = false);
  void lost();                  // it ended by itself
  void drop() { set(nullptr); } // it's ended from here, the pointer stays (a rest, a move onto the cable)

  void handle(const Json &m); // the crossing's: kvm.*, k.*
  bool driving() const { return k_.has_value(); }
  bool canBeDriven() const { return control_ && !control_->closed() && s_.display.kind() == Json::Object; }
  void end(bool tell); // the pointer leaves the phone. tell: the crossing doesn't know yet
  PhoneInput &input() { return input_; }

private:
  struct Drive {
    int n; // which crossing
    Json route;
    double x, y;
    std::string side;
    double push = 0;
    int buttons = 0;
    bool mouse = true, locked = false;
  };
  struct Lock {
    bool locked, secure;
  };
  struct Uhid { // a hardware keyboard of ours on the phone
    bool made = false;
    int mods = 0;
    std::vector<int> keys; // held, oldest first
  };
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  PhoneHand *hand();
  bool byControl() { return !viaPhone() && control_ && !control_->closed(); }
  bool viaPhone() const { return s_.phone["input"].is("phone"); }
  const char *inputMode() const { return viaPhone() ? "phone" : s_.phone["input"].is("adb") && s_.phone["inputPicked"] ? "adb" : "auto"; }
  bool tvAdb() const { return os_ == Windows && several_ && s_.phone["tvAdb"].kind() == Json::Bool && s_.phone["tvAdb"].num() != 0 && !strcmp(inputMode(), "adb") && s_.tv; }
  std::optional<KvmPinch::Screen> display() const;
  void set(PhoneControl *c);
  void later(int route, int ms, std::function<bool()> still);
  void popup(const char *key) { h_.popup(Json{{"key", key}}); }

  void take(const Json &m);
  void pointer(bool on);
  void hover();
  void move(const Json &m);
  void goHome();
  void button(const Json &m);
  void wheel(const Json &m);
  void key(const Json &m);
  bool enter(const std::string &code);
  bool uhid(bool on, const std::string &code, bool down);
  std::string report() const;
  std::string typed(const std::string &code, bool down, const Json &ch);
  void gesture(const Json &m);

  // The screen on for the pointer, and the PIN pad when it's locked.
  void wake();
  void wakeNow();
  bool padKey(const std::string &code, bool down);
  void check(const std::string &serial, int crossing, bool entered, int turn, int tries);
  void say(const char *key);
  void lock(const std::string &serial, std::function<void(std::optional<Lock>)> then);
  void openPad(const std::string &serial, bool again, std::function<void()> then);

  Clock &clock_;
  const Os os_;
  const bool several_;
  const Hooks h_;
  State s_;
  PhoneInput input_;
  PhoneControl *control_ = nullptr;
  int controls_ = 0; // which session
  std::optional<Drive> k_;
  int crossings_ = 0;
  android::KeyState keys_;
  KvmPinch pinch_;
  Uhid uhid_;
  bool enterEaten_ = false, entered_ = false;
  std::set<std::string> swallowed_;              // the Mac's: their releases go too
  std::map<std::string, std::string> pressed_;   // the key it went as
  int64_t pointerAt_ = 0, openAt_ = 0;
  int pointerTimer_ = 0, padTimer_ = 0;
  int pad_ = 0, turn_ = 0; // the crossing whose PIN pad is up; keys typed there
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
