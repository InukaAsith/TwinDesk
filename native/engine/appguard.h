// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What TwinDesk without Node.js does by who's there and who went: the lock when a phone goes (proximitylock.h) with its question, Lock together
// (locksync.h), unlocking other computers with Windows Hello (unlockclient.h), phones near and away (phonestate.h), and the alerts of a battery,
// of a phone that dropped and of a command that ended (alerts.h). With one device or several, as {linux,windows}/{,mesh/}main.js join them.
#pragma once
#include "alerts.h"
#include "applockprompt.h"
#include "apppart.h"
#include "devlocal.h"
#include "locksync.h"
#include "phonestate.h"
#include "proximitylock.h"
#include "unlockclient.h"

namespace td {

class AppGuard {
public:
  struct Seat { // a device's session at our server
    std::string id, name, os, address;
    bool ble = false, authed = false, meant = false; // meant: it ended because we said so
    std::shared_ptr<const void> session;
  };
  struct Hooks {
    std::string name; // this computer's
    bool several = false, unlocks = false; // unlocks: this edition may unlock others
    std::function<std::vector<Seat>()> seats;
    std::function<std::vector<AppPeer>()> peers; // everybody connected, whichever side came
    std::function<bool(const std::string &id, const std::string &os)> paired;
    std::function<bool(const std::string &id)> arriving; // a new connection of it is on its way in
    std::function<bool(const std::shared_ptr<const void> &session)> released;
    std::function<bool(const std::string &id, const void *socket)> live; // its session's, still open
    std::function<bool(bool ble)> occupied;
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<Json(const std::string &id)> info; // its phone.info
    std::function<std::string(const std::string &id)> known; // the name of one that may not be connected
    std::function<Words()> words;
    std::function<bool()> dark;
    std::function<void(const char *kind, const Json &)> popup;
    std::function<void(const std::string &id)> closeViews; // the phone's screen, apps and camera here
  };
  AppGuard(AppPart part, DevLocal &here, Hooks h);
  ~AppGuard();
  AppGuard(const AppGuard &) = delete;
  AppGuard &operator=(const AppGuard &) = delete;

  // A session at our server.
  void came(const Seat &s);
  void left(const Seat &s, bool unexpected);
  void moved() { tasks_.prune(); }
  void forgot(const std::string &id) { lock_->forget(id), phones_->forget(); }
  void noReturn(const std::string &id) { lock_->forget(id); }
  void removed(const std::string &id); // Forget, here
  // A session either way.
  void welcome(const AppPeer &c);
  void closed(const std::string &id);
  bool message(const Json &m, const AppPeer &from, const void *socket); // true: it was only for this

  void power(const std::string &what); // the shell's
  bool noted(const Json &m);
  bool gate(const std::string &id) { return phones_->gate(id); } // before a window of that phone opens
  void changed(const std::string &section);
  void cancel() { lock_->cancel(); }
  void reset() { lock_->power(""); }
  void bluetoothOff() { lock_->bluetoothOff(); }
  void wifiDown() { lock_->wifiDown(); }
  Json tasks(const std::string &what, const Json &body) { return tasks_.act(what, body); }
  bool call(const std::string &name, const Json &args, Json &answer); // the page's; false: not for this
  void state(Json &o);

private:
  int note(const std::string &title, const std::string &body); // a click opens the window
  std::vector<std::string> computers() const;
  std::unique_ptr<NearBeacon> beacon(std::function<void()> change);
  static BatteryAlerts::Session battery(const Seat &s);
  const AppPart p_;
  const Hooks h_;
  DevLocal &here_;
  BatteryAlerts battery_;
  DisconnectWatch dropped_;
  TaskAlerts tasks_;
  std::unique_ptr<PhoneState> phones_;
  std::unique_ptr<AppLockPrompt> prompt_;
  std::unique_ptr<ProximityGuard> lock_;
  std::unique_ptr<LockSync> together_;
  std::unique_ptr<UnlockClient> unlock_; // Windows
  std::set<int> notes_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
