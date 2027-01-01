// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The sender lists a window before offering its picture. Queue the offer until the page is ready.
#include "peerapps.h"
#include "jstext.h"
#include <set>

namespace td {
namespace {
using S = std::string;
S str(const Json &v) { return v.kind() == Json::Null ? "" : js::str(v); }
double number(const Json &x, double fallback = 0) {
  auto n = js::number(x);
  return std::isfinite(n) && n ? n : fallback;
}
bool wid(const Json &x) {
  if (!x.has("wid") || x["wid"].kind() == Json::Object) return false;
  auto &v = x["wid"];
  if (v.kind() == Json::String || v.kind() == Json::Array) {
    auto s = js::trim(js::str(v));
    size_t used = 0;
    auto n = js::real(s, &used);
    return used == s.size() && std::isfinite(n);
  }
  return std::isfinite(v.num());
}
bool session(const Json &v) { return v.kind() == Json::Number || (v.kind() == Json::String && v.s().size() <= 1024); }
}
PeerApps::~PeerApps() {
  alive_.reset();
  for (auto &w : wins_)
    if (w.timer) clock_.cancel(w.timer);
}
void PeerApps::welcome(const S &os) {
  active_ = true;
  fromMac_ = os == "mac" && !mac();
  rz_ = false;
  apps_ = Json::List{};
  message_.clear();
  launch_ = Json({});
  policy();
  if (mac() && h_.allowed()) refresh();
}
void PeerApps::closed() {
  active_ = false;
  if (!mac()) loading_ = false;
  sync(Json::List{});
  if (mac()) h_.change();
}
bool PeerApps::message(const Json &m) {
  auto &t = m["t"];
  if (t.is("papps.result")) {
    if (!appsHere()) return true;
    loading_ = false;
    apps_ = Json::List{};
    for (auto &a : m["apps"].list()) {
      if (a["id"].kind() == Json::Null) continue;
      auto &icon = a["icon"].s();
      apps_.push(Json{{"id", js::cut(str(a["id"]), 1024)},
                      {"name", js::cut(str(a["name"]), 200)},
                      {"icon", icon.rfind("data:image/png;base64,", 0) == 0 ? icon : ""}});
    }
    h_.change();
  } else if (t.is("papp.launched")) {
    if (!appsHere() || (!mac() && m["ok"])) return true;
    auto id = js::str(m["id"]);
    auto a = app(id);
    if (mac())
      launch_.set(id, m["ok"] ? "ok" : m["why"] ? js::str(m["why"]) : "didn’t start");
    else
      message_ = "Couldn’t open " + (a ? a["name"].s() : "the app") + (m["why"] ? ": " + js::str(m["why"]) : "");
    h_.change();
  } else if (t.is("papp.windows")) {
    if (active_ && accepting() && m["windows"].kind() == Json::Array) sync(m["windows"]);
  } else if (t.is("rtc2.offer")) {
    if (!m["kind"].is("window") || (mac() && m["win"].is("view"))) return false;
    if (!active_ || !accepting() || !wid(m) || m["sdp"].kind() != Json::String || !session(m["session"])) return true;
    auto w = find(number(m["wid"]));
    if (!w) return true;
    w->session = m["session"];
    Json offer{{"t", "offer"}, {"session", w->session}, {"sdp", m["sdp"]}};
    if (m.has("ice")) offer.set("ice", m["ice"]);
    if (mac()) {
      offer.set("audio", false);
      offer.set("volume", 0);
      offer.set("input", true);
    } else {
      auto p = h_.pacing();
      offer.set("pacing", p.empty() ? "fast" : p);
    }
    tell(*w, std::move(offer));
  } else if (t.is("tds.offer")) { // an app's window through TdStream (screens.h); ip: whoever hands it in says it
    if (!m["kind"].is("window")) return false;
    const auto port = m["port"].num();
    if (!active_ || !accepting() || !wid(m) || !session(m["session"]) || !(port >= 1 && port <= 65535)) return true;
    auto w = find(number(m["wid"]));
    if (!w) return h_.send(Json{{"t", "tds.leave"}, {"session", m["session"]}}), true;
    w->session = m["session"];
    tell(*w, Json{{"t", "offer"}, {"session", w->session}, {"n", m["n"]}, {"key", m["key"]}, {"ip", m["ip"]}, {"port", m["port"]}});
  } else if (t.is("rtc2.ice") || t.is("rtc2.stop")) {
    if ((mac() ? m["win"].is("view") : !m["win"].is("send")) || !session(m["session"])) return false;
    for (auto &w : wins_)
      if (w.session.text() == m["session"].text()) {
        if (t.is("rtc2.ice"))
          tell(w, m);
        else {
          w.session = {};
          release(w);
          tell(w, Json{{"t", "stop"}, {"why", ""}});
        }
        return true;
      }
    return false;
  } else
    return false;
  return true;
}
void PeerApps::ready(Id id) {
  auto w = find(id);
  if (!w) return;
  w->ready = true;
  for (auto &m : std::exchange(w->queue, {})) h_.window(id, "tell", m);
}
void PeerApps::out(Id id, Json m) {
  auto w = find(id);
  if (!w || !active_) return;
  const auto &t = m["t"];
  if ((t.is("rtc2.answer") || t.is("rtc2.ice")) && m.has("session") && m["session"].text() == w->session.text())
    m.set("win", "view");
  else if (t.is("in.mu") || ((t.is("in.mm") || t.is("in.md") || t.is("in.wh")) && (w->focused || w->info["popup"])))
    m.set("wid", id);
  else
    return;
  h_.send(m);
}
void PeerApps::acceptReZume(bool on) {
  if (rz_.is(on)) return;
  rz_ = on;
  policy();
  if (!accepting()) sync(Json::List{});
}
bool PeerApps::accepting() const { return (!fromMac_ && (h_.allowed() || rz_.yes())) || h_.moves(); }
void PeerApps::policy() {
  if (active_) h_.send(Json{{"t", "papp.policy"}, {"accept", accepting()}});
}
void PeerApps::apply() {
  policy();
  if (!accepting())
    sync(Json::List{});
  else if (apps_.list().empty())
    refresh();
  h_.change();
}
void PeerApps::refresh() {
  if (!appsHere() || (!mac() && !h_.allowed())) return;
  if (h_.send(Json{{"t", "papps.list"}}) || mac()) {
    loading_ = true;
    h_.change();
  }
}
void PeerApps::launch(const Json &v) {
  if (!appsHere() || !h_.allowed() || (!mac() && v.kind() != Json::String)) return;
  auto id = js::str(v);
  for (auto &w : wins_)
    if (w.info["id"].is(id) && !w.info["popup"]) return h_.window(w.id(), "focus", {});
  auto a = app(id);
  message_.clear();
  Json name = a && (!mac() || a["name"]) ? a["name"] : Json{{"key", "the app"}};
  h_.popup("away", Json{{"key", "Opening {app} on {name}…"}, {"vars", Json{{"app", name}, {"name", h_.name()}}}});
  if (mac()) launch_.set(id, "");
  h_.send(Json{{"t", "papp.launch"}, {"id", id}});
  h_.change();
}
PeerApps::Win *PeerApps::find(Id id) {
  for (auto &w : wins_)
    if (w.id() == id) return &w;
  return nullptr;
}
void PeerApps::sync(const Json &list) {
  std::set<Id> seen, moved;
  if (fromMac_)
    for (auto &x : list.list())
      if (x["moved"].yes() && !x["popup"] && wid(x)) moved.insert(number(x["wid"]));
  for (auto &r : list.list()) {
    if (!wid(r)) continue;
    auto id = number(r["wid"]), owner = number(r["owner"]);
    if (fromMac_ && !moved.count(id) && !(r["popup"] && moved.count(owner))) continue;
    bool popup = r["popup"].yes();
    if (popup && (!r.has("owner") || !find(owner) || find(owner)->info["popup"])) continue;
    auto size = [&](const char *k, int least, int otherwise) {
      return std::max(popup ? 8. : double(least), number(r[k], popup ? 8 : otherwise));
    };
    Json info{{"wid", id},
              {"id", str(r["id"])},
              {"title", r["title"] ? js::cut(str(r["title"]), 300) : ""},
              {"w", size("w", 80, 800)},
              {"h", size("h", 60, 600)},
              {"scale", std::clamp(number(r["scale"], 1), 1., 4.)},
              {"popup", popup},
              {"owner", owner},
              {"x", number(r["x"])},
              {"y", number(r["y"])},
              {"maxW", std::max(0., number(r["maxW"]))},
              {"maxH", std::max(0., number(r["maxH"]))},
              {"moved", r["moved"].yes()}};
    seen.insert(id);
    auto w = find(id);
    auto details = title(info);
    details.set("info", info);
    if (!w) {
      wins_.push_back(Win{info});
      w = &wins_.back();
      if (mac() && driven_ && info["moved"]) tell(*w, Json{{"t", "cursor"}, {"own", true}});
      h_.window(id, "open", details);
    } else {
      auto old = std::exchange(w->info, info);
      auto changed = [&](const char *k) { return old[k].num() != info[k].num(); };
      details.set("resize", (changed("w") || changed("h")) && clock_.now() - w->sizedAt > 1500);
      h_.window(id, "update", details);
      if (!popup) {
        auto m = title(info);
        m.set("t", "title");
        tell(*w, std::move(m));
      }
    }
  }
  std::vector<Id> gone;
  for (auto &w : wins_)
    if (!seen.count(w.id())) gone.push_back(w.id());
  for (auto id : gone) shut(id);
  h_.change();
}
bool PeerApps::returnWindow(Id id) {
  auto w = find(id);
  if (!active_ || !w || !w->info["moved"]) return false;
  h_.send(Json{{"t", "papp.return"}, {"wid", id}});
  return true;
}
bool PeerApps::returnFocused() {
  for (auto &w : wins_)
    if (w.focused && returnWindow(w.id())) return true;
  return false;
}
bool PeerApps::focused() const {
  for (auto &w : wins_)
    if (w.focused) return true;
  return false;
}
void PeerApps::driven(bool on) {
  if (!mac() || driven_ == on) return;
  driven_ = on;
  for (auto &w : wins_)
    if (w.info["moved"] && !w.info["popup"]) tell(w, Json{{"t", "cursor"}, {"own", on}});
}
Json PeerApps::app(const S &id) const {
  for (auto &a : apps_.list())
    if (a["id"].is(id)) return a;
  return {};
}
Json PeerApps::title(const Json &info) const {
  auto a = app(info["id"].s());
  auto &name = a["name"].s();
  auto s = info["title"].s();
  auto key = mac() ? "PC app" : "App";
  bool empty = s.empty() && name.empty();
  if (info["moved"])
    s = h_.text("{title} (from {name})", Json{{"title", s.empty() ? h_.text(key, {}) : s}, {"name", h_.name()}});
  else if (s.empty())
    s = name.empty() ? h_.text(key, {}) : name;
  else if (!name.empty() && s.find(name) == S::npos)
    s += " · " + name;
  return Json{{"title", s}, {"titleKey", empty ? key : ""}};
}

void PeerApps::focus(Id id, bool on) {
  auto w = find(id);
  if (!w || w->info["popup"]) return;
  w->focused = on;
  if (on) {
    if (active_) h_.send(Json{{"t", "papp.focus"}, {"wid", id}});
  } else {
    release(*w);
    tell(*w, Json{{"t", "blur"}});
  }
}
void PeerApps::key(Id id, const Json &m) {
  auto w = find(id);
  if (!active_ || !w || w->info["popup"] || !session(w->session)) return;
  auto &code = m["code"].s();
  if (code.empty()) return;
  auto it = std::find(w->held.begin(), w->held.end(), code);
  bool down = m["type"].is("keyDown");
  const int mods = (m["shift"] ? 1 : 0) | (m["control"] ? 2 : 0) | (m["alt"] ? 4 : 0) | (m["meta"] ? 8 : 0);
  if (mac() && code == "CapsLock") {
    h_.send(Json{{"t", "in.kd"}, {"code", code}, {"mods", mods}, {"wid", id}});
    h_.send(Json{{"t", "in.ku"}, {"code", code}, {"wid", id}});
    return;
  }
  if (down) {
    if (it == w->held.end()) w->held.push_back(code);
  } else if (m["type"].is("keyUp")) {
    if (it != w->held.end()) w->held.erase(it);
  } else
    return;
  Json event{{"t", down ? "in.kd" : "in.ku"}, {"code", code}, {"wid", id}};
  if (mac() && down) event.set("mods", mods);
  h_.send(event);
  // Command can swallow key-up on the Mac.
  if (mac() && !down && (code == "MetaLeft" || code == "MetaRight")) {
    static const std::set<S> modsOnly{"ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "MetaLeft",
                                      "MetaRight", "AltLeft",    "AltRight",    "CapsLock"};
    for (auto &k : std::vector<S>(w->held))
      if (!modsOnly.count(k)) key(id, Json{{"type", "keyUp"}, {"code", k}});
  }
}
void PeerApps::release(Win &w) {
  for (auto &code : std::exchange(w.held, {}))
    if (active_) h_.send(Json{{"t", "in.ku"}, {"code", code}, {"wid", w.id()}});
}
void PeerApps::resize(Id id, double width, double height, bool finalSize) {
  auto w = find(id);
  if (!w || w->info["popup"]) return;
  w->width = width, w->height = height;
  if (finalSize && h_.os == "linux") return;
  if (w->timer) clock_.cancel(w->timer);
  auto send = [this, id, finalSize, life = std::weak_ptr<bool>(alive_)] {
    if (life.expired()) return;
    auto win = find(id);
    if (!win) return;
    win->timer = 0;
    if (!active_) return;
    auto &info = win->info;
    auto s = info["scale"].num();
    auto pw = std::round(win->width * s), ph = std::round(win->height * s);
    if (!finalSize && std::abs(pw - info["w"].num()) <= 2 && std::abs(ph - info["h"].num()) <= 2) return;
    win->sizedAt = clock_.now();
    h_.send(Json{{"t", "papp.size"}, {"wid", id}, {"w", pw}, {"h", ph}});
  };
  if (finalSize) return send();
  w->timer = clock_.after(int(std::max<int64_t>(0, 100 - (clock_.now() - w->sizedAt))), std::move(send));
}
bool PeerApps::close(Id id) {
  auto w = find(id);
  if (!w || w->info["popup"] || !active_) return true;
  h_.send(Json{{"t", "papp.close"}, {"wid", id}});
  return false;
}
void PeerApps::gone(Id id) {
  for (auto it = wins_.begin(); it != wins_.end(); ++it)
    if (it->id() == id) {
      if (it->timer) clock_.cancel(it->timer);
      release(*it);
      bool popup = it->info["popup"].yes();
      wins_.erase(it);
      if (!popup) h_.change();
      return;
    }
}
void PeerApps::shut(Id id) {
  auto w = find(id);
  if (!w) return;
  release(*w);
  if (w->timer) clock_.cancel(w->timer);
  wins_.remove_if([id](const Win &x) { return x.id() == id; });
  h_.window(id, "close", {});
}
void PeerApps::tell(Win &w, Json m) {
  if (w.ready)
    h_.window(w.id(), "tell", m);
  else
    w.queue.push_back(std::move(m));
}
void PeerApps::shutdown() {
  while (!wins_.empty()) shut(wins_.front().id());
}
Json PeerApps::view() const {
  Json windows = Json::List{};
  for (auto &w : wins_)
    if (!w.info["popup"]) windows.push(Json{{"wid", w.id()}, {"id", w.info["id"]}, {"title", w.info["title"]}, {"live", session(w.session)}});
  if (mac()) return Json{{"apps", apps_}, {"listing", loading_}, {"launch", launch_}, {"windows", windows}};
  return Json{{"list", apps_}, {"loading", loading_}, {"message", message_}, {"open", windows.list().size()}, {"peerPc", true}};
}
} // namespace td
