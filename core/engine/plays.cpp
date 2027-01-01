// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plays.h"
#include "jstext.h"
#include <algorithm>
#include <cmath>

namespace td {
using S = std::string;
namespace {
constexpr int kMacKeep = 9000, kFirst = 1500, kResume = 1000; // kResume: after the call's sound has left the speakers
S text(const Json &v, size_t n) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }
double num(const Json &v) {
  const double d = js::number(v);
  return std::isfinite(d) ? d : 0;
}
bool in(const S &a, std::initializer_list<const char *> l) { return std::any_of(l.begin(), l.end(), [&](const char *x) { return a == x; }); }
S or0(const Json &v) { return js::truthy(v) ? js::str(v) : ""; }
} // namespace

// ---- what plays here, for a phone ----

void PcNow::closed() { want_ = false, h_.media.active(false); }

bool PcNow::message(const Json &m) {
  const bool want = m["t"].is("pc.media.want");
  if (!want && !m["t"].is("pc.media.ctl")) return false;
  bool ble;
  if (!h_.phone(ble)) return true;
  if (want) {
    want_ = js::truthy(m["on"]), none_ = true;
    h_.media.active(want_);
    if (want_) send();
    return true;
  }
  const S a = m["a"].is("prev") ? "previous" : m["a"].s();
  if (in(a, {"play", "pause", "toggle", "next", "previous"})) h_.media.act(a);
  return true;
}

void PcNow::send() {
  bool ble = false;
  if (!want_ || !h_.phone(ble)) return;
  const Json s = h_.media.state();
  if (!js::truthy(s["title"])) return none_ = true, h_.send(Json{{"t", "pc.media"}, {"none", true}});
  const S art = ble ? "" : h_.media.art(); // no artwork over Bluetooth: too slow for it
  Json m{{"t", "pc.media"}};
  for (const auto &[k, v] : s.map()) m.set(k, v);
  if (none_ || art != sentArt_) m.set("art", art), sentArt_ = art, none_ = false; // left out: the one it has stays
  h_.send(m);
}

// ---- what plays on the phone ----

void NowPlaying::apply() {
  if (!h_.android()) return;
  h_.send(Json{{"t", "phone.media.want"}, {"on", h_.on()}});
  if (!h_.on()) now_ = Json();
  h_.change();
}
void NowPlaying::closed() { now_ = Json(), h_.change(); }

bool NowPlaying::message(const Json &m) {
  if (!m["t"].is("phone.media")) return false;
  if (!h_.android()) return true;
  // TwinDesk on the phone playing this computer's sound: not shown again (older phones sent it).
  const bool ours = !js::truthy(m["none"]) && m["app"].kind() == Json::String && m["app"].s().rfind("com.twindesk.", 0) == 0;
  if (ours || js::truthy(m["none"])) return now_ = Json(), why_ = ours ? "" : text(m["why"], 40), h_.change(), true;
  const S art = m["art"].kind() == Json::String ? m["art"].s().rfind("data:image/", 0) == 0 && js::length(m["art"].s()) < 200000 ? m["art"].s() : "" : now_ ? now_["art"].s() : "";
  const double at = num(m["at"]), speed = num(m["speed"]);
  now_ = Json{{"app", text(m["app"], 200)}, {"appName", text(m["appName"], 100)}, {"title", text(m["title"], 200)}, {"artist", text(m["artist"], 200)}, {"album", text(m["album"], 200)},
    {"playing", m["playing"].is(true)}, {"duration", std::max(0.0, num(m["duration"]))}, {"position", num(m["position"])}, {"at", at ? at : double(h_.now())}, {"speed", speed ? speed : 1.0},
    {"next", m["next"].is(true)}, {"prev", m["prev"].is(true)}, {"seek", m["seek"].is(true)}, {"art", art}};
  why_.clear();
  if (now_["playing"].yes()) lastPlay_ = h_.now();
  h_.change();
  return true;
}

void NowPlaying::control(const S &a, const Json &pos) {
  if (!in(a, {"play", "pause", "toggle", "next", "prev", "seek"}) || !h_.android()) return;
  Json m{{"t", "phone.media.ctl"}, {"a", a}};
  if (a == "seek") m.set("pos", std::max(0.0, std::floor(num(pos) + 0.5)));
  h_.send(m);
}

// While it plays, and a few minutes after a pause (so it can go on again).
Json NowPlaying::view() const {
  const bool show = now_ && h_.on() && (now_["playing"].yes() || h_.now() - lastPlay_ < 5 * 60000);
  return Json{{"on", h_.on()}, {"why", why_}, {"now", show ? now_ : Json()}};
}

// ---- what plays here, for the Device page ----

