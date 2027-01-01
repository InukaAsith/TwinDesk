// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "screen.h"
#include <cmath>

namespace td {

void Screen::welcome() {
  sentAccept_.reset(), remote_.reset();
  startedByUs_ = false;
  const Window w = on_.window();
  wantStart_ = w.there && w.shown; // reconnected while watching
  policy();
}

void Screen::closed(const std::string &peer) {
  sentAccept_.reset(), remote_.reset();
  startedByUs_ = false;
  stop(peer);
  setMacInput(true); // told again after welcome
}

void Screen::message(const Json &m, const std::string &peer) {
  const Json &t = m["t"];
  if (t.is("screen.state")) onState(m);
  else if (t.is("stream.stop")) stop(peer);
  else if (t.is("stream.input")) setMacInput(!(m["on"].kind() == Json::Bool && !m["on"].yes()));
  else if (t.is("stream.info")) {
    state_.audio = m["audio"].yes();
    onInfo(m["name"].kind() == Json::String ? m["name"].s() : "Shared screen", m["width"].i(), m["height"].i(), peer);
  }
}

// Details card: the viewer's once-a-second summary.
void Screen::stats(const Json &st) {
  if (!on_.window().there || !state_.on) return;
  state_.stats = st;
  shape(st["width"].i(), st["height"].i());
  on_.change();
}

void Screen::open() {
  on_.open();
  if (on_.place) on_.place(remote_ && remote_->on ? remote_->place : "");
  // Nothing shared over there: start it from here when it lets us.
  if (!on_.connected()) return;
  if (remote_ && !remote_->on && remote_->remote) control(true);
  else if (!remote_) wantStart_ = true; // its state isn't here yet (or an older app)
}

// Tray "Receive Screen" off: like the window's close button (stops sharing we started there).
void Screen::close() {
  const Window w = on_.window();
  if (w.there && w.shown) windowClosed();
}

// screen.ctl: start/stop the peer's sharing or switch its mode (it obeys when it lets us).
void Screen::control(std::optional<bool> share, const std::string &mode) {
  if (!on_.connected()) return;
  Json m{{"t", "screen.ctl"}};
  if (share) m.set("share", *share);
  const bool way = mode == "extend" || mode == "mirror";
  if (way) m.set("mode", mode);
  if (!share && !way) return;
  if (share && *share && !(remote_ && remote_->on)) startedByUs_ = true;
  if (share && !*share) startedByUs_ = false;
  on_.send(m);
}

// Someone watches: Monitor 2 is on screen, or a Mac-app window (they show the same stream) is open
// or opening.
bool Screen::watching() const {
  const Window w = on_.window();
  return (w.there && w.shown && !w.minimized) || (on_.apps && on_.apps());
}

// screen.policy to the peer whenever `watching` changes (and after welcome).
void Screen::policy() {
  if (!on_.connected()) return;
  const bool accept = watching();
  // With the size for an Extend screen "Same as the other screen" (#254): the monitor Monitor 2 is
  // on (else the main one) in points, as the Mac sends it, so text is the size it is here; a
  // portrait monitor gives a portrait screen. Sent again when that size changes.
  const auto size = on_.size();
  const auto full = on_.full ? on_.full() : std::nullopt;
  const std::string key = std::to_string(size.first) + "x" + std::to_string(size.second) + (full ? " " + std::to_string(full->width) + "x" + std::to_string(full->height) : "") + (on_.webrtc && on_.webrtc() ? " webrtc" : "");
  if (accept == sentAccept_ && key == sentSize_) return;
  sentAccept_ = accept, sentSize_ = key;
  Json m{{"t", "screen.policy"}, {"accept", accept}};
  if (size.first > 0) m.set("width", size.first), m.set("height", size.second); // 0: not known yet
  if (full) m.set("full", Json{{"width", full->width}, {"height", full->height}, {"scale", full->scale}});
  if (on_.webrtc && on_.webrtc()) m.set("webrtc", true);
  if (multi_) m.set("multi", true); // Multi-device opens a window per extra stream
  on_.send(m);
  on_.change();
}

// The picture's real size (the viewer's stats, once a second): a sender that told none, or 0 × 0
// (#255), or an Extend screen that changed shape. The window takes its shape, fitted in the room it
// has now, so a portrait screen isn't a small picture between black bars.
void Screen::shape(int width, int height) {
  if (width < 64 || height < 64 || (width == state_.width && height == state_.height)) return;
  const double old = state_.width != 0 && state_.height != 0 ? state_.width / state_.height : 0;
  const double a = double(width) / height;
  if (old != 0 && std::fabs(old - a) / old < 0.02) return; // the same shape (WebRTC scales a busy stream down)
  state_.width = width, state_.height = height;
  if (on_.shape) on_.shape(width, height);
}

void Screen::onState(const Json &m) {
  const auto was = remote_;
  // String(v) of what came: only its words are ever used, so anything else is as good as none.
  Remote r;
  r.on = m["on"].yes();
  r.mode = m["mode"].s();
  r.remote = !(m["remote"].kind() == Json::Bool && !m["remote"].yes());
  if (m["modes"].kind() == Json::Array) for (size_t k = 0; k < m["modes"].list().size() && k < 4; k++) r.modes.push_back(m["modes"].at(k).s());
  r.place = m["place"].s().substr(0, 40);
  remote_ = r;
  if (on_.place) on_.place(r.on ? r.place : "");
  if (!r.on) startedByUs_ = false;
  if (wantStart_ && r.remote && !r.on) control(true);
  wantStart_ = false;
  on_.change();
  // It just started sharing: watch it here. Not on connecting to one that already shares. In multi-device only when it
  // was this computer that asked (by), or the sharer's own menu (no by).
  const Window w = on_.window();
  const bool ours = !m["by"] || selfId_.empty() || m["by"].is(selfId_);
  if (r.on && was && !was->on && !(w.there && w.shown) && ours && (!on_.follows || on_.follows())) open();
}

void Screen::onInfo(const std::string &name, int width, int height, const std::string &peer) {
  state_.on = true, state_.name = name, state_.width = width, state_.height = height;
  state_.stats = Json(); // those were the stream's before
  title(peer);
  on_.change();
}

void Screen::setMacInput(bool on) {
  if (on == macInput_) return;
  macInput_ = on;
  if (on_.input) on_.input(on);
  on_.change();
}

void Screen::stop(const std::string &peer) {
  if (!state_.on) return;
  state_ = {};
  title(peer);
  on_.change();
}

void Screen::title(const std::string &peer) {
  const std::string name = peer.empty() ? "TwinDesk" : peer;
  if (on_.window().there) on_.title(state_.on ? name + " (" + Json::number(state_.width) + " × " + Json::number(state_.height) + ")" : name);
}

// Closing only hides it, so the peer connection survives and reopening is instant.
void Screen::windowClosed() {
  on_.hide();
  wantStart_ = false;
  if (startedByUs_) control(false); // we started it, so we stop it
}

Json Screen::view() const {
  Json r;
  if (remote_) {
    Json modes = Json::List{};
    for (const auto &x : remote_->modes) modes.push(x);
    r = Json{{"on", remote_->on}, {"mode", remote_->mode}, {"remote", remote_->remote}, {"modes", modes}, {"place", remote_->place}};
  }
  return Json{{"state", state_.on ? "on" : "off"}, {"name", state_.name}, {"width", state_.width}, {"height", state_.height}, {"audio", state_.audio}, {"stats", state_.stats},
    {"remote", r}, {"startedByUs", startedByUs_}, {"wantStart", wantStart_}, {"input", macInput_}};
}

} // namespace td
