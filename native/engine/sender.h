// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Every `rtc2` video session this computer sends (its screen: one per app window): linux/sender.js. Session numbers come
// from one counter, since the other side routes `rtc2.ice` / `rtc2.stop` by session. Answers and candidates are routed
// here. What captures and sends (today's hidden window: native/screen/rtc.cpp) is behind the hooks.
// engine/test/sender.js holds it against the JavaScript.
#pragma once
#include "json.h"
#include <functional>
#include <map>
#include <set>

namespace td {

class Sender {
public:
  struct Hooks {
    std::function<bool()> connected;
    std::function<void(const Json &)> send;
    std::function<std::string()> peerOs;
    std::function<void(const Json &)> toWin; // start, rtc2.answer, rtc2.ice, rtc.detail, inset, geometry, stop
    std::function<void(int session, const std::string &status, const std::string &error)> state;
    std::function<void(int session, const Json &)> stats;
    // These may be missing.
    std::function<const void *()> screenSocket; // the connection that carries the viewer's screen session
    std::function<std::string()> codec; // Share screen › Encoder
    std::function<Json()> ice; // a phone on the USB cable (or over Tailscale): WebRTC through its relay
  };
  explicit Sender(Hooks h) : on_(std::move(h)) {}

  void message(const Json &m, const void *ws = nullptr); // rtc2.answer, rtc2.ice, rtc.detail
  void closed();
  void fromWin(const Json &m); // rtc2.offer, rtc2.ice; {state} and {stats} with their session

  // opts: {sourceId, width, height, follow?, inset?, mbps, fps?, audio?, offer: {kind, wid?}} → session number
  int start(Json opts, int session = 0, bool begin = true); // session: this one, whose TdStream came to nothing. begin false: it's begun elsewhere (TdStream)
  void inset(int session, const Json &inset);
  void windowGeometry(int session, const Json &info); // KDE's: how its menus lie over it
  void stop(int session, bool tell = true);

  int number() { return ++counter_; } // for a session that goes another way (TdStream)
  bool live(int session) const { return live_.count(session) != 0; }

private:
  bool ours(const Json &m) const;
  int of(const Json &m) const; // its session, if it's one that lives; 0

  const Hooks on_;
  int counter_ = 0;
  std::set<int> live_; // sessions started and not stopped
  std::map<int, const void *> detailOwners_; // physical socket for each Android full-screen viewer
  std::set<int> windows_; // the live sessions that are app windows (tagged win: 'send')
};

} // namespace td
