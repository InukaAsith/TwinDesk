// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/rezume-solo.js. Only a computer gets a vote in the choice of partner.
#include "rzsolo.h"
namespace td {
bool RzSolo::isOn(const Id &d) const {
  auto c = h_.connected();
  return !d.empty() && std::find(c.begin(), c.end(), d) != c.end();
}
bool RzSolo::phone(const Id &d) const {
  auto os = h_.info(d)["os"];
  return os.is("android") || os.is("ios");
}
Json RzSolo::picked() const {
  auto v = h_.get ? h_.get() : Json();
  return v["id"].s().empty() ? Json() : v;
}
RzSolo::Id RzSolo::id() const {
  auto p = picked();
  if (p) return isOn(p["id"].s()) ? p["id"].s() : "";
  auto c = h_.connected();
  return c.size() == 1 && phone(c[0]) ? c[0] : "";
}
std::string RzSolo::blocked() const {
  auto c = h_.connected();
  if (c.empty() || !id().empty()) return "";
  return h_.get ? "pick" : c.size() == 1 ? "computer" : "many";
}
void RzSolo::recheck() {
  auto d = id();
  if (was_ == d) return;
  if (!was_.empty()) h_.closed();
  was_ = d;
  if (!d.empty()) h_.welcome();
}
void RzSolo::tell(const Id &d, bool on, Json at, bool again) {
  if (!isOn(d) || phone(d)) return;
  Json m{{"t", "rz.partner"}, {"on", on}};
  if (on) m.set("at", at);
  if (on && again) m.set("again", true);
  h_.send(d, m);
}
void RzSolo::choose(const Id &d) {
  if (!h_.set || d.size() > 512) return;
  auto cur = picked();
  if (cur && cur["id"].is(d)) return;
  if (cur) tell(cur["id"].s(), false);
  auto at = h_.now();
  h_.set(d.empty() ? Json() : Json{{"id", d}, {"at", at}});
  if (!d.empty()) tell(d, true, at);
  recheck();
}
void RzSolo::message(const Json &m, const Id &from) {
  if (!h_.set || !m["t"].is("rz.partner") || from.empty() || from.size() > 512 || phone(from)) return;
  auto cur = picked();
  bool same = cur["id"].is(from);
  if (m["on"].yes()) {
    double at = m["at"].kind() == Json::Number && std::isfinite(m["at"].num()) ? m["at"].num() : 0;
    if (m["again"].yes() && cur && !same && cur["at"].num() >= at) return tell(from, false);
    if (cur && !same) tell(cur["id"].s(), false);
    if (!same || cur["at"].num() != at) h_.set(Json{{"id", from}, {"at", at}});
  } else if (same)
    h_.set({});
  recheck();
}
void RzSolo::welcome(const Id &d) {
  auto p = picked();
  if (p && p["id"].is(d)) tell(d, true, p["at"], true);
  recheck();
}
Json RzSolo::view() const {
  auto p = picked();
  auto d = p["id"].s();
  Json list = Json::List{};
  for (auto &k : h_.connected()) {
    auto s = h_.info(k);
    list.push(Json{{"id", k}, {"name", s["name"] ? s["name"] : Json(k)}, {"os", s["os"]}});
  }
  return Json{{"with", d}, {"withName", d.empty() ? "" : h_.info(d)["name"].s()}, {"devices", list}};
}
Json RzSolo::peer() const {
  auto d = id();
  if (d.empty()) return {};
  auto s = h_.info(d);
  return Json{{"os", s["os"]}, {"name", s["name"] ? s["name"] : Json(phone(d) ? "the phone" : "the other computer")}};
}
void RzSolo::send(const Json &m) const {
  auto d = id();
  if (!d.empty()) h_.send(d, m);
}
}
