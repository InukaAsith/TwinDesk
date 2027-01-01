// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "apppeerapps.h"
#include "crypto.h"
#include "js.h"
#include "macapps.h"
#include "png.h"

namespace td {
namespace {
using S = std::string;
int point(double n) { return Json(std::floor(n + 0.5)).i(); }
}
AppPeerApps::~AppPeerApps() {
  alive_.reset();
  for (auto &u : units_) u.apps->shutdown();
}
AppPeerApps::Unit *AppPeerApps::unit(const S &id) {
  for (auto &u : units_)
    if (u.id == id) return &u;
  return nullptr;
}
AppPeerApps::Unit *AppPeerApps::ensure(const S &id) {
  if (auto u = unit(id)) return u;
  units_.push_back(Unit{id});
  auto &u = units_.back();
  PeerApps::Hooks h;
  h.os = h_.os;
  h.popup = h_.popup;
  h.text = h_.text;
  h.change = p_.push;
  h.name = [this, id] { return h_.name(id); };
  h.allowed = [this, id] { return p_.may ? p_.may(id, "apps", false) : bool(p_.settings()[h_.os == "mac" ? "papps" : "macApps"]["on"]); };
  h.moves = [this] { return bool(p_.settings()[h_.os == "mac" ? "apps" : "pcApps"]["moveWindows"]); };
  h.pacing = [this] { return p_.settings()["monitor"]["pacing"].s(); };
  h.send = [this, id](Json m) {
    if (m["t"].is("papp.policy")) m.set("tds", 1); // its windows may come through TdStream
    if (p_.to) return p_.to(id, m);
    if (!p_.peer()) return false;
    p_.tell(m);
    return true;
  };
  h.window = [this, &u](Id wid, const S &op, const Json &m) { window(u, wid, op, m); };
  u.apps = std::make_unique<PeerApps>(p_.loop, std::move(h));
  return &u;
}
void AppPeerApps::welcome(const S &id, const S &os) {
  auto u = ensure(id);
  u->os = os;
  u->apps->welcome(os);
}
void AppPeerApps::closed(const S &id) {
  if (auto u = unit(id)) u->apps->closed();
}
bool AppPeerApps::message(const Json &m, const S &from) {
  auto u = unit(from);
  if (!u) return false;
  if (!m["t"].is("tds.offer")) return u->apps->message(m);
  if (!m["kind"].is("window")) return false;
  Json x = m;
  x.set("ip", h_.address(from));
  return u->apps->message(x);
}
void AppPeerApps::apply() {
  for (auto &u : units_) u.apps->apply();
}
void AppPeerApps::acceptReZume(bool on) {
  for (auto &u : units_) u.apps->acceptReZume(on);
}
void AppPeerApps::driven(bool on) {
  for (auto &u : units_) u.apps->driven(on);
}
bool AppPeerApps::focused() const {
  for (auto &u : units_)
    if (u.apps->focused()) return true;
  return false;
}
bool AppPeerApps::returnFocused(const S &id) {
  auto u = unit(id);
  return u && u->apps->returnFocused();
}
bool AppPeerApps::returnWindow(double window) {
  for (auto &u : units_)
    for (auto &x : u.windows)
      if (window && x.second.system == window && u.apps->returnWindow(x.first)) return true;
  return false;
}
int AppPeerApps::open() const {
  int n = 0;
  for (auto &u : units_) n += int(std::count_if(u.windows.begin(), u.windows.end(), [](auto &x) { return !x.second.info["popup"]; }));
  return n;
}
Json AppPeerApps::docked() const {
  Json l = Json::List{};
  for (auto &u : units_) {
    std::map<S, Json> open;
    for (auto &[id, w] : u.windows) if (!w.info["popup"] && w.info["id"].kind() == Json::String) {
      Json &o = open[w.info["id"].s()];
      if (!o) o = Json{{"key", u.id + "\n" + w.info["id"].s()}, {"id", w.info["id"]}, {"name", w.title}, {"icon", ""}, {"titles", Json::List{}}};
      o.ref("titles").push(w.info["title"].s());
    }
    if (open.empty()) continue;
    const Json v = u.apps->view();
    for (auto &a : v["apps"].list()) if (const auto o = open.find(a["id"].s()); o != open.end()) o->second.set("name", a["name"]), o->second.set("icon", a["icon"]);
    for (auto &o : open) l.push(o.second);
  }
  return l;
}
void AppPeerApps::docked(const S &key, const S &what, int n) {
  for (auto &u : units_) {
    std::vector<std::pair<Id, Window *>> l;
    for (auto &[id, w] : u.windows) if (!w.info["popup"] && u.id + "\n" + w.info["id"].s() == key) l.push_back({id, &w});
    if (l.empty()) continue;
    if (what == "quit") {
      for (auto &x : l) u.apps->send(Json{{"t", "papp.close"}, {"wid", x.first}});
      return;
    }
    Window *pick = what == "focus" ? n >= 0 && size_t(n) < l.size() ? l[size_t(n)].second : nullptr
                                   : std::max_element(l.begin(), l.end(), [](auto &a, auto &b) { return a.second->front < b.second->front; })->second;
    if (pick && pick->child) pick->child->say({{"op", "front"}});
    return;
  }
}
void AppPeerApps::launch(const Json &app) {
  if (auto u = unit(h_.selected())) u->apps->launch(app);
}
bool AppPeerApps::call(const S &name, const Json &args, Done done) {
  if (name == "ownApps") {
    h_.ownApps(std::move(done));
    return true;
  }
  bool mac = h_.os == "mac";
  auto u = unit(h_.selected());
  if (!mac && u && u->os == "mac") return false; // Monitor 2's apps.js
  if (name == (mac ? "listPcApps" : "listApps")) {
    if (u) u->apps->refresh();
  } else if (name == (mac ? "openPcApp" : "launchApp")) {
    if (u) u->apps->launch(args.at(0));
  } else if (mac && name == "keepPcAppInDock") {
    if (u) h_.dock(u->id, args.at(0));
  } else if (!mac && name == "pinApp") {
    done(false);
    return true;
  } else
    return false;
  done({});
  return true;
}
Json AppPeerApps::view() const {
  bool mac = h_.os == "mac";
  Json out = mac ? Json{{"apps", Json::List{}}, {"listing", false}, {"launch", Json({})}, {"windows", Json::List{}}}
                 : Json{{"list", Json::List{}}, {"loading", false}, {"message", ""}, {"open", 0}, {"peerPc", true}};
  auto selected = h_.selected();
  int count = 0;
  Json windows = Json::List{};
  for (auto &u : units_) {
    auto v = u.apps->view();
    count += v["open"].i();
    for (auto &w : v["windows"].list()) windows.push(w);
    if (u.id == selected) out = std::move(v);
  }
  if (mac)
    out.set("windows", windows);
  else
    out.set("open", count);
  return out;
}
// ---- a window ----

// Its places are the system's pixels (the viewer's), the desktop's are points.
Json AppPeerApps::display(const Json &at, bool pixels) const {
  const Json *main = nullptr;
  for (auto &d : p_.system()["displays"].list()) {
    auto &b = d[pixels ? "native" : "bounds"];
    if (at && at["x"].num() >= b["x"].num() && at["x"].num() < b["x"].num() + b["width"].num() && at["y"].num() >= b["y"].num() && at["y"].num() < b["y"].num() + b["height"].num()) return d;
    if (!main || d["primary"]) main = &d;
  }
  return main ? *main : Json{{"scaleFactor", 1}, {"workArea", Json{{"x", 0}, {"y", 0}, {"width", 1280}, {"height", 720}}}};
}
// Never larger than the other one's work area (pixel for pixel, nothing scaled up) nor this monitor's.
void AppPeerApps::limit(Window &w) {
  if (!w.child || w.info["popup"] || !w.at) return;
  auto d = display(Json{{"x", w.at["x"].num() + w.at["w"].num() / 2}, {"y", w.at["y"].num() + w.at["h"].num() / 2}}, true);
  const double k = d["scaleFactor"].num(1);
  auto most = [&](const char *of, const char *dim, int least, double frame) {
    auto n = d["workArea"][dim].num();
    if (w.info[of]) n = std::min(n, std::floor(w.info[of].num() / w.info["scale"].num()));
    return point(std::max(double(least) - frame / k, n) * k);
  };
  w.child->say({{"op", "most"}, {"w", most("maxW", "width", 200, w.at["left"].num() + w.at["right"].num())}, {"h", most("maxH", "height", 150, w.at["top"].num() + w.at["bottom"].num())}});
}
// The app's icon on its window: the taskbar shows it.
void AppPeerApps::dress(Unit &u, Window &w) {
  if (!w.child || w.info["popup"]) return;
  const S &app = w.info["id"].s();
  S icon;
  if (u.apps) {
    const auto v = u.apps->view();
    for (auto &a : v[h_.os == "mac" ? "apps" : "list"].list()) if (a["id"].is(app) && a["icon"].s().size() > 22) icon = a["icon"].s().substr(22);
  }
  if (icon == w.icon && app == w.app) return;
  w.app = app, w.icon = icon;
  Json m{{"op", "icon"}, {"app", "org.macshare.pcapp." + MacApps::key(app)}};
  auto b = icon.empty() ? nullptr : png::open(js::unbase64(icon));
  if (b && (b->w > 64 || b->h > 64)) b = png::sized(*b, 64, 64);
  if (b) m.set("w", double(b->w)), m.set("h", double(b->h)), m.set("px", js::base64(b->px));
  w.child->say(m);
}
void AppPeerApps::window(Unit &u, Id id, const S &op, const Json &m) {
  if (op == "close") return void(u.windows.erase(id));
  if (op != "open" && !u.windows.count(id)) return;
  auto &w = u.windows[id];
  if (op == "tell") return tell(w, m);
  if (op == "focus") return w.child ? w.child->say({{"op", "front"}}) : void();
  w.info = m["info"], w.title = m["title"];
  const auto &i = w.info;
  if (op == "open") {
    w.number = ++number_;
    // One that's moved here comes in with the pointer: on its monitor, the title bar under it.
    if (!i["moved"] || i["popup"]) return open(u, id, w, Json());
    h_.pointer([this, life = std::weak_ptr<bool>(alive_), &u, id, n = w.number](const Json &at) {
      if (life.expired()) return;
      const auto x = u.windows.find(id);
      if (x != u.windows.end() && x->second.number == n && !x->second.child) open(u, id, x->second, at);
    });
    return;
  }
  if (!w.child) return;
  const double scale = i["scale"].num();
  if (i["popup"]) {
    const auto o = u.windows.find(i["owner"].num());
    if (o == u.windows.end() || !o->second.at) return;
    const double k = display(o->second.at, true)["scaleFactor"].num(1) / scale;
    w.child->say({{"op", "place"}, {"x", point(o->second.at["x"].num() + i["x"].num() * k)}, {"y", point(o->second.at["y"].num() + i["y"].num() * k)}, {"w", point(i["w"].num() * k)}, {"h", point(i["h"].num() * k)}});
    return;
  }
  w.child->say({{"op", "title"}, {"title", w.title}});
  dress(u, w);
  limit(w);
  if (m["resize"] && w.at) {
    const double k = display(w.at, true)["scaleFactor"].num(1) / scale;
    w.child->say({{"op", "place"}, {"w", point(i["w"].num() * k)}, {"h", point(i["h"].num() * k)}});
  }
}
void AppPeerApps::open(Unit &u, Id id, Window &w, const Json &at) {
  const auto &i = w.info;
  const bool popup = i["popup"].yes();
  const double scale = i["scale"].num();
  Json box{{"op", "place"}, {"first", true}};
  if (popup) {
    const auto o = u.windows.find(i["owner"].num());
    if (o == u.windows.end() || !o->second.at) return;
    const double k = display(o->second.at, true)["scaleFactor"].num(1) / scale;
    box.set("x", point(o->second.at["x"].num() + i["x"].num() * k)), box.set("y", point(o->second.at["y"].num() + i["y"].num() * k));
    box.set("w", point(i["w"].num() * k)), box.set("h", point(i["h"].num() * k));
  } else {
    const auto d = display(at, false);
    const double k = d["scaleFactor"].num(1);
    const auto place = [&](const char *axis, const char *dim, const char *side, double offset, double less) {
      const double start = d["workArea"][axis].num(), span = d["workArea"][dim].num(), size = std::min(double(point(i[side].num() / scale)), span - less);
      const double from = at ? std::max(start, std::min(start + span - size, at[axis].num() - (offset ? offset : size / 2))) : start + (span - size) / 2;
      box.set(axis, point((d["native"] ? d["native"][axis].num() : d["bounds"][axis].num()) + (from - d["bounds"][axis].num()) * k)), box.set(side, point(size * k));
    };
    place("x", "width", "w", 0, 0), place("y", "height", "h", 16, h_.os == "mac" ? 0 : 40);
  }
  const auto from = [this, life = std::weak_ptr<bool>(alive_), &u, id, n = w.number](const Json &m) {
    p_.loop.post([this, life, &u, id, n, m] { // it may end the window, and with it who says this
      const auto x = life.expired() ? u.windows.end() : u.windows.find(id);
      if (!life.expired() && x != u.windows.end() && x->second.number == n) said(u, id, m);
    });
  };
  w.child = std::make_unique<Child>(p_.loop, std::vector<S>{h_.program, "view", popup ? "menu" : "app"}, from, [from] { from(Json{{"say", "gone"}}); });
  w.child->say({{"op", "title"}, {"title", w.title}});
  dress(u, w);
  w.child->say(box);
  u.apps->ready(id);
}
// What today's page is told.
void AppPeerApps::tell(Window &w, const Json &m) {
  if (!w.child) return;
  const auto &t = m["t"];
  if (t.is("offer")) {
    w.session = m["session"], w.n = m["n"], w.line = ++number_;
    if (m["key"]) w.child->say({{"op", "join"}, {"session", w.line}, {"key", m["key"]}, {"ip", m["ip"]}, {"port", m["port"]}});
    else w.child->say({{"t", "rtc.offer"}, {"session", w.line}, {"sdp", m["sdp"]}, {"ice", m["ice"]}, {"steady", m["pacing"].is("steady")}, {"pacing", m["pacing"]}});
  } else if (t.is("rtc2.ice")) {
    Json x = m;
    x.set("t", "rtc.ice"), x.set("session", w.line);
    w.child->say(x);
  } else if (t.is("stop")) {
    w.session = Json();
    w.child->say({{"t", "stream.stop"}});
  }
}
void AppPeerApps::said(Unit &u, Id id, const Json &m) {
  auto &w = u.windows[id];
  const auto &say = m["say"], &t = m["t"];
  if (say.is("gone") || (say.is("window") && m["what"].is("failed"))) {
    u.windows.erase(id);
    return u.apps->gone(id);
  }
  if (say.is("window") && m["what"].is("closed")) {
    if (!u.apps->close(id)) return; // it's closed over there, and goes with that
    u.windows.erase(id);
    return u.apps->gone(id);
  }
  if (say.is("focus")) {
    if (m["on"]) w.front = p_.loop.now();
    u.apps->focus(id, m["on"].yes());
    return h_.front ? h_.front() : void();
  }
  if (say.is("place")) {
    const Json was = std::exchange(w.at, m);
    w.system = std::strtod(m["window"].s().c_str(), nullptr);
    if (w.info["popup"]) return;
    if (!was) for (auto &[n, x] : u.windows) if (x.info["popup"] && x.info["owner"].num() == id && !x.child) open(u, n, x, Json()); // its menus waited for it
    if (!was || was["left"].num() != m["left"].num() || was["top"].num() != m["top"].num()) limit(w);
    if (m["min"] || (!m["last"] && was && was["w"].num() == m["w"].num() && was["h"].num() == m["h"].num())) return;
    const double k = display(m, true)["scaleFactor"].num(1);
    if (was || m["last"]) u.apps->resize(id, m["w"].num() / k, m["h"].num() / k, m["last"].yes());
    return;
  }
  if (t.is("in.kd") || t.is("in.ku")) return u.apps->key(id, Json{{"type", t.is("in.kd") ? "keyDown" : "keyUp"}, {"code", m["code"]}});
  if (t.s().rfind("in.", 0) == 0) return u.apps->out(id, m);
  if (!w.session || !m["session"].is(w.line)) return; // of one before
  if (t.is("rtc.answer") || t.is("rtc.ice")) {
    Json x = m;
    x.set("t", t.is("rtc.answer") ? "rtc2.answer" : "rtc2.ice"), x.set("session", w.session);
    u.apps->out(id, x);
  } else if (say.is("ready")) u.apps->send(Json{{"t", "tds.answer"}, {"session", w.session}, {"n", w.n}, {"port", m["port"]}});
  else if (say.is("failed")) {
    if (p_.log) p_.log("A window from " + h_.name(u.id) + ", TdStream " + w.session.text() + ": " + m["error"].s());
    u.apps->send(Json{{"t", "tds.leave"}, {"session", w.session}, {"n", w.n}, {"why", m["error"]}});
  }
}
} // namespace td
