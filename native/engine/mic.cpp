// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "mic.h"
#include "jstext.h"

namespace td {

namespace {

const std::string SINK = "twindesk_mic";
const char *const CABLE = "CABLE Input|VB-Audio|BlackHole|Loopback Audio|Soundflower|Virtual Cable";

std::string str(const Json &v) { return js::truthy(v) ? js::str(v) : ""; }

} // namespace

Mic::Mic(Hooks h, Os os) : on_(std::move(h)), os_(os), status_({{"sending", false}, {"receiving", false}, {"error", ""}, {"into", ""}, {"outError", ""}, {"inputs", Json::List{}}, {"outputs", Json::List{}}}) {}

void Mic::welcome() { accepts_ = false, apply(true); }

void Mic::closed() {
  accepts_ = false;
  stopSend(false), toWin(Json{{"t", "stop-recv"}}), apply(), sync();
}

void Mic::leave() { stopSend(true), toWin(Json{{"t", "stop-recv"}}); }

void Mic::message(const Json &m) {
  const Json &t = m["t"];
  if (t.is("mic.policy")) {
    const bool accept = m["accept"].is(true);
    if (js::truthy(m["ask"])) policy(false); // the other side just loaded its microphone: it asks for ours
    if (accept == accepts_) return;
    accepts_ = accept;
    apply();
  } else if (t.is("mic.offer")) {
    if (!js::truthy(on_.cfg()["micReceive"]) || m["sdp"].kind() != Json::String) return;
    Json x = m;
    x.set("ice", on_.ice()), toWin(x);
  } else if (t.is("mic.answer")) {
    if (session_ && m["session"].is(session_) && m["sdp"].kind() == Json::String) toWin(m);
  } else if (t.is("mic.ice")) toWin(m);
  else if (t.is("mic.stop")) toWin(Json{{"t", "stop-recv"}});
}

void Mic::fromWin(const Json &m) {
  if (!win_) return;
  if (m["t"].is("mic.offer") || m["t"].is("mic.answer") || m["t"].is("mic.ice")) return on_.send(m);
  const Json &s = m["state"];
  if (s.kind() != Json::Object) return;
  const auto list = [](const Json &v) {
    Json l = Json::List{};
    if (v.kind() == Json::Array) for (const Json &d : v.list()) if (l.list().size() < 40) l.push(Json{{"id", js::cut(str(d["id"]), 200)}, {"label", js::cut(str(d["label"]), 200)}});
    return l;
  };
  status_ = Json{{"sending", js::truthy(s["sending"])}, {"receiving", js::truthy(s["receiving"])}, {"error", js::cut(str(s["error"]), 300)}, {"into", js::cut(str(s["into"]), 200)}, {"outError", js::cut(str(s["outError"]), 300)},
                 {"inputs", list(s["inputs"])}, {"outputs", list(s["outputs"])}};
  sync(), on_.change();
}

void Mic::ready() {
  if (!win_) return;
  ready_ = true;
  for (const Json &m : std::exchange(queue_, {})) on_.toWin(m);
}

void Mic::gone() { win_ = ready_ = false; }

void Mic::apply(bool ask) {
  const Json c = on_.cfg();
  const bool receive = js::truthy(c["micReceive"]);
  policy(ask);
  if (!receive) toWin(Json{{"t", "stop-recv"}});
  if (receive && os_ == Linux) {
    waiting_.push_back([this] { rest(); });
    if (!making_) on();
  } else if (!receive && !modules_.empty()) off([this] { rest(); });
  else rest();
}

void Mic::rest() {
  const Json c = on_.cfg();
  const bool sends = js::truthy(c["micSend"]), receives = js::truthy(c["micReceive"]), want = on_.connected() && sends && accepts_;
  if ((sends || receives) && !win_) create(); // on: the pickers list the devices
  else toWin(devices());
  if (want && session_ && device_ != str(c["micDevice"])) stopSend(true); // a new microphone: start again
  const auto start = [this] { // looked at again: the route may have moved meanwhile
    if (!session_ && on_.connected() && js::truthy(on_.cfg()["micSend"]) && accepts_) startSend();
  };
  if (want && !session_ && on_.ask) on_.ask([this, start, alive = alive_](bool ok) {
    if (!*alive) return;
    if (ok) start();
    else status_.set("error", "Allow TwinDesk to use the microphone (System Settings › Privacy & Security › Microphone)");
    sync(), on_.change();
  });
  else if (want && !session_) start();
  else if (!want && session_) stopSend(true);
  if (!sends && !receives) close(); // both off: the window goes
  sync(), on_.change();
}

void Mic::startSend() {
  session_ = ++counter_, device_ = str(on_.cfg()["micDevice"]);
  toWin(Json{{"t", "start-send"}, {"session", session_}, {"device", device_}, {"ice", on_.ice()}});
}

void Mic::sync() {
  if (on_.sticky && !ended_) on_.sticky(session_ || status_["receiving"].yes() ? on_.current() : "");
}

void Mic::policy(bool ask) {
  if (!on_.connected()) return;
  Json m{{"t", "mic.policy"}, {"accept", js::truthy(on_.cfg()["micReceive"])}};
  if (ask) m.set("ask", true);
  on_.send(m);
}

void Mic::stopSend(bool tell) {
  if (!session_) return;
  session_ = 0;
  toWin(Json{{"t", "stop-send"}});
  if (tell && on_.connected()) on_.send(Json{{"t", "mic.stop"}});
  sync();
}

void Mic::on() {
  making_ = true;
  const auto done = [this](const std::string &why) {
    if (!why.empty()) status_.set("error", why);
    making_ = false;
    if (!js::truthy(on_.cfg()["micReceive"])) return off([w = std::exchange(waiting_, {})] { for (const auto &f : w) f(); }); // turned off meanwhile
    for (const auto &f : std::exchange(waiting_, {})) f();
  };
  if (!modules_.empty()) return on_.soon([done, alive = alive_] { if (*alive) done(""); });
  on_.pactl({"list", "short", "sinks"}, [this, done, alive = alive_](bool ok, const std::string &have) {
    if (!*alive) return;
    if (!ok) return done("pactl isn’t there: install pulseaudio-utils (PipeWire: pipewire-pulse) for the TwinDesk microphone");
    for (size_t at = 0; at < have.size();) { // left by an earlier run: use it
      const size_t end = std::min(have.find('\n', at), have.size()), a = have.find('\t', at);
      if (a < end && have.substr(a + 1, std::min(have.find('\t', a + 1), end) - a - 1) == SINK) return done("");
      at = end + 1;
    }
    on_.pactl({"load-module", "module-null-sink", "sink_name=" + SINK, "sink_properties=device.description=TwinDesk-Microphone-output"}, [this, done, alive](bool ok, const std::string &sink) {
      if (!*alive) return;
      const auto made = [this, done, sink = ok ? sink : ""](const std::string &source) {
        for (const std::string &x : {sink, source}) if (!x.empty()) modules_.push_back(x);
        done(source.empty() ? "Couldn’t make the TwinDesk microphone (pactl load-module)" : "");
      };
      if (!ok || sink.empty()) return made("");
      on_.pactl({"load-module", "module-remap-source", "master=" + SINK + ".monitor", "source_name=twindesk_mic_source", "source_properties=device.description=TwinDesk-Microphone"}, [made, alive](bool ok, const std::string &s) { if (*alive) made(ok ? s : ""); });
    });
  });
}

void Mic::off(std::function<void()> then) {
  if (modules_.empty()) return then();
  const std::string id = modules_.back();
  modules_.pop_back();
  on_.pactl({"unload-module", id}, [this, then = std::move(then), alive = alive_](bool, const std::string &) { if (*alive) off(then); });
}

void Mic::toWin(const Json &m) {
  if (!win_) {
    if (!m["t"].is("start-send") && !m["t"].is("mic.offer")) return; // nothing to stop or set
    create();
  }
  if (ready_) on_.toWin(m);
  else queue_.push_back(m);
}

Json Mic::devices() const {
  const Json c = on_.cfg();
  return Json{{"t", "devices"}, {"input", str(c["micDevice"])}, {"output", str(c["micOut"])}, {"virtual", os_ == Linux ? "TwinDesk Microphone" : ""}};
}

void Mic::create() {
  win_ = true, ready_ = false, queue_ = {devices()};
  on_.open();
}

void Mic::close() {
  if (win_) on_.close();
  win_ = ready_ = false, queue_.clear();
  for (const char *k : {"sending", "receiving"}) status_.set(k, false);
  for (const char *k : {"into", "outError"}) status_.set(k, "");
}

void Mic::shutdown() {
  ended_ = true;
  stopSend(true), close();
  for (; !modules_.empty(); modules_.pop_back()) on_.pactl({"unload-module", modules_.back()}, nullptr);
}

Json Mic::view() const {
  Json v = status_;
  v.set("peerAccepts", accepts_), v.set("linux", os_ == Linux), v.set("cable", CABLE);
  return v;
}

// ---- the device that uses this computer ----

bool InputPeer::note(bool home, const std::string &partner, double now) {
  if (home || partner.empty() || partner == id) return pending.reset(), false;
  if (!pending || pending->first != partner) {
    pending = {partner, now};
    if (dwell > 0) return false;
  }
  return now - pending->second >= dwell && take(partner);
}
bool InputPeer::take(const std::string &next) {
  pending.reset();
  return std::exchange(id, next) != next;
}
void InputPeer::forget(const std::string &gone) {
  if (pending && pending->first == gone) pending.reset();
  if (!gone.empty() && gone == id) take("");
}

// ---- several devices ----

// A live microphone stays where it is, unless it follows; else the input peer's, else the selected one's. A phone's has its own way.
std::string MicRoute::pick() const {
  if (!(follow_ && !follow().empty()) && there(sticky_)) return sticky_;
  const std::string f = follow();
  return f.empty() ? on_.selected() : f;
}

void MicRoute::refresh() {
  const std::string want = pick(), next = there(want) ? want : "";
  if (next == target_) return;
  drop();
  if (next.empty()) return;
  target_ = next;
  on_.welcome();
  const auto p = policies_.find(next);
  if (p == policies_.end() || target_.empty()) return; // what it said while the microphone was elsewhere
  Json m = p->second;
  m.erase("ask");
  on_.message(m);
}

void MicRoute::drop() {
  if (target_.empty()) return;
  if (told_ == target_ && on_.connected(target_)) on_.send(target_, Json{{"t", "mic.policy"}, {"accept", false}});
  told_.clear();
  target_.clear();
  on_.closed();
}

void MicRoute::down(const std::string &id) {
  policies_.erase(id);
  if (id == target_ && !id.empty()) drop();
}

void MicRoute::heard(const std::string &id, const Json &m) {
  if (m["t"].is("mic.policy")) policies_[id] = m;
  if (id == target_ && !id.empty()) on_.message(m);
}

bool MicRoute::send(const Json &m) {
  if (!there(target_)) return false;
  on_.send(target_, m);
  if (m["t"].is("mic.policy")) {
    if (m["accept"].is(true)) told_ = target_;
    else if (told_ == target_) told_.clear();
  }
  return true;
}

void MicRoute::sticky(const std::string &id) { sticky_ = id, refresh(); }

void MicRoute::inputPeer(const std::string &id, bool follows) {
  if (input_ == id && follow_ == follows) return;
  input_ = id, follow_ = follows;
  if (follows && !sticky_.empty() && sticky_ != id && !follow().empty()) on_.leave();
  refresh();
}

} // namespace td
