// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "ancscall.h"
#include "jstext.h"

namespace td {
namespace {
bool apple(const std::string &id) { return js::lower(id).find("vid&0001004c") != std::string::npos; } // Windows' id of a paired Apple device
bool number(const std::string &s) {
  size_t n = 0;
  for (size_t k = !s.empty() && s[0] == '+'; k < s.size(); n++) if (const uint32_t u = js::letter(s, k); !(u >= '0' && u <= '9') && !js::space(u) && !(u < 0x80 && u && strchr("().-", int(u)))) return false;
  return n >= 2 && n <= 30;
}
} // namespace

AncsCalls::AncsCalls(Clock &clock, Ancs &ancs, Hooks h) : clock_(clock), ancs_(ancs), h_(std::move(h)) {
  if (h_.bridge) bridge_ = h_.bridge(safe([this] { bridged(); }));
  pickKey_ = key();
  ancs_.hands = this;
}
AncsCalls::~AncsCalls() {
  alive_.reset();
  if (ancs_.hands == this) ancs_.hands = nullptr;
  for (const int t : {endTimer_, look_, gap_}) if (t) clock_.cancel(t);
}

std::string AncsCalls::key() const {
  const Json p = h_.picks();
  return p["mic"].s() + "\n" + p["out"].s();
}
bool AncsCalls::picked() const { return bridge_ && key() != "\n"; }
void AncsCalls::unGap() {
  if (gap_) clock_.cancel(std::exchange(gap_, 0));
}

// The sound through the ones picked: for a call answered or made here, and one made on the iPhone, which iOS brings to a headset by itself.
void AncsCalls::carry() {
  if (!bridge_) return;
  const bool want = picked() && call_["state"].is("offhook") && !away_ && (here_ || call_["dir"].is("out")) && state("ready"), off = bridge_->state() == "off";
  if (!want && !off) bridge_->stop();
  if (!want || !off) return;
  const std::string to = js::orNone(audio_->view()["ui"]["targetName"]);
  const Json p = h_.picks();
  bridge_->start(Json{{"phone", to.empty() ? phone() : to}, {"mic", p["mic"]}, {"out", p["out"]}, {"muted", muted_}});
}
void AncsCalls::bridged() {
  if (bridge_->state() == "failed") { // nothing to hear or say it through: the iPhone gets its call back, never a silent one
    away_ = true;
    if (audio_) audio_->release();
    bridge_->stop();
  }
  if (call_) h_.show();
  h_.change();
}

Json AncsCalls::sound() const {
  if (!audio_) return Json();
  Json v = audio_->view();
  if (!picked()) return v;
  if (call_) v.set("state", "ready");
  v.set("here", bridge_->state() == "on"), v.set("canMove", true), v.set("canMute", true);
  return v;
}

void AncsCalls::apply() {
  const bool back = ancs_.linked() && !linked_;
  linked_ = ancs_.linked();
  if (!(h_.audio && h_.on() && ancs_.wantsCalls())) {
    if (!audio_) return;
    audio_->stop(), audio_.reset(), look(false);
    if (bridge_) bridge_->stop();
    return sync();
  }
  const std::string k = key();
  const bool other = k != pickKey_;
  pickKey_ = k;
  if (audio_) {
    if (other && bridge_) bridge_->stop();
    if (other) carry();
    if ((back || other) && !call_["state"].is("offhook")) audio_->start(phone()); // in range again: the call line too
    return;
  }
  PhoneHub::AudioHooks a;
  a.device = [this] { return device_; };
  a.save = safe([this](const std::string &id) { device_ = id; });
  a.change = safe([this] { heard(); });
  a.address = [](const std::string &) {};
  audio_ = h_.audio(std::move(a));
  if (!audio_) return void(h_.audio = nullptr);
  was_.clear();
  audio_->start(phone());
}

// The hands-free said something.
void AncsCalls::heard() {
  if (!audio_) return;
  const Json v = audio_->view();
  const std::string &st = v["state"].s();
  if (st != was_) {
    was_ = st;
    // Its process starts with calls here, and may start again: told where they go each time it connects.
    if (audio_->line() && (st == "connecting" || st == "ready")) audio_->transfer(here_);
    look(st == "needs-pair" || st == "choose"); // a pairing's call line comes a moment after the rest
  }
  if (st == "choose" && device_.empty()) { // by another name: the one Apple device there is
    std::vector<std::string> l;
    for (const Json &d : v["devices"].list()) if (apple(d["id"].s())) l.push_back(d["id"].s());
    if (l.size() == 1) device_ = l[0], audio_->check();
  }
  sync();
  carry();
  h_.change();
}
void AncsCalls::look(bool on) {
  if (look_) clock_.cancel(std::exchange(look_, 0));
  if (on) look_ = clock_.after(4000, [this] {
    look_ = 0, look(true);
    if (audio_ && ancs_.linked()) audio_->check();
  });
}
void AncsCalls::where(bool here) {
  here_ = here;
  if (audio_ && audio_->line()) audio_->transfer(here && !picked()); // picked: not Windows too
}

void AncsCalls::ring() {
  unGap();
  if (!ancs_.ringing() && call_["state"].is("ringing") && state("ready")) return void(gap_ = clock_.after(2000, [this] { gap_ = 0, sync(); }));
  sync();
}

// The call, from what both links say.
void AncsCalls::sync() {
  const std::string st = audio_ ? audio_->status() : "";
  const Json who = audio_ ? audio_->who() : Json(), r = ancs_.ringing(), was = call_;
  AncsLog &log = ancs_.log;
  const auto or_ = [](std::initializer_list<std::string> l) { for (const auto &x : l) if (!x.empty()) return x; return std::string(); };
  const std::string number = js::orNone(who["number"]), named = or_({js::orNone(who["name"]), number.empty() ? "" : ancs_.nameOf(number)});
  if (st == "dialing" || st == "talking" || st == "held") {
    unGap();
    const bool going = was["state"].is("offhook"), rang = was["state"].is("ringing");
    const bool out = going ? was["dir"].is("out") : !rang && (st == "dialing" || js::truthy(who["out"]));
    call_ = Json{{"state", "offhook"}, {"dir", out ? "out" : "in"}, {"name", or_({was["name"].s(), named})}, {"number", or_({was["number"].s(), number})}, {"can", Json::List{}},
                 {"held", st == "held"}, {"since", going ? was["since"] : Json(clock_.now())}};
    if (!going) {
      AncsLog::Call c;
      c.type = out ? "out" : "in";
      if (!rang || !entry_) entry_ = log.call(c);
      log.change(entry_, [this](AncsLog::Call &x) { x.name = call_["name"].s(), x.number = call_["number"].s(); });
    }
  } else if (r || st == "incoming") {
    const bool same = was["state"].is("ringing");
    const Json c{{"state", "ringing"}, {"dir", "in"}, {"name", or_({r["name"].s(), same ? was["name"].s() : "", named})}, {"number", or_({number, same ? was["number"].s() : ""})}, {"can", Json::List{}},
                 {"since", same ? was["since"] : Json(clock_.now())}, {"uid", r ? r["uid"] : same ? was["uid"] : Json()}};
    if (same && c.text() == was.text()) return; // nothing new to show
    call_ = c;
    AncsLog::Call e;
    e.name = c["name"].s(), e.number = c["number"].s();
    if (!same) entry_ = log.call(e);
    else log.change(entry_, [&](AncsLog::Call &x) { x.name = e.name, x.number = e.number; });
  } else if (gap_) return;
  else call_ = Json();
  if (!call_ && !was) return;
  if (was["state"].s() != call_["state"].s()) h_.log("[ancs] call: " + (call_ ? call_["state"].s() : "over") + " (notification " + (r ? "yes" : "no") + ", hands-free " + (st.empty() ? "silent" : st) + ")");
  if (endTimer_ && (call_ || !was["state"].is("ringing"))) clock_.cancel(std::exchange(endTimer_, 0));
  if (call_) return ended_ = Json(), h_.show();
  muted_ = false;
  where(false);
  if (away_ && audio_) audio_->start(phone()); // let go of for this call
  away_ = false;
  carry();
  if (audio_) audio_->mute(false);
  const auto e = std::exchange(entry_, nullptr);
  // Ringing that stopped: iOS doesn't say how (its Missed call comes by itself), so the window goes without a word.
  if (was["state"].is("ringing")) return ended_ = Json(), h_.close();
  log.change(e, [&](AncsLog::Call &x) { x.dur = int64_t(std::floor((double(clock_.now()) - was["since"].num()) / 1000 + 0.5)); });
  ended_ = was, ended_.set("missed", false);
  endTimer_ = clock_.after(2500, [this] { endTimer_ = 0, ended_ = Json(); }); // then the window is another phone's again
  h_.show();
}

void AncsCalls::act(const Json &r) {
  const Json &what = r["do"], &a = r["a"];
  if (what.is("sound")) { if (h_.soundSettings) h_.soundSettings(); }
  else if (what.is("connect")) { if (audio_) audio_->start(phone()); }
  else if (what.is("dial")) {
    const std::string to = js::trim(js::orNone(r["number"]));
    if (call_ || !audio_ || !audio_->line() || !state("ready") || !number(to)) return;
    where(true); // called from here: its sound too, where it can be
    audio_->dial(to);
  } else if (!call_) return;
  else if (what.is("audio")) {
    if (!a.is("here") && !a.is("phone")) return;
    here_ = a.is("here");
    if (!picked()) { if (audio_) audio_->transfer(here_); return; }
    away_ = !here_;
    if (away_) { if (bridge_->stop(), audio_) audio_->release(); }
    else if (state("ready")) carry();
    else if (audio_) audio_->start(phone());
    h_.change();
    h_.show();
  } else if (what.is("call")) {
    const bool rings = call_["state"].is("ringing"), known = call_["uid"].kind() != Json::Null;
    if (a.is("answer") && rings) {
      where(true); // answered here: its sound too
      // Answered as a headset the sound comes along; with no microphone here it's better left to the iPhone.
      const Json ui = audio_ ? audio_->view()["ui"] : Json();
      if (audio_ && audio_->line() && audio_->status() == "incoming" && (!known || picked() || !(ui["local"].kind() == Json::Bool && !ui["local"]))) audio_->answer();
      else if (known) ancs_.callAction(call_["uid"], true);
    } else if (a.is("end")) {
      if (rings) ancs_.log.change(entry_, [](AncsLog::Call &x) { x.type = "rejected"; });
      if (rings && known) ancs_.callAction(call_["uid"], false);
      else if (audio_ && audio_->line()) audio_->end();
    } else if (a.is("mute") && audio_) {
      muted_ = js::truthy(r["on"]);
      audio_->mute(muted_);
      if (bridge_) bridge_->mute(muted_);
      h_.show();
      h_.change();
    }
  }
}

Json AncsCalls::view() const {
  return Json{{"call", call_}, {"ended", ended_}, {"muted", muted_}, {"audio", sound()}, {"callAudio", false}, {"link", Json()}, {"name", ancs_.name()}, {"callRing", h_.rings()}, {"ringOut", h_.picks()["out"]}};
}
Json AncsCalls::now() const {
  if (!call_) return Json();
  const Json v = sound();
  return Json{{"call", call_}, {"muted", muted_}, {"audio", v ? Json{{"state", v["state"]}, {"here", js::truthy(v["here"])}, {"canMove", !(v["canMove"].kind() == Json::Bool && !v["canMove"])}} : Json()}};
}
Json AncsCalls::talk() const {
  if (!h_.audio) return Json();
  const Json v = audio_ ? audio_->view() : Json(), &ui = v["ui"];
  return Json{{"on", h_.on()}, {"state", v ? v["state"] : Json("off")}, {"local", !(ui["local"].kind() == Json::Bool && !ui["local"])}, {"error", js::orNone(ui["error"])}, {"why", js::orNone(ui["why"])},
              {"dial", audio_ && audio_->line()}, {"sound", bool(h_.soundSettings)}, {"picks", bridge_ || h_.canPick ? h_.picks() : Json()}};
}

void AncsCalls::stop() {
  if (gap_) clock_.cancel(gap_); // still set: the hands-free's last word doesn't end the call again
  if (endTimer_) clock_.cancel(std::exchange(endTimer_, 0));
  look(false);
  if (bridge_) bridge_->stop();
  if (audio_) audio_->stop(), audio_.reset();
}

} // namespace td
