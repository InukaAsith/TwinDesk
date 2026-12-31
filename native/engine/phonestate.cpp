// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// See phonestate.h: {near,phonestate}.js, function by function.
#include "phonestate.h"
#include "crypto.h"
#include "js.h"
#include <algorithm>
#include <iterator>

namespace td {

// ---- the beacon ----

std::string NearBeacon::token(const std::string &key, int64_t n) {
  std::string b = "twindesk-near";
  for (int k = 7; k >= 0; k--) b += char(uint64_t(n) >> (8 * k) & 255);
  return unhex(hmacHex(key, b)).substr(0, 16);
}
void NearBeacon::start() {
  if (on_) return;
  on_ = true, key_ = h_.key(), state_ = "starting";
  look();
}
void NearBeacon::stop() {
  if (!on_) return;
  on_ = false, gen_++;
  clock_.cancel(timer_), timer_ = 0;
  quiet();
  key_.clear(), state_ = "off";
}
void NearBeacon::newKey() {
  if (!on_) return;
  key_ = h_.key(), sent_ = -1;
  look(), h_.change();
}
void NearBeacon::said(const Json &m) {
  if (!on_ || m.kind() != Json::Object || state_ == "off") return;
  say(m["state"].is("on") || m["state"].is("btoff") ? m["state"].s() : "cant");
}
Json NearBeacon::message() const {
  const int64_t n = h_.now();
  Json m{{"t", "near.key"}, {"state", on_ ? state_ : "off"}};
  if (on_) m.set("key", js::base64(key_)), m.set("n", n / kStepMs), m.set("left", kStepMs - n % kStepMs), m.set("step", kStepMs);
  return m;
}
void NearBeacon::quiet() {
  if (sent_ != -1 && h_.ask) h_.ask(Json{{"on", false}}, [](const std::string &) {});
  sent_ = -1;
}
void NearBeacon::say(const std::string &state) {
  if (state == state_) return;
  state_ = state;
  if (state == "btoff") later();
  h_.change();
}
// Announce what's due; look again at the next change, or sooner.
void NearBeacon::look() {
  if (!on_) return;
  const int64_t n = h_.now() / kStepMs;
  if (!h_.allowed()) quiet(), say("off");
  else if (n != sent_ || state_ != "on") {
    const bool turned = n != sent_ && state_ == "on";
    sent_ = n;
    if (state_ == "off") say("starting");
    const auto done = [this, gen = ++gen_, alive = std::weak_ptr<bool>(alive_)](const std::string &s) { if (!alive.expired() && on_ && gen == gen_) say(s); };
    if (h_.ask) h_.ask(Json{{"on", true}, {"token", toHex(token(key_, n))}}, done);
    else clock_.after(0, [done] { done("cant"); });
    if (turned) h_.change(); // the phone's clock set again with it
  }
  later();
}
void NearBeacon::later() {
  clock_.cancel(timer_);
  timer_ = clock_.after(int(std::min<int64_t>(state_ == "btoff" ? kRetryMs : kStepMs, kStepMs - h_.now() % kStepMs + 5)), [this] { look(); });
}

// ---- the phones ----

namespace {
std::string why(const Json &v) {
  static const char *const all[] = {"here", "cable", "network", "signal", "far", "lost", "searching", "othernet", "btoff", "permission", "pcbtoff", "cant", "update"};
  return std::any_of(std::begin(all), std::end(all), [&](const char *w) { return v.is(w); }) ? v.s() : "searching";
}
bool left(const std::string &w) { return w == "far" || w == "lost"; } // it was measured to go: not a radio switched off or a permission taken away
} // namespace

PhoneState::PhoneState(Hooks h) : h_(std::move(h)), lockSaid_(lockOn()), dndSaid_(dndOn()) {}

PhoneState::Unit *PhoneState::unit(const std::string &id) {
  const auto x = std::find_if(units_.begin(), units_.end(), [&](const auto &u) { return u.first == id; });
  return x == units_.end() ? nullptr : &x->second;
}
void PhoneState::started(const std::string &id) {
  closed(id);
  units_.emplace_back(id, Unit());
  if (dndOn()) h_.send(id, Json{{"t", "dnd.follow"}, {"on", true}});
  if (lockOn()) h_.send(id, Json{{"t", "near.lock"}, {"on", true}});
}
void PhoneState::closed(const std::string &id) {
  const Unit *u = unit(id);
  if (!u) return;
  const bool had = u->want || u->state;
  units_.erase(std::remove_if(units_.begin(), units_.end(), [&](const auto &x) { return x.first == id; }), units_.end());
  need();
  if (had) h_.change();
}
bool PhoneState::message(const std::string &id, const Json &m) {
  Unit *u = unit(id);
  if (!u) return false;
  if (m["t"].is("near.want")) {
    u->want = m["on"].yes(), u->byBeacon = u->want && m["beacon"].yes();
    if (!u->want) u->state = nullptr;
    need();
    if (u->want) tell(id, *u);
    h_.change();
    return true;
  }
  if (!m["t"].is("near.state")) return false;
  if (!u->want) return true;
  const std::shared_ptr<State> was = u->state, s = std::make_shared<State>();
  s->near_ = m["near"].yes(), s->why = why(m["why"]), s->hold = m["hold"].yes(), s->screen = m["screen"].yes();
  if (const Json &l = m["lock"]; l.kind() == Json::Object || l.kind() == Json::Array) s->lock.reset(new Lock{l["near"].yes(), why(l["why"])});
  u->state = s;
  if (s->screen && !s->near_ && (!was || was->near_ || !was->screen)) h_.close(id);
  if (h_.movedAway && s->lock) {
    if (s->lock->near_) h_.cameBack(id);
    else if (was && was->lock && was->lock->near_ && left(s->lock->why)) h_.movedAway(id);
    else if (!left(s->lock->why)) h_.cameBack(id); // not known any more: no reason to lock
  }
  h_.change();
  return true;
}
// The beacon runs while any phone measures it.
void PhoneState::need() {
  const bool need = std::any_of(units_.begin(), units_.end(), [](const auto &u) { return u.second.byBeacon; });
  if (need && !beacon_) {
    beacon_ = h_.beacon([this] {
      for (size_t k = 0; k < units_.size(); k++) if (units_[k].second.byBeacon) tell(units_[k].first, units_[k].second);
      h_.change();
    });
    beacon_->start();
  } else if (!need && beacon_) {
    beacon_->stop();
    beacon_ = nullptr;
  }
}
void PhoneState::tell(const std::string &id, const Unit &u) { h_.send(id, u.byBeacon && beacon_ ? beacon_->message() : Json{{"t", "near.key"}, {"state", "none"}}); }
bool PhoneState::gate(const std::string &id) {
  const Unit *u = unit(id);
  if (!u || !u->state || !u->state->screen || u->state->near_) return true;
  const std::string name = h_.name(id);
  h_.popup("{name} isn’t near: its screen stays closed", Json{{"name", name.empty() ? "Phone" : name}});
  return false;
}
void PhoneState::apply() {
  if (beacon_) beacon_->apply();
  tellAll("near.lock", lockOn(), lockSaid_);
  tellAll("dnd.follow", dndOn(), dndSaid_);
}
void PhoneState::tellAll(const char *t, bool on, bool &said) {
  if (on == said) return;
  said = on;
  for (const auto &u : units_) h_.send(u.first, Json{{"t", t}, {"on", on}});
}
void PhoneState::stop() {
  for (auto &u : units_) u.second.byBeacon = false;
  need();
}
Json PhoneState::view() const {
  Json out = Json::List{};
  for (const auto &[id, u] : units_) {
    const Json info = h_.info(id);
    const Json::List &caps = info["caps"].list();
    Json one{{"id", id}, {"name", h_.name(id)}, {"known", bool(info)}, {"dnd", info["dnd"].kind() == Json::Bool ? info["dnd"] : Json()},
      {"canNear", std::any_of(caps.begin(), caps.end(), [](const Json &c) { return c.is("near"); })}, {"near", Json()}};
    if (const State *s = u.state.get())
      one.set("near", Json{{"near", s->near_}, {"why", s->why}, {"hold", s->hold}, {"screen", s->screen},
        {"lock", s->lock ? Json{{"near", s->lock->near_}, {"why", s->lock->why}} : Json()}});
    out.push(one);
  }
  return out;
}

} // namespace td