void OwnMedia::stream(std::function<void(Mac *)> then) {
  clock_.cancel(end_);
  end_ = clock_.after(kMacKeep, [this] { end_ = 0, mac_.reset(); });
  if (mac_) return then(mac_.get());
  mac_ = h_.mac();
  Mac *const m = mac_.get();
  struct First { bool over = false; int timer = 0; };
  const auto f = std::make_shared<First>();
  const auto go = [this, f, m, alive = alive_, then = std::move(then)] {
    if (std::exchange(f->over, true) || !*alive) return;
    clock_.cancel(f->timer);
    clock_.after(0, [this, m, then, alive] { if (*alive && mac_.get() == m) then(m); });
  };
  f->timer = clock_.after(kFirst, go);
  m->begin(go);
}

void OwnMedia::give(const Json &p, const Json &o, std::function<void(std::function<void(const S &)>)> cover, const Done &done) {
  if (!p || js::lower(or0(p["app"])).rfind("twindesk", 0) == 0) return done(Json()); // TwinDesk playing the phone's sound isn't this computer's own
  const auto part = [&](const char *k) { return p[k].kind() == Json::Null ? "" : js::str(p[k]); };
  const S id = js::cut(part("app") + "\n" + part("title") + "\n" + part("artist"), 900);
  const double lasts = num(p["duration"]) > 0 ? num(p["duration"]) * 1000 : 0;
  const Json v{{"title", text(p["title"], 200)}, {"artist", text(p["artist"], 200)}, {"appName", text(p["app"], 100)}, {"playing", p["playing"].is(true)},
    {"position", std::max(0.0, num(p["position"])) * 1000}, {"duration", lasts}, {"at", double(clock_.now())}, {"speed", 1}, {"seek", lasts > 0 && !p["seek"].is(false)}, {"next", true}, {"prev", true}, {"key", id}};
  if (o["have"].is(id)) return done(v);
  cover([v, done](const S &art) { Json m = v; m.set("art", js::cut(art, 400000)), done(m); });
}

void OwnMedia::ask(const Json &o, Done done) {
  const bool win = h_.os == "win", mac = h_.os == "mac";
  if (js::truthy(o["a"])) {
    const S a = js::str(o["a"]), cmd = a == "prev" ? "previous" : a;
    if (!in(a, {"toggle", "play", "pause", "next", "prev", "seek"})) return done(Json());
    const double sec = std::max(0.0, num(o["pos"])) / 1000;
    const bool seek = a == "seek";
    if (win) {
      Json m{{"a", a}};
      if (seek) m.set("pos", sec);
      return h_.helper("deckMediaCtl", m, [done](bool, const Json &) { done(Json()); });
    }
    if (mac) return stream([=](Mac *m) { seek ? m->seek(sec) : m->act(cmd), done(Json()); });
    return seek ? h_.seek(sec) : h_.act(cmd), done(Json());
  }
  const Json none{std::initializer_list<std::pair<S, Json>>{}};
  if (win)
    return h_.helper("deckMedia", none, [this, o, done, alive = alive_](bool ok, const Json &r) {
      if (!*alive) return;
      Json p = r["playing"];
      if (!ok || !js::truthy(p["title"])) return done(Json());
      p.set("playing", p["state"].is("playing"));
      give(p, o, [this, done](auto got) { h_.helper("deckMedia", Json{{"art", true}}, [got, done](bool ok, const Json &r) { ok ? got(text(r["playing"]["art"], 400000)) : done(Json()); }); }, done);
    });
  if (mac)
    return stream([this, o, done](Mac *m) {
      const Json s = m->state();
      if (!js::truthy(s["title"])) return done(Json());
      m->position([this, o, done, s, m, alive = alive_](const Json &at) {
        if (!*alive || mac_.get() != m) return done(Json());
        Json p = s;
        for (const auto &[k, v] : at.map()) p.set(k, v);
        p.set("title", s["title"]), p.set("playing", s["playing"]), p.set("seek", m->streams());
        give(p, o, [m](auto got) { got(m->art()); }, done);
      });
    });
  h_.now([this, o, done, alive = alive_](const Json &p) {
    if (!*alive || !p) return done(Json());
    give(p, o, [this, url = p["artUrl"]](auto got) { h_.cover(url.s(), got); }, done);
  });
}

// ---- a call pauses it ----

void CallPause::call(const Json &c) {
  active_ = c["state"].is("ringing") || c["state"].is("offhook");
  if (active_) {
    if (timer_) clock_.cancel(std::exchange(timer_, 0)), paused_ = true; // another call before the music was back: it is still paused, and still owed
    if (paused_ || busy_ || !h_.on()) return;
    busy_ = true;
    return h_.poll([this, alive = alive_] {
      if (!*alive) return;
      if (active_ && h_.on() && h_.playing()) h_.act("pause"), paused_ = true; // the call may be over by now, or this off
      busy_ = false;
    });
  }
  if (!std::exchange(paused_, false)) return;
  timer_ = clock_.after(kResume, [this] { timer_ = 0, h_.act("play"); });
}

} // namespace td
