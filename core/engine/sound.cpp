// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "sound.h"
#include "js.h"

namespace td {

namespace {
const char *yes(bool b) { return b ? "true" : "false"; }
std::string said(const Json &m, const char *k) { return m.has(k) ? js::str(m[k]) : "undefined"; }
} // namespace

Sound::Sound(Hooks h)
    : on_(std::move(h)), routes_({[this](const Json &m) { on_.send(m); }, [this](const Json &m) { toWin(m); },
                             // The mixer: which of our speakers its sound plays on, and its speakers ours.
                             [this] {
                               const std::string d = on_.current()["deviceId"].s();
                               return !d.empty() ? d : on_.id ? on_.id() : "";
                             },
                             on_.cfg, on_.save, on_.change, [this] { apply(); }, [this] { return receiving_; }}) {}

void Sound::welcome() {
  log({"with", who()});
  accepts_ = false;
  apply();
  routes_.hello(); // our speakers, said at once (the mixer lists them before any sound)
}

void Sound::closed(const std::string &name) {
  log({"left", !name.empty() ? name : who()});
  accepts_ = false;
  stopSend(false);
  toWin(Json{{"t", "stop-all"}});
  routes_.reset();
  saidSync_ = -1;
  if (win_) on_.soon(); // it goes unless it is back by then
}

void Sound::message(const Json &m) {
  const Json &t = m["t"], &dir = m["dir"];
  if (t.is("audio.policy")) {
    const bool accept = m["accept"].yes();
    log({"policy from", who(), "accept", yes(accept)});
    if (accept == accepts_) return; // apply() answers with our policy: only on a change, or the two sides echo forever
    accepts_ = accept;
    apply();
  } else if (t.is("audio.offer")) {
    const bool take = dir.is("m2w") && on("receive") && (m["sdp"].kind() == Json::String || m.has("lane"));
    log({"offer from", who(), "dir", said(m, "dir"), "session", said(m, "session"), take ? "answering" : "ignored (Play is off for it)"});
    if (!take) return;
    Json x = m;
    x.set("ice", ice());
    toWin(placed(std::move(x)));
  } else if (t.is("audio.answer")) {
    const bool take = dir.is("w2m") && sending_ && m["session"].is(sending_);
    log({"answer from", who(), "session", said(m, "session"), take ? "" : "(not ours: ignored)"});
    if (take) toWin(m);
  } else if (t.is("audio.ice")) toWin(m);
  else if (t.is("audio.route")) routes_.onRoute(m); // the sender's pick of our speakers, its sync
  else if (t.is("audio.outs")) routes_.onOuts(m); // the receiver's speakers for our sound
  else if (t.is("audio.stop")) {
    log({"stop from", who(), "dir", said(m, "dir")});
    if (dir.is("m2w")) toWin(m);
  }
}

void Sound::fromWin(const Json &m) {
  if (!win_) return;
  if (m.has("t")) {
    const Json &t = m["t"];
    if (!t.is("audio.offer") && !t.is("audio.answer") && !t.is("audio.ice")) return;
    Json x = m;
    if (t.is("audio.offer") && js::truthy(on_.cfg()["buffer"])) x.set("buffer", on_.cfg()["buffer"]); // a phone plays with ours
    return on_.send(x);
  }
  if (m["ready"]) {
    ready_ = true;
    Json v{{"t", "volume"}};
    if (on_.cfg().has("volume")) v.set("volume", on_.cfg()["volume"]);
    toWin(v);
    routes_.push();
    for (const Json &q : std::exchange(queue_, {})) on_.toWin(q);
    return;
  }
  const bool receiving = js::truthy(m["receiving"]), sends = js::truthy(m["sending"]);
  const std::string error = js::truthy(m["error"]) ? js::str(m["error"]) : "";
  const bool started = receiving && !receiving_;
  if (receiving != receiving_ || sends != sends_ || error != error_) log({"state with", who(), "receiving", yes(receiving), "sending", yes(sends), error.empty() ? "" : "error " + error});
  receiving_ = receiving, sends_ = sends, error_ = error;
  if (js::truthy(m["info"])) routes_.onWin(m["info"]);
  if (started) routes_.tell(true); // its sound plays here: our speakers to it
  on_.change();
}

// Send / Play for the device the sound is with. With several devices the Audio page's switches are the selected device's pair;
// each device's sound goes by its own (#245).
bool Sound::on(const char *key) {
  if (on_.carried && !strcmp(key, "send") && on_.carried()) return false;
  if (on_.sends && !strcmp(key, "send")) return on_.sends();
  const std::string device = on_.current()["deviceId"].s();
  if (on_.consent && on_.current().kind() != Json::Null) return on_.consent(device, !strcmp(key, "send") ? "out" : "in");
  return js::truthy(on_.cfg()[key]);
}

void Sound::apply() {
  const bool connected = on_.connected(), receive = on("receive");
  if (connected) on_.send(Json{{"t", "audio.policy"}, {"accept", receive}});
  if (!receive) toWin(Json{{"t", "audio.stop"}, {"dir", "m2w"}});
  Json v{{"t", "volume"}};
  if (on_.cfg().has("volume")) v.set("volume", on_.cfg()["volume"]);
  toWin(v);
  routes_.push();
  const bool same = routes_.duplicateSend(), send = on("send");
  const bool want = connected && send && accepts_ && !same; // the same headset there and here has it already (#764)
  on_.setMute(js::truthy(on_.cfg()["muteLocal"]));
  const std::string line = "with " + who() + ": connected " + yes(connected) + ", play " + yes(receive) + ", send " + yes(send) + ", they accept " + yes(accepts_) + ", same headset " + yes(same) + " -> " +
                           (want ? "sending" : "not sending");
  if (line != lastApply_) log({lastApply_ = line});
  if (want && !sending_) {
    const int me = sending_ = ++session_;
    loop_ = false;
    on_.acquire([this, me, alive = alive_](bool ok, const std::string &said) {
      if (!*alive) return;
      if (ok) {
        if (sending_ != me) return on_.release();
        loop_ = true;
        return toWin(placed(Json{{"t", "start-send"}, {"session", me}, {"label", said}, {"ice", ice()}}));
      }
      if (sending_ != me) return;
      log({"capture failed:", said});
      error_ = "Sending this computer’s sound: " + said;
      on_.change();
    });
  } else if (!want && sending_) stopSend(true);
  // Keep speakers in sync: said to it while we send, again when it changes.
  const int sync = want ? int(js::truthy(on_.cfg()["sync"])) : -1;
  if (sync >= 0 && sync != saidSync_) routes_.sayingSync(sync == 1);
  saidSync_ = sync;
  on_.change();
}

std::string Sound::who() {
  const Json c = on_.current();
  const std::string &device = c["deviceId"].s();
  if (!device.empty()) return (c["name"].s().empty() ? "?" : c["name"].s()) + " (" + js::cut(device, 8) + ")";
  const std::string id = on_.id ? on_.id() : "";
  return id.empty() ? "nobody" : "(" + js::cut(id, 8) + ", not connected)"; // the device this Sound is for
}

void Sound::log(std::initializer_list<std::string> a) {
  if (!on_.log) return;
  std::string o = "[sound]";
  for (const auto &x : a) if (!x.empty()) o += " " + x;
  on_.log(o);
}

void Sound::stopSend(bool tell) {
  if (!sending_) return;
  if (std::exchange(loop_, false)) on_.release();
  sending_ = 0;
  toWin(Json{{"t", "stop-send"}});
  if (tell) on_.send(Json{{"t", "audio.stop"}, {"dir", "w2m"}});
}

void Sound::toWin(const Json &m) {
  if (!win_) {
    const Json &t = m["t"];
    if (t.is("stop-all") || t.is("volume") || t.is("route") || t.is("audio.stop") || t.is("stop-send")) return; // nothing to stop (a route goes when it's made)
    win_ = true, ready_ = false;
    on_.open();
  }
  if (ready_) on_.toWin(m);
  else queue_.push_back(m);
}

// While it's connected the program stays, as it follows this computer's speakers (SoundRoutes::duplicateSend).
void Sound::idle() {
  if (!win_ || sending_ || receiving_ || on_.connected()) return;
  win_ = ready_ = false;
  queue_.clear();
  on_.close();
}

void Sound::gone() { win_ = ready_ = false; }

Json Sound::view() {
  Json v{{"receiving", receiving_}, {"sending", sends_}, {"error", error_}, {"macAccepts", accepts_}};
  routes_.view(v);
  return v;
}

bool Sound::setRoute(const std::string &dir, const Json &outs) {
  if (outs.kind() == Json::Null) return dir == "in" ? routes_.clear() : routes_.clearRemote();
  return dir == "in" ? routes_.setLocal(outs) : routes_.setRemote(outs);
}

} // namespace td
