// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Lock this computer when the phone goes (General › Security): shared/proximity-lock.js, its desktop part (proximity-lock-desktop.js,
// mac/proximity-lock.js) and Linux's session from logind (proximity-lock-linux.js). When the last phone's connection breaks unexpectedly, or the
// phone moves away by its signal, a question counts down 15 seconds and the computer locks, unless it's cancelled or the phone comes back.
#pragma once
#include "json.h"
#include "loop.h"
#include <set>

namespace td {

class ProximityLock {
public:
  struct Phone { // a session with a device
    std::string id, os, address;
    bool ble = false, authed = false;
    std::shared_ptr<const void> session; // which one; kept, so another can't get its address
    bool phone() const { return authed && !id.empty() && (os == "android" || os == "ios"); }
  };
  struct Hooks {
    std::function<bool()> enabled, awayEnabled;
    std::function<bool(const Phone &)> canLock, released; // released: let go on purpose, by now
    std::function<bool(const Phone &, const std::set<std::string> &away)> canLockAway;
    std::function<void(int seconds, bool away, std::function<void()> cancel, std::function<void()> ready)> show; // ready: it's on the screen
    std::function<void(int seconds)> update;
    std::function<void()> hide, lock;
  };
  ProximityLock(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  ~ProximityLock() { *alive_ = false, clock_.cancel(count_ ? count_->timer : 0); }
  ProximityLock(const ProximityLock &) = delete;
  ProximityLock &operator=(const ProximityLock &) = delete;

  void connected(const Phone &p);
  void movedAway(const Phone &p);
  void cameBack(const std::string &id);
  void disconnected(const Phone &p, bool unexpected);
  void forget(const std::string &id);
  void recheck() { if (count_ && !still()) cancel(); }
  void cancel();
  void reset();
  void shutdown() { stopped_ = true, reset(); }

private:
  struct Count {
    Phone phone;
    bool away;
    int64_t until = -1;
    int timer = 0;
  };
  void begin(const Phone &p, bool away);
  bool still() const;
  bool eligible(const Phone &p) const;
  bool eligibleAway(const Phone &p) const;
  void tick(const std::shared_ptr<Count> &c);
  Clock &clock_;
  const Hooks h_;
  std::map<std::string, Phone> phones_;
  std::set<std::string> away_;
  std::shared_ptr<Count> count_;
  bool stopped_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// Linux's session, from logind: Electron tells no lock there. A monitor tells of changes; the state is asked at once before anything's done.
class LinuxSession {
public:
  struct Hooks {
    std::function<bool(const std::vector<std::string> &args, std::string &out)> call; // gdbus with these, waited for (0.3 s at most); false: it failed
    std::function<std::shared_ptr<void>(const std::vector<std::string> &args, std::function<void(const std::string &line)>, std::function<void()> gone)> monitor; // let go of: it ends
    std::function<void()> reset, change;
  };
  static std::unique_ptr<LinuxSession> watch(Hooks h); // null: logind can't lock this session
  static Hooks real(Loop &loop);
  bool supported() const { return watching_; }
  bool unlocked() const;

private:
  LinuxSession(Hooks h, std::string path, std::string id) : h_(std::move(h)), path_(std::move(path)), id_(std::move(id)) {}
  void available(bool on);
  void line(const std::string &l);
  const Hooks h_;
  const std::string path_, id_;
  bool watching_ = false, asked_ = false;
  std::shared_ptr<void> monitor_;
};

class ProximityGuard { // installProximityLock
public:
  using Phone = ProximityLock::Phone;
  enum Os { Linux, Windows, Mac };
  struct Hooks {
    std::function<const Json &()> settings; // app.proximityLock, app.proximityLockAway
    std::function<std::vector<Phone>()> clients; // every device connected to us
    bool several = false;
    std::function<bool(const Phone &)> paired, occupied, replacing; // replacing: a new connection of the same device is on its way in
    std::function<bool()> canLock; // this computer has something that locks it. Mac: the helper runs
    std::function<bool()> lockedNow; // the system says so itself; may be missing
    std::function<bool()> console;   // the Mac's: the screen is ours and unlocked (ioreg)
    std::function<std::unique_ptr<LinuxSession>(std::function<void()> reset, std::function<void()> change)> session; // Linux
    std::function<void(int seconds, bool away, std::function<void()> cancel, std::function<void()> ready)> show;
    std::function<void(int)> update;
    std::function<void()> hide;
    std::function<void(std::function<void(const std::string &why)>)> lock;
    std::function<bool(const Phone &)> released;
    std::function<void()> change;
    std::function<void(const std::string &)> log;
  };
  ProximityGuard(Clock &clock, Os os, Hooks h);
  ProximityGuard(const ProximityGuard &) = delete;
  ProximityGuard &operator=(const ProximityGuard &) = delete;

  bool supported() const; // General shows the switches
  bool unlocked() const;  // for the question: it isn't shown over a lock screen
  void apply();           // a switch changed; at the start it's called already
  void client(const Phone &p);
  void closed(const Phone &p, bool unexpected) { lock_.disconnected(p, unexpected); }
  void forget(const std::string &id) { lock_.forget(id); } // also Disconnect while it reconnects
  void power(const std::string &what); // suspend, resume, shutdown, lock-screen, unlock-screen; the Mac's user-did-resign-active and user-did-become-active
  void movedAway(const Phone &p) { lock_.movedAway(p); }
  void cameBack(const std::string &id) { lock_.cameBack(id); }
  void cancel() { lock_.cancel(); }
  void bluetoothOff();
  void wifiDown();

  static bool macUnlocked(const std::string &ioreg); // what `ioreg -n Root -d 1` said

private:
  bool ready() const;
  bool allAway(const Phone &p, const std::set<std::string> &away) const;
  const Os os_;
  const Hooks h_;
  bool awake_ = true, locked_ = false, active_ = true;
  std::unique_ptr<LinuxSession> session_;
  bool tried_ = false, works_ = true;
  ProximityLock lock_;
};

} // namespace td
