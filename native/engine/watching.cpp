// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "watching.h"

namespace td {

void Watching::welcome() {
  sentAccept_.reset(), remote_.reset();
  startedByUs_ = false;
  const Window w = on_.window();
  wantStart_ = w.there && w.shown; // reconnected while watching
  policy();
}

void Watching::closed(const std::string &peer) {
  sentAccept_.reset(), remote_.reset();
  startedByUs_ = false;
  stopped(peer);
  macInput(true); // told again after welcome
}

void Watching::message(const Json &m, const std::string &peer) {
  const Json &t = m["t"];
  if (t.is("screen.state")) state(m);
  else if (t.is("stream.stop")) stopped(peer);
  else if (t.is("stream.input")) macInput(!(m["on"].kind() == Json::Bool && !m["on"].yes()));
  else if (t.is("stream.info")) {
    state_.audio = m["audio"].yes();
    showing(m["name"].kind() == Json::String ? m["name"].s() : "Shared screen", m["width"].i(), m["height"].i(), peer);
  }
}

void Watching::showing(const std::string &name, int width, int height, const std::string &peer) {
  state_.on = true, state_.name = name, state_.width = width, state_.height = height;
  title(peer);
  on_.change();
}

void Watching::stopped(const std::string &peer) {
  if (!state_.on) return;
  state_ = {};
  title(peer);
  on_.change();
}

void Watching::macInput(bool on) {
  if (on == macInput_) return;
  macInput_ = on;
  if (on_.input) on_.input(on);
  on_.change();
}

void Watching::title(const std::string &peer) {
  const std::string name = peer.empty() ? "TwinDesk" : peer;
  if (on_.window().there) on_.title(state_.on ? name + " (" + Json::number(state_.width) + " × " + Json::number(state_.height) + ")" : name);
}

void Watching::open() {
  on_.open();
  if (on_.place) on_.place(remote_ && remote_->on ? remote_->place : "");
  // Nothing shared over there: start it from here when it lets us.
  if (!on_.connected()) return;
  if (remote_ && !remote_->on && remote_->remote) control(true);
  else if (!remote_) wantStart_ = true; // its state isn't here yet (or an older app)
}

void Watching::close() {
  const Window w = on_.window();
  if (w.there && w.shown) windowClosed();
}

void Watching::windowClosed() {
  on_.hide();
  wantStart_ = false;
  if (startedByUs_) control(false); // we started it, so we stop it
}

// screen.ctl: start and stop the other's sharing, or switch its mode (it obeys when it lets us).
void Watching::control(std::optional<bool> share, const std::string &mode) {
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

bool Watching::watching() const {
  const Window w = on_.window();
  return (w.there && w.shown && !w.minimized) || (on_.apps && on_.apps());
}

// screen.policy whenever `watching` changes, and after welcome; with the size for an Extend screen "Same as the other
// screen" (#254), again when that changes.
void Watching::policy() {
  if (!on_.connected()) return;
  const bool accept = watching();
  const auto size = on_.size();
  const std::string key = std::to_string(size.first) + "x" + std::to_string(size.second);
  if (accept == sentAccept_ && key == sentSize_) return;
  sentAccept_ = accept, sentSize_ = key;
  Json m{{"t", "screen.policy"}, {"accept", accept}};
  if (size.first > 0) m.set("width", size.first), m.set("height", size.second); // 0: not known yet
  if (multi_) m.set("multi", true);
  on_.send(m);
  on_.change();
}

void Watching::state(const Json &m) {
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
  if (r.on && was && !was->on && !(w.there && w.shown) && ours) open();
}

Json Watching::view() const {
  Json r;
  if (remote_) {
    Json modes = Json::List{};
    for (const auto &x : remote_->modes) modes.push(x);
    r = Json{{"on", remote_->on}, {"mode", remote_->mode}, {"remote", remote_->remote}, {"modes", modes}, {"place", remote_->place}};
  }
  return Json{{"state", state_.on ? "on" : "off"}, {"name", state_.name}, {"width", state_.width}, {"height", state_.height}, {"audio", state_.audio},
    {"remote", r}, {"startedByUs", startedByUs_}, {"wantStart", wantStart_}, {"input", macInput_}};
}

} // namespace td
