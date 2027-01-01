// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio both ways: linux/sound.js. Its own connections, independent of the screen. Other → here: we answer
// `audio.offer {dir:'m2w'}` while "Play <name>'s sound" is on (our `audio.policy`). Here → other: we offer `dir:'w2m'` while
// "Send this computer's sound" is on and the other side's `audio.policy` accepts. Speaks as the guest does; the one that hosts
// has role.h between. What connects, captures and plays (today's hidden window) is a program of its own behind the hooks.
// engine/test/sound.js holds it against the JavaScript.
#pragma once
#include "soundroute.h"
#include <memory>

namespace td {

class Sound {
public:
  using Captured = std::function<void(bool ok, const std::string &labelOrError)>;
  struct Hooks {
    std::function<bool()> connected;
    std::function<void(const Json &)> send;
    std::function<Json()> current; // the device it's with, {deviceId, name}, while connected; else null
    std::function<Json &()> cfg; // settings.audio
    std::function<void()> save, change;
    // This computer's sound without TwinDesk's own playback (linux/loopback.js), counted. `Captured` comes a turn later.
    std::function<void(Captured)> acquire;
    std::function<void()> release;
    std::function<void(bool)> setMute; // Mute while sending: the speakers quiet, the capture goes on
    // The sound program: started and ended here, and told. It says `ready` first (fromWin).
    std::function<void()> open, close;
    std::function<void(const Json &)> toWin;
    std::function<void()> soon; // call idle() 30 s from now, instead of one asked for before
    // These may be missing.
    std::function<std::string()> id; // several devices: the one this Sound is for
    std::function<bool(const std::string &device, const char *dir)> consent; // … and its own pair of switches
    std::function<bool()> sends; // … whether this one's sound goes to it (soundmesh.h), instead of the Send switch
    std::function<bool()> carried; // the Mac: its sound goes with its screen now, so not here too; apply() when that changes
    std::function<Json()> ice; // a phone on the USB cable (or over Tailscale): WebRTC through its relay
    std::function<std::string()> at; // the other device's address, where UDP gets to it: the sound lane (docs/protocol.md). "": not
    std::function<void(const std::string &)> log;
  };
  explicit Sound(Hooks h);
  Sound(const Sound &) = delete;

  void welcome();
  void closed(const std::string &name = "");
  void message(const Json &m); // audio.*
  void fromWin(const Json &m); // {t} for the peer; {receiving, sending, error, info?}; {ready}
  void gone(); // the program ended by itself
  void idle();
  void apply(); // after welcome, a policy from the other side, or a settings change

  Json view();
  void setSpeakers(const Json &list) { routes_.setOwn(list); }
  bool setRoute(const std::string &dir, const Json &outs); // null: System default

private:
  bool on(const char *key);
  std::string who();
  void log(std::initializer_list<std::string> a);
  void stopSend(bool tell);
  void toWin(const Json &m);
  Json placed(Json m) { // with where it is
    if (const std::string a = on_.at ? on_.at() : ""; !a.empty() || m.has("at")) m.set("at", a); // never the other one's word
    return m;
  }
  Json ice() { return on_.ice ? on_.ice() : Json(); }

  const Hooks on_;
  SoundRoutes routes_;
  bool win_ = false, ready_ = false;
  std::vector<Json> queue_; // messages for the program until it is ready
  bool accepts_ = false; // the other side's audio.policy (it plays our sound)
  int session_ = 0, sending_ = 0; // sending_: the session while our sender runs
  bool loop_ = false; // … and it has the capture
  bool receiving_ = false, sends_ = false; // as the program says
  std::string error_;
  int saidSync_ = -1; // Keep speakers in sync, as last said to it while sending
  std::string lastApply_; // the last apply() decision logged
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);

public:
  ~Sound() { *alive_ = false; }
};

} // namespace td
