// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "quiet.h"

namespace td {

namespace { constexpr int64_t kStall = 2000; }

void Quiet::changed() {
  const auto l = listeners_; // one may leave while it's told
  for (const auto &x : l) if (listeners_.count(x.first)) x.second();
}
void Quiet::hold(const std::string &key, bool on) {
  if (on ? holds_.insert(key).second : holds_.erase(key) > 0) changed();
}
void Quiet::wake() { wokeAt_ = clock_.now(), changed(); }

bool Quiet::seen(Socket &s, const Json &m) {
  if (!m["t"].is("idle")) return false;
  s.peer = m["on"].yes();
  return true;
}
void Quiet::sent(Socket &s, const Json &m) const {
  const Json &t = m["t"];
  if (s.since && !s.probe && !t.is("ping") && !t.is("pong") && !t.is("idle")) s.probe = clock_.now();
}

Json Quiet::state() const {
  Json l = Json::List{};
  for (const std::string &h : holds_) l.push(h);
  return Json{{"holds", l}, {"keep", bool(keepPinging && keepPinging())}, {"wokeAt", wokeAt_}, {"wokeAgo", wokeAt_ ? Json(clock_.now() - wokeAt_) : Json()}};
}

Quiet::Tick Quiet::tick(Socket &s, int64_t now, int64_t rx, const std::function<void(const Json &)> &raw, bool busy, const QuietLook &l) const {
  const Tick r = look(s, now, rx, raw, busy);
  if (!verbose) return r;
  const std::string who = l.who.empty() ? "a socket" : l.who;
  const auto seconds = [](int64_t ms) {
    char b[32];
    snprintf(b, sizeof b, "%.1f s", double(ms) / 1000);
    return std::string(b);
  };
  if (now - r.rx > kStall) verbose("link", who + ": nothing heard for " + seconds(now - r.rx) + ", sent " + (l.tx ? seconds(now - l.tx) + " ago" : "never") + ", " + std::to_string(l.queued) + " bytes queued" + (busy ? ", busy" : "") + (r.quiet ? ", quiet" : ""));
  if (r.quiet && (r.dead || (r.ping && s.probe))) verbose("quiet", who + ": " + (r.dead ? "dead: closing" : "probe"));
  return r;
}
Quiet::Tick Quiet::look(Socket &s, int64_t now, int64_t rx, const std::function<void(const Json &)> &raw, bool busy) const {
  if (!s.opened) s.opened = now;
  const bool mine = !busy && !(keepPinging && keepPinging()) && holds_.empty() && now - std::max(s.opened, wokeAt_) >= kActive;
  if (s.said != mine) raw(Json{{"t", "idle"}, {"on", mine}}), s.said = mine;
  if (mine && s.peer) {
    if (!s.since) s.since = now;
    if (now - rx > kTimeout) return {true, true, false, rx};
    if (s.probe) {
      if (rx >= s.probe) s.probe = 0, s.probed = false; // answered: alive
      else if (!s.probed) return s.probed = true, s.ping = now, s.probe = now, Tick{true, false, true, rx}; // the deadline counts from the ping
      else return {true, now - s.ping >= kProbe, false, rx};
    }
    const bool ping = now - std::max(s.ping, s.since) >= kPing;
    if (ping) s.ping = now;
    return {true, false, ping, rx};
  }
  if (s.since) s.since = 0, s.end = now, s.probe = 0, s.probed = false; // active again: the silence limit counts from now
  return {false, false, false, std::max(rx, s.end)};
}

} // namespace td
