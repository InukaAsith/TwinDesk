// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What plays, and sleep and waking (plays.h, wakes.h), in TwinDesk without Node.js: the system's half of them.
#pragma once
#include "apppart.h"
#include "pcmedia.h"
#include "plays.h"
#include "sockets.h"
#include "wakes.h"
#include <map>

namespace td {

class AppPlays {
public:
  struct Hooks {
    bool several = false;
    std::function<std::string()> active; // the phone the pages show
    std::function<bool()> quiet;         // its Do Not Disturb keeps the call silent, and this computer follows that
  };
  AppPlays(const AppPart &p, Hooks h);
  ~AppPlays();
  AppPlays(const AppPlays &) = delete;
  AppPlays &operator=(const AppPlays &) = delete;

  void welcome(const AppPeer &c); // a phone
  void closed(const std::string &id);
  void apply(); // Audio › Media controls on the Phone page
  bool message(const Json &m, const AppPeer &from);
  void control(const Json &m); // the page's phoneMedia
  Json view() const; // the active phone's; null: none
  bool waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer); // pcMedia
  void call(const Json &call); // Calls › Pause what plays here

  static PcMedia::Hooks media(const AppPart &p); // this computer's

private:
  struct One {
    std::string id;
    std::unique_ptr<PcMedia> media;
    std::unique_ptr<PcNow> pc;
    std::unique_ptr<NowPlaying> phone;
  };
  One &of(const std::string &id);
  std::optional<AppPeer> who(const std::string &id) const;
  void send(const std::string &id, const Json &m) const;
  void cover(const std::string &url, std::function<void(const std::string &)> done);

  const AppPart p_;
  const Hooks h_;
  std::map<std::string, One> all_; // several: by the phone; else one, ""
  std::unique_ptr<Mpris> mpris_;
  std::unique_ptr<OwnMedia> own_;
  std::unique_ptr<PcMedia> here_; // for a call
  std::unique_ptr<CallPause> pause_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class AppWake {
public:
  struct Hooks {
    bool several = false;
    std::function<std::string()> address; // ours, the one another can reach
    std::function<std::vector<std::string>(bool)> sleep;
    std::function<bool(const std::string &id)> back;
    std::function<std::string(const std::string &id)> seen;
    std::function<void(const std::string &address, bool byItself)> invite;
    std::function<Json()> nearby; // the phones
    std::function<bool()> idle, connected; // connected: a computer is
  };
  AppWake(const AppPart &p, Hooks h);

  void welcome(const AppPeer &c);
  bool message(const Json &m, const AppPeer &from) {
    if (!m["t"].is("wol.info")) return false;
    Json x = m;
#ifdef __APPLE__ // mac/wake.js: one that doesn't say where it is is where it's connected from
    if (x["address"].s().empty()) x.set("address", from.address);
#endif
    return wake_.learn(from.deviceId, from.name, from.os, x), true;
  }
  bool call(const std::string &name, const Json &a); // wakePeer, setWake, checkWake
  bool wake(const std::string &id) { return wake_.wake(id); }
  void power(const std::string &what);
  void nearby() { auto_.check(); }  // it may have changed
  void autoPhone() { auto_.kick(); } // its switch was turned on
  void changed() { keep_.update(); } // General's settings
  Json view() const { return wake_.view(); }

private:
  Wake::Hooks wakes();
  const AppPart p_;
  const Hooks h_;
  LoopSockets net_;
  Wake wake_;
  SleepWake sleep_;
  AutoPhone auto_;
  KeepAwake keep_;
};

} // namespace td
