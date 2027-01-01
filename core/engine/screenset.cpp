// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "screenset.h"
#include "jstext.h"
#include <algorithm>
#include <optional>

namespace td {
using S = std::string;
namespace {
constexpr size_t kDevices = 10; // P.MAX_DEVICES
bool has(const std::vector<S> &l, const S &id) { return std::find(l.begin(), l.end(), id) != l.end(); }
bool there(const Json &displays, const S &id) { return std::any_of(displays.list().begin(), displays.list().end(), [&](const Json &d) { return d["id"].is(id); }); }
S placeOf(const Json &choice) { return choice["place"].kind() == Json::String ? js::cut(choice["place"].s(), 40) : ""; }
Json no(const char *why) { return Json{{"ok", false}, {"error", why}}; }
} // namespace

bool ScreenSet::here(const S &id) const { return has(h_.connected(), id); }

void ScreenSet::came(const S &id) {
  if (!has(ids_, id)) ids_.push_back(id);
}

// Its main stream keeps its mode, so a short drop goes on where it was.
void ScreenSet::gone(const S &id) {
  table_.erase(id);
  if (const auto m = more_.find(id); m != more_.end())
    for (const int ch : m->second) if (ScreenUnit &u = h_.unit(id, ch); u.mode() != "off") u.setMode("off");
  h_.change();
}

// The one that's being shared to, else the one whose viewer watches, else the selected one; among several the selected one wins.
S ScreenSet::active() const {
  const S selected = h_.selected();
  const bool known = has(ids_, selected);
  std::optional<S> sharing, watching, first;
  const auto better = [&](std::optional<S> &was, const S &id) { if (!was || id == selected) was = id; };
  for (const S &id : ids_) {
    if (!here(id)) continue;
    const ScreenUnit &u = h_.unit(id, 0);
    if (!first) first = id;
    if (u.mode() != "off") better(sharing, id);
    if (u.watched()) better(watching, id);
  }
  return sharing ? *sharing : watching ? *watching : known ? selected : first ? *first : ids_.empty() ? "" : ids_.front();
}

// shared/screen-mesh.js setChoice: checked against what's there now. There's one virtual display.
S ScreenSet::wrong(const S &id, const Json &want, const Json &displays) {
  const auto connected = h_.connected();
  Json kept{std::initializer_list<std::pair<S, Json>>{}};
  bool virtualTaken = false;
  for (const auto &[k, v] : table_.map()) {
    if (!has(connected, k) || (v["mode"].is("mirror") && !there(displays, v["displayId"].s()))) continue;
    if (v["mode"].is("virtual") && virtualTaken) continue;
    kept.set(k, v), virtualTaken |= v["mode"].is("virtual");
  }
  if (!has(connected, id)) return "device";
  kept.erase(id);
  bool taken = false;
  for (const auto &x : kept.map()) taken |= x.second["mode"].is("virtual");
  if (want["mode"].is("mirror") && !there(displays, want["displayId"].s())) return "display";
  if (want["mode"].is("virtual") && taken) return "virtual-limit";
  if (!want["mode"].is("none") && kept.map().size() >= kDevices) return "full";
  if (!want["mode"].is("none")) kept.set(id, want);
  return table_ = kept, "";
}

Json ScreenSet::setTarget(const S &id, const Json &choice) {
  if (!has(ids_, id)) return no("device");
  ScreenUnit &u = h_.unit(id, 0);
  if (js::truthy(choice["add"]) || js::truthy(choice["ch"])) return more(id, u, choice);
  const S mode = choice["mode"].is("mirror") || choice["mode"].is("extend") ? choice["mode"].s() : "off";
  const Json displays = h_.displays();
  Json want{{"mode", mode == "off" ? "none" : mode == "mirror" ? "mirror" : "virtual"}};
  if (mode == "mirror") {
    S d = js::truthy(choice["displayId"]) ? js::str(choice["displayId"]) : "";
    if (d.empty()) for (const Json &x : displays.list()) if (x["primary"].yes()) { d = x["id"].s(); break; }
    want.set("displayId", d);
  }
  if (const S why = wrong(id, want, displays); !why.empty()) {
    u.fail(why == "virtual-limit" ? "The virtual display is already used by another device" : "That choice isn’t possible now");
    return h_.change(), no(why.c_str());
  }
  const S there = mode != "off" ? placeOf(choice) : ""; // which of its monitors it fills there
  mode == "mirror" ? u.place(want["displayId"].s(), there) : u.place(there);
  u.setMode(mode), u.sendState(); // the monitor alone may have changed
  return Json{{"ok", true}};
}

// Another screen of ours to the same device: only while its viewer takes them and the first is on; Mirror only. Made once and kept.
Json ScreenSet::more(const S &id, ScreenUnit &base, const Json &choice) {
  std::vector<int> &made = more_[id];
  const double asked = js::truthy(choice["ch"]) ? js::number(choice["ch"]) : 0;
  const auto mine = [&](double ch) { return ch == int(ch) && std::find(made.begin(), made.end(), int(ch)) != made.end(); };
  if (choice["mode"].is("off")) {
    if (mine(asked)) {
      ScreenUnit &u = h_.unit(id, int(asked));
      u.place(""), u.setMode("off"), u.sendState(), h_.change();
    }
    return Json{{"ok", true}};
  }
  if (!base.takesMore() || base.mode() == "off") return no("multi");
  const S display = js::truthy(choice["displayId"]) ? js::str(choice["displayId"]) : "";
  if (!there(h_.displays(), display)) return no("display");
  int n = asked >= 1 && asked == int(asked) ? int(asked) : 0;
  if (!js::truthy(Json(asked))) for (int k = 1; k <= kMore && !n; k++) if (!mine(k) || h_.unit(id, k).mode() == "off") n = k;
  if (n < 1 || n > kMore) return no("full");
  if (!mine(n)) made.push_back(n);
  ScreenUnit &u = h_.unit(id, n);
  u.place(display, placeOf(choice)), u.setMode("mirror"), u.sendState(), h_.change();
  return Json{{"ok", true}, {"ch", n}};
}

Json ScreenSet::view() const {
  const S on = active();
  Json targets = Json::List{};
  for (const S &id : ids_) {
    if (!here(id)) continue;
    const ScreenUnit &u = h_.unit(id, 0);
    Json more = Json::List{};
    if (const auto m = more_.find(id); m != more_.end())
      for (const int ch : m->second) if (const ScreenUnit &x = h_.unit(id, ch); x.mode() != "off")
        more.push(Json{{"ch", ch}, {"monitor", x.monitor()}, {"place", x.placed()}, {"status", x.how().first}, {"error", x.how().second}});
    const Json d = h_.device(id);
    targets.push(Json{{"id", id}, {"name", d["name"]}, {"os", d["os"]}, {"mode", u.mode()}, {"monitor", u.monitor()}, {"place", u.placed()}, {"multi", u.takesMore()}, {"more", more},
      {"status", u.how().first}, {"error", u.how().second}, {"busy", u.busy()}, {"active", id == on}});
  }
  return Json{{"deviceId", on.empty() ? Json() : Json(on)}, {"displays", h_.displays()}, {"targets", targets}};
}

} // namespace td
