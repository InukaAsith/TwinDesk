// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "sender.h"
#include "screencodec.h"

namespace td {

int Sender::of(const Json &m) const {
  const Json &s = m["session"];
  return s.kind() == Json::Number && s.num() == s.i() && live_.count(s.i()) ? s.i() : 0;
}

// `win: 'send'` is the other computer's own window sender talking to our viewer (peerapps.js).
bool Sender::ours(const Json &m) const { return of(m) && !m["win"].is("send"); }

void Sender::message(const Json &m, const void *ws) {
  const Json &t = m["t"];
  if (t.is("rtc2.answer")) {
    if (ours(m) && m["sdp"].kind() == Json::String) on_.toWin(m);
  } else if (t.is("rtc2.ice")) {
    if (ours(m)) on_.toWin(m);
  } else if (t.is("rtc.detail")) {
    const auto owner = detailOwners_.find(of(m));
    if (!ws || owner == detailOwners_.end() || owner->second != ws || !on_.screenSocket || on_.screenSocket() != ws) return;
    Json x{{"t", "rtc.detail"}, {"session", m["session"]}};
    if (m.has("height")) x.set("height", m["height"]);
    on_.toWin(x);
  }
}

void Sender::closed() {
  for (const int s : std::set<int>(live_)) stop(s, false);
}

void Sender::fromWin(const Json &m) {
  const int s = of(m);
  if (!s) return;
  if (m["t"].is("rtc2.offer") || m["t"].is("rtc2.ice")) {
    Json x = m;
    if (windows_.count(s)) x.set("win", "send");
    on_.send(x);
  } else if (m.has("status")) on_.state(s, m["status"].s(), m["error"].s());
  else if (!m.has("t")) on_.stats(s, m);
}

int Sender::start(Json opts, int again, bool begin) {
  const int session = again ? again : ++counter_;
  live_.insert(session);
  const Json &kind = opts["offer"]["kind"];
  const void *owner = kind.is("screen") && on_.peerOs() == "android" && on_.screenSocket ? on_.screenSocket() : nullptr;
  if (owner) detailOwners_[session] = owner;
  if (kind.is("window")) windows_.insert(session);
  if (!begin) return session;
  // codec: Share screen › Encoder (screencodec.h), for every session.
  if (!owner) opts.set("detailSource", Json());
  opts.set("codec", screencodec::mode(on_.codec ? on_.codec() : ""));
  opts.set("ice", on_.ice ? on_.ice() : Json());
  opts.set("t", "start"), opts.set("session", session);
  on_.toWin(opts);
  return session;
}

// A window's picture cut by [left, right, top, bottom] px from now on (none: whole).
void Sender::inset(int session, const Json &inset) {
  if (live(session)) on_.toWin(Json{{"t", "inset"}, {"session", session}, {"inset", inset}});
}

void Sender::windowGeometry(int session, const Json &info) {
  if (live(session)) on_.toWin(Json{{"t", "geometry"}, {"session", session}, {"info", info}});
}

void Sender::stop(int session, bool tell) {
  if (!live_.erase(session)) return;
  detailOwners_.erase(session);
  const bool win = windows_.erase(session) != 0;
  on_.toWin(Json{{"t", "stop"}, {"session", session}});
  if (!tell || !on_.connected()) return;
  Json m{{"t", "rtc2.stop"}, {"session", session}};
  if (win) m.set("win", "send");
  on_.send(m);
}

} // namespace td
