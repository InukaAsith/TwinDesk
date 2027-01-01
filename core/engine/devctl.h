// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The other device's controls on Overview, and this computer's for it (shared/devctl.js, devctl-mesh.js, appinfo.js):
//   dev.do    {do, on?, level?, mode?, id?, stream?}  asks the other side: ring, ringStop, lock, sleep, bluetooth, dnd, volume; a phone also qs, ringer
//   dev.state {can, ringing, bluetooth?, dnd?, volume?, battery?, …}  at the start of every session and whenever something changed
// asks: 1 in our dev.state: we ask (ask: true) while our window shows the other side's controls, so a side asked that way reads its own
// volume, Bluetooth… only then; one without asks (an older TwinDesk, a phone) is told every minute.
// perf: 1: a phone may ask how busy this computer is (perf.ask; perf.h). engine/test/devctl.js holds it against the JavaScript.
#pragma once
#include "json.h"
#include "loop.h"
#include <memory>
#include <optional>
#include <set>

namespace td {

// Which TwinDesk the other device runs: {v: its version, f: [what it has]} in its dev.state.
namespace appinfo {
const std::vector<std::pair<std::string, std::string>> &features(); // id, the words for it
Json::List mine();
int compare(const std::string &a, const std::string &b); // -1, 0, 1; what can't be read is before all others
Json clean(const Json &a); // null: it said none
Json check(const std::string &ours, const Json &remote, bool phone); // {version, older, newer, missing}
} // namespace appinfo

// This computer's own controls: devlocal.h.
class DevControls {
public:
  virtual ~DevControls() = default;
  virtual Json can() const = 0;
  virtual void state(std::function<void(Json)> done) = 0; // {ringing, bluetooth?, dnd?, volume?, battery?, charging?}
  virtual void act(const Json &cmd, std::function<void()> done) = 0;
  virtual void stop() = 0; // the ringing
  std::string ringFrom; // whose it is
  std::function<void()> onStop; // the ringing stopped by itself, or here
};

class DevCtl {
public:
  struct Peer { std::string id, name, os; bool phone() const { return os == "android" || os == "ios"; } };
  struct Outdated { std::string name, version; Json::List missing; bool phone = false; };
  using Shell = std::function<void(const std::string &line, int ms, std::function<void(bool ok)> done)>; // adb shell; ok: it said 0
  struct Hooks {
    std::function<void(const Json &)> send;
    std::function<std::optional<Peer>()> peer; // the session's
    std::string version; // ours
    std::function<std::string(const Json &m)> name; // its name for the ringing; missing: peer's
    std::function<bool()> watching; // our window is on screen; missing: we never ask
    std::function<Shell()> adb; // the phone's wireless debugging while it's ready, else empty
    std::function<void(std::function<void(Json)> done)> perf; // Perf::get, null when it failed; missing: not offered
    std::function<void()> changed;
    std::function<void(const Outdated &)> outdated;
  };
  // shared: one DevControls for every device's (DevCtlSet): a device that goes stops only a ring it started.
  DevCtl(Clock &clock, DevControls *local, Hooks h, bool shared = false);
  ~DevCtl();
  DevCtl(const DevCtl &) = delete;
  DevCtl &operator=(const DevCtl &) = delete;

  void welcome(); // a session
  void closed();
  void message(const Json &m); // dev.state, dev.do, perf.ask
  void act(const Json &cmd); // Overview's buttons
  void look(); // our window came on screen: a fresh state now
  void peek(); // a plugin looks at it: asked at most every half minute
  void tell() { send(true); } // our state, now
  Json app() const; // appinfo::check, null until it says
  Json view() const; // for the window's state: its dev.state with appCheck, null until it says

private:
  bool polls() const;
  bool looking() const;
  void ask();
  void send(bool force);
  void asked(const Json &m);
  void shown(const Json &c, const Json &m);
  void checkApp();
  void tick();
  void perfAsked();
  std::string name(const Json &m) const;
  Clock &clock_;
  DevControls *const local_;
  const Hooks on_;
  const bool shared_;
  bool up_ = false, rang_ = false;
  int64_t askedAt_ = 0, peekedAt_ = 0;
  std::set<std::string> told_;
  std::shared_ptr<Json> remote_;
  std::string mine_; // our last, as text
  int timer_ = 0;
  const std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// Multi-device: one for each device, on its own session; Overview's is the selected one's.
class DevCtlSet {
public:
  struct Hooks {
    std::function<std::string()> selected;
    std::function<void(const std::string &id, const Json &)> send;
    std::function<std::optional<DevCtl::Peer>(const std::string &id)> peer;
    std::string version;
    std::function<bool()> watching; // our window is on screen
    std::function<DevCtl::Shell(const std::string &id)> adb; // asked for the selected one only
    std::function<void(std::function<void(Json)> done)> perf;
    std::function<void()> changed;
    std::function<void(const DevCtl::Outdated &)> outdated;
  };
  DevCtlSet(Clock &clock, DevControls &local, Hooks h);
  ~DevCtlSet();
  void welcome(const std::string &id); // also for those connected already
  void closed(const std::string &id);
  void message(const std::string &id, const Json &m);
  void act(const Json &cmd);
  void look(); // also when another device is selected
  Json view() const;
  Json app() const;
  DevCtl *of(const std::string &id) const;

private:
  Clock &clock_;
  DevControls &local_;
  const Hooks on_;
  std::vector<std::pair<std::string, std::unique_ptr<DevCtl>>> all_;
};

} // namespace td
