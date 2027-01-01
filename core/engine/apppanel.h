// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's app windows with the phone's own screen dark (Phone › Keep the screen off): mac/app-panel.js. The control session, which
// has the phone's real display, wakes it and turns its panel off once the app draws in its window here.
#pragma once
#include "adb.h"
#include <optional>
#include <set>

namespace td {

class AppPanel {
public:
  struct Control { // the control session now. n: 0 none
    int n = 0;
    std::string serial;
    bool closed = false;
  };
  struct Phone { // who is connected. session: another number for each time
    std::string id;
    int session = 0;
    bool android = false, up = false;
  };
  struct Hooks {
    std::function<Control()> control;
    std::function<std::optional<Phone>()> phone;
    std::function<std::string()> serial; // the bridge's
    std::function<void(int n)> wake;     // KEYCODE_WAKEUP through it
    std::function<void(int n, bool on)> power;
    std::function<void(const std::string &serial, const std::string &line, int ms, Adb::Done)> shell;
  };
  struct Owner {
    std::string id, serial;
    int session = 0, control = 0;
  };
  struct Lease : Owner {
    std::set<int> views;
    bool off = false, wakeSent = false, manual = false;
  };
  using Held = std::shared_ptr<Lease>;
  using Live = std::function<bool()>;
  AppPanel(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}

  std::optional<Owner> capture() const;
  bool wake(const Owner &o);
  Held begin(int view); // null: no control session
  bool owns(const Held &l) const { return l && l == now_ && matches(*l); }
  bool stale() const { return now_ && !owns(now_); }
  void retry(const Held &l) { if (owns(l)) l->wakeSent = false; }
  // Not inside the call. waiting: said once, when it's up to the person to unlock it.
  void waitUnlocked(const Held &l, Live live, std::function<void()> waiting, std::function<void(bool)> done);
  // Until `pkg` is on that display.
  void waitForApp(const std::string &serial, const std::string &pkg, std::function<std::optional<int>()> display, Live live, std::function<void(bool)> done);
  bool off() const { return owns(now_) && now_->off; }
  bool blank(const Held &l, int view);
  bool toggle();
  bool remove(int view);
  bool release(); // true: its screen is on again

private:
  bool matches(const Owner &o) const;
  bool restore();
  void dark() { h_.power(now_->control, false), now_->off = true; }
  Clock &clock_;
  const Hooks h_;
  Held now_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
