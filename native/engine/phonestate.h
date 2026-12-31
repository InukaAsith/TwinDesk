// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What each connected phone says about itself that this computer follows: Do Not Disturb, and near or away (shared/phonestate.js,
// docs/phone-state.md), with the Bluetooth announcement a phone measures for it (shared/near.js). Nothing runs until a phone asks.
// test/phonestate.js holds it against today's. On the main thread.
#pragma once
#include "json.h"
#include "quiet.h"
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace td {

class NearBeacon {
public:
  static constexpr int64_t kStepMs = 5 * 60000;
  static constexpr int kRetryMs = 60000, kAskMs = 8000;
  struct Hooks {
    // The helper's bleNear; done: later, "on", "btoff" or "cant". none: there's no helper.
    std::function<void(const Json &args, std::function<void(const std::string &state)> done)> ask;
    std::function<bool()> allowed; // General › Bluetooth
    std::function<void()> change;
    std::function<int64_t()> now; // Date.now()
    std::function<std::string()> key; // 32 random bytes
  };
  NearBeacon(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  ~NearBeacon() { stop(); }
  void start();
  void stop();
  void newKey(); // a phone was forgotten: what it knew is worth nothing from now on
  void apply() { look(); }
  void ready() { if (on_) sent_ = -1, look(); } // the helper started again: it forgot it
  void said(const Json &m); // its ble.near
  Json message() const;
  static std::string token(const std::string &key, int64_t n); // 16 bytes

private:
  void quiet();
  void say(const std::string &state);
  void look();
  void later();
  Clock &clock_;
  const Hooks h_;
  bool on_ = false;
  std::string state_ = "off", key_; // starting, on, off (Bluetooth is off in TwinDesk), btoff (the radio), cant
  int64_t sent_ = -1;
  int gen_ = 0, timer_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class PhoneState {
public:
  struct Hooks {
    std::function<const Json &()> settings;
    std::function<void(const std::string &id, const Json &)> send;
    std::function<std::string(const std::string &id)> name;
    std::function<Json(const std::string &id)> info; // its phone.info, null: it hasn't said
    std::function<void()> change;
    std::function<void(const std::string &key, const Json &vars)> popup;
    std::function<void(const std::string &id)> close; // its screen, apps and camera here
    std::function<void(const std::string &id)> movedAway, cameBack; // proximitylock.h's
    std::function<std::unique_ptr<NearBeacon>(std::function<void()> change)> beacon;
  };
  explicit PhoneState(Hooks h);
  void started(const std::string &id); // Android only, these all
  void closed(const std::string &id);
  bool message(const std::string &id, const Json &m); // near.want, near.state
  bool gate(const std::string &id); // before a window of its opens
  void apply();
  void forget() { if (beacon_) beacon_->newKey(); }
  void stop();
  Json view() const;
  NearBeacon *beacon() { return beacon_.get(); }

private:
  struct Lock {
    bool near_ = false;
    std::string why;
  };
  struct State {
    bool near_ = false, hold = false, screen = false;
    std::string why;
    std::unique_ptr<Lock> lock;
  };
  struct Unit {
    bool want = false, byBeacon = false;
    std::shared_ptr<State> state;
  };
  using Units = std::vector<std::pair<std::string, Unit>>;
  bool dndOn() const { return h_.settings()["notifs"]["followDnd"].is(true); }
  bool lockOn() const { return h_.settings()["app"]["proximityLockAway"].is(true); }
  Unit *unit(const std::string &id);
  void need();
  void tell(const std::string &id, const Unit &u);
  void tellAll(const char *t, bool on, bool &said);
  const Hooks h_;
  Units units_;
  bool lockSaid_, dndSaid_;
  std::unique_ptr<NearBeacon> beacon_;
};

} // namespace td
