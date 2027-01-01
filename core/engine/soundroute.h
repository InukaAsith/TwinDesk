// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Sound routing per edge (Audio › the mixer): shared/sound-route.js. On which of a computer's speakers another computer's
// sound plays, and how loud on each, several at once. One copy per edge, inside Sound (sound.h).
// The receiver owns the route: settings.audio.routes[sender id] = [{id, vol}]. Either side edits it: the receiver on its own
// page, the sender from its mixer with `audio.route {outs}`. The receiver keeps it, plays it and tells the sender what it has:
// `audio.outs {outs: [{id, name}], route, lat}`. No route: the default speakers at the Volume.
// Keep speakers in sync: the sender says `audio.route {sync: ms}` to every receiver; each holds its playback to that delay.
// engine/test/sound.js holds it against the JavaScript.
#pragma once
#include "json.h"
#include <functional>

namespace td {

namespace soundroute {
constexpr int kSyncMs = 200;
double number(const Json &m, const char *k); // Number(m[k]); a missing one: NaN
Json normOuts(const Json &v); // [{id, vol, delay?}] or null (not a route)
Json normList(const Json &v); // the speakers a sound window lists: [{id, name, def?}]
Json normRoutes(const Json &v); // settings.audio.routes: {sender id: [{id, vol}]}
double normSync(const Json &m, const char *k);
int normBuffer(const Json &v); // settings.audio.buffer, ms of the received sound held back: Low latency, Balanced, Steady (#501)
bool sameHeadset(const Json &a, const Json &b); // one Bluetooth headset connected to both devices (#764)
} // namespace soundroute

class SoundRoutes {
public:
  struct Hooks {
    std::function<void(const Json &)> send, toWin; // to the peer; to the sound program
    std::function<std::string()> peerId; // the peer's device id ("" unknown)
    std::function<Json &()> cfg; // settings.audio
    std::function<void()> save, change, shared; // shared: duplicateSend() changed
    std::function<bool()> receiving; // its sound plays here now
  };
  explicit SoundRoutes(Hooks h) : on_(std::move(h)) {}

  void push(); // the program: where and when to play the peer's sound
  void onRoute(const Json &m); // audio.route from the sender: its pick of our speakers, and/or its sync
  bool setLocal(const Json &outs); // our own page's pick (To this computer), or the sender's: kept, played, said
  bool clear(); // System default: no route of ours for its sound
  void onOuts(const Json &m); // audio.outs from the receiver
  void onWin(const Json &info); // the program's speakers and the delay heard
  void setOwn(const Json &list); // our speakers as the settings window lists them
  bool duplicateSend(); // sending would only bring our sound a second time to a headset it reaches already (#764)
  void tell(bool force = false); // to the sender: our speakers, its route and the delay
  bool setRemote(const Json &outs); // from the sender's mixer: the receiver's speakers for our sound
  bool clearRemote(); // … the receiver back on its system default
  void sayingSync(bool on); // ours to send: Keep speakers in sync
  void reset(); // the link went
  void hello(); // the link is up again: what we have, said once more
  void view(Json &into); // remote, local

private:
  Json route(); // of the peer's sound here, or null
  Json playing(); // what plays: the route, else the default speaker at the Volume
  const Json &speakers() const { return local_["outs"].list().empty() ? own_ : local_["outs"]; }
  void said();
  static Json none() { return Json{{"outs", Json::List{}}, {"lat", 0}}; }

  const Hooks on_;
  bool shared_ = false; // duplicateSend(), as last said
  Json remote_; // what the receiver told us: {outs, route, lat, custom, choose}
  Json local_ = none(); // what our program plays the peer's sound on
  Json own_ = Json::List{};
  double sync_ = 0; // the sender's Keep speakers in sync (ms), for its sound here
  std::string told_;
};

} // namespace td
