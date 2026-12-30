// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's mouse and keyboard on a phone or tablet: the driving in {linux,windows}/phone-bridge.js, shared/{pinch,phonetype,
// phonewake}.js. A phone doesn't take the crossing's messages itself: what Kvm would send it comes here (its hook `phone`), and
// here it's answered, the pointer is kept, and each thing goes to the phone by a PhoneHand (phoneinput.h).
// It lives on input's thread with the crossing (KvmInput::Options::phone). engine/test/phonedrive.js holds it against the JavaScript.
#pragma once
#include "phoneinput.h"
#include <optional>

namespace td {

// Two fingers on the phone for a touchpad's pinch.
class Pinch {
public:
  explicit Pinch(Clock &clock) : clock_(clock) {}
  ~Pinch() { cancel(); }
  struct At {
    double x, y;
    int buttons;
  };
  struct Display {
    double w = 0, h = 0, dpi = 0; // w 0: not known
  };
  void feed(PhoneHand *hand, const Json &m, const At *at, const Display &d); // k.ge, g "zoom"
  bool active() const { return down_ || stroke_; }
  void cancel();

private:
  struct Room {
    double x, y, min, max;
    bool vertical;
  };
  static Room room(const At &at, const Display &d);
  void touch(PhoneHand *hand, const At &at, const Display &d, double v, double k);
  void down(PhoneHand *hand, const At &at, const Display &d, double v);
  void both(int action);
  void up();
  void stroke(PhoneHand *hand, const At &at, const Display &d, double v, double k);
  void flush();
  void end() { flush(), up(); }

  struct Stroke { // without fingers held: one for every bit of pinching
    Room room;
    int way;
    double from, to;
    int timer;
  };
  Clock &clock_;
  PhoneHand *hand_ = nullptr;
  Display d_;
  Room room_{};
  double r_ = 0;
  bool down_ = false;
  int timer_ = 0;
  std::optional<Stroke> stroke_;
};

class PhoneDrive {
public:
  struct Phone { // the one that's connected
    std::string id;           // empty: none
    Pinch::Display display;   // phone.info's
    bool ble = false;
    bool input = false;       // TwinDesk there may press and type (phone.input)
    std::string app;          // in front there (phone.activeApp); its Accessibility answers, as only that knows it
  };
  struct Hooks { // on the thread it lives on
    std::function<void(const Json &)> send;   // to the phone
    std::function<void(const Json &)> answer; // to the crossing, as if from the phone: to be given it later, never inside this call
    std::function<void(const Json &)> popup;  // {key, vars}
    std::function<void(bool)> driving;
  };
  PhoneDrive(Clock &clock, Json settings, Hooks h); // settings: phone, kvm, keys
  ~PhoneDrive();
  PhoneDrive(const PhoneDrive &) = delete;
  PhoneDrive &operator=(const PhoneDrive &) = delete;

  void phone(Phone p);
  void settings(Json s) { s_ = std::move(s); }
  void control(PhoneHand *hand); // through wireless debugging, while it's ready; it stays the caller's
  void message(const Json &m); // kvm.take, k.*, …
  bool driving() const { return at_.has_value(); }
  void stop(bool tell); // tell: the crossing doesn't know yet that it's over

private:
  struct At {
    Json route;
    double x, y;
    std::string side;
    double push = 0;
    int buttons = 0;
    bool mouse = true, locked = false;
  };
  PhoneHand *hand();
  bool byPhone() const { return phonemodes::inputPicked(s_["phone"]) == phonemodes::Native; }
  void take(const Json &m);
  void move(const Json &m);
  void button(const Json &m);
  void wheel(const Json &m);
  void key(const Json &m);
  void gesture(const Json &m);
  void hover();
  void pointer(bool on);
  void home();

  Clock &clock_;
  Json s_;
  const Hooks h_;
  Phone p_;
  PhoneInput input_;
  PhoneHand *control_ = nullptr;
  Pinch pinch_;
  std::optional<At> at_;
  android::KeyState keys_;
  std::vector<std::string> held_; // modifiers, in the order they went down
  std::map<std::string, std::string> pressed_; // a key here → the one pressed for it there
  bool enterEaten_ = false;
  int64_t pointed_ = 0;
  int pointer_ = 0;
};

} // namespace td
