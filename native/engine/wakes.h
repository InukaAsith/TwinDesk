// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Sleep and waking, one to one with today's:
//   Wake       a paired computer is woken with a magic packet; each side says how it can be (linux|windows/wake.js)
//   SleepWake  going to sleep ends the sessions here, waking invites them back (shared/sleepwake.js, mesh/sleepwake.js)
//   KeepAwake  the display stays on while another computer is connected (shared/keepawake.js)
//   AutoPhone  a paired phone that comes near is asked to connect (shared/autophone.js)
// engine/test/wakes.js holds them against the JavaScript.
#pragma once
#include "json.h"
#include "loop.h"
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace td {

class Wake {
public:
  struct Hooks {
    std::function<Json()> peers; // settings.wake.peers
    std::function<void(const Json &)> save;
    std::function<void()> change;
    std::function<std::vector<std::string>()> macs; // this computer's
    std::function<std::string()> address;           // the one another can reach
    std::function<std::vector<std::string>()> broadcasts;
    std::function<void(const std::vector<std::string> &packets, const std::vector<std::string> &hosts)> cast; // to ports 9 and 7 of each
    std::function<void(std::function<void(const std::string &why, const Json &adapters)>)> look; // [{name, armed, magic}]
    std::function<void(bool on, std::function<void(const std::string &why)>)> turn; // as administrator
    std::function<void(const std::string &)> log;
    std::string declined; // the administrator prompt was, in words
  };
  Wake(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  ~Wake() { *alive_ = false; }
  Wake(const Wake &) = delete;
  Wake &operator=(const Wake &) = delete;

  Json info() const; // wol.info, to each that connects
  void learn(const std::string &id, const std::string &name, const std::string &os, const Json &m); // the other's
  bool wake(const std::string &id); // false: we never learned how
  void check(std::function<void()> then = nullptr); // may this computer be woken
  void set(bool on);
  Json view() const;

  static std::string magic(const std::string &mac);
  static bool isMac(const std::string &s);
  // The system's.
  static std::vector<std::string> ownMacs();
#ifdef __linux__
  static Json adapters(const std::string &net = "/sys/class/net");
  static std::string script(const Json &adapters, bool on); // for root; "": no adapter
#endif

private:
  Clock &clock_;
  const Hooks h_;
  bool checked_ = false, busy_ = false;
  Json on_, adapters_ = Json::List{};
  std::string error_, last_;
  int64_t lastAt_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class SleepWake {
public:
  struct Hooks {
    std::function<std::vector<std::string>(bool)> sleep; // ends the sessions of those that came to us, and says whose; false: hellos are welcome again
    std::function<bool(const std::string &id)> back; // it's here again (one device at a time: anyone is)
    std::function<std::string(const std::string &id)> address; // where it's seen, "": nowhere
    std::function<void(const std::string &address)> invite;
    std::function<void(const std::string &)> log;
    bool several = false;
  };
  SleepWake(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  ~SleepWake() { clock_.cancel(timer_); }
  SleepWake(const SleepWake &) = delete;
  SleepWake &operator=(const SleepWake &) = delete;
  void suspend(), resume();

private:
  void look();
  Clock &clock_;
  const Hooks h_;
  std::vector<std::string> guests_, waiting_;
  int64_t until_ = 0;
  int timer_ = 0;
};

class KeepAwake {
public:
  KeepAwake(Clock &clock, std::function<bool()> want, std::function<void(bool)> hold);
  ~KeepAwake();
  KeepAwake(const KeepAwake &) = delete;
  KeepAwake &operator=(const KeepAwake &) = delete;
  void update();

private:
  void again();
  Clock &clock_;
  const std::function<bool()> want_;
  const std::function<void(bool)> hold_;
  bool on_ = false;
  int timer_ = 0;
};

class AutoPhone {
public:
  struct Hooks {
    std::function<bool()> on;     // the setting
    std::function<Json()> nearby; // [{id, name, address, connected, usb, free}]
    std::function<bool()> idle;   // no session here (several devices: always)
    std::function<void(const std::string &address)> invite;
    std::function<void(const std::string &)> log;
  };
  AutoPhone(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  ~AutoPhone() { *alive_ = false; }
  AutoPhone(const AutoPhone &) = delete;
  AutoPhone &operator=(const AutoPhone &) = delete;
  void check();  // who's nearby changed
  void awake();  // from sleep
  void kick() { seen_.clear(), check(); } // the switch was turned on

private:
  struct Seen { int64_t goneAt = 0; bool had = false; }; // had: it was connected since it came
  std::string free(const std::string &id) const; // its address
  Clock &clock_;
  const Hooks h_;
  std::map<std::string, Seen> seen_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
