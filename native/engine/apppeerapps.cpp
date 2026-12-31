// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Each appview (pcview on a Mac) answers only its own sender.
#include "apppeerapps.h"
#include "js.h"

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
  h.send = [this, id](const Json &m) {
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
  return u && u->apps->message(m);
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
bool AppPeerApps::returnFocused() {
  for (auto &u : units_)
    if (u.apps->returnFocused()) return true;
  return false;
}
bool AppPeerApps::returnWindow(int page) {
  for (auto &u : units_)
    for (auto &x : u.windows)
      if (x.second.page->id == page) return u.apps->returnWindow(x.first);
  return false;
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
Json AppPeerApps::area(const Json &at) const {
  Json primary{{"x", 0}, {"y", 0}, {"width", 1280}, {"height", 720}};
  for (auto &d : p_.system()["displays"].list()) {
    auto &b = d["bounds"];
    if (at && at["x"].num() >= b["x"].num() && at["x"].num() < b["x"].num() + b["width"].num() && at["y"].num() >= b["y"].num() &&
        at["y"].num() < b["y"].num() + b["height"].num())
      return d["workArea"];
    if (d["primary"]) primary = d["workArea"];
  }
  return primary;
}
void AppPeerApps::limit(Window &w) {
  auto at = w.page->at();
  auto wa = area(Json{{"x", at.x + at.w / 2.}, {"y", at.y + at.h / 2.}});
  auto maximum = [&](const char *k, const char *dim, int least) {
    auto n = wa[dim].num();
    if (w.info[k]) n = std::min(n, std::floor(w.info[k].num() / w.info["scale"].num()));
    return std::max(least, point(n + w.inset[dim].num()));
  };
  w.page->set("maxSize", Json::List{maximum("maxW", "width", 200), maximum("maxH", "height", 150)});
}
void AppPeerApps::window(Unit &u, Id id, const S &op, const Json &m) {
  bool mac = h_.os == "mac";
  S channel = mac ? "pcview" : "appview";
  auto &windows = u.windows;
  if (op == "close") {
    windows.erase(id);
    return;
  }
  if (op != "open" && !windows.count(id)) return;
  auto &w = windows[id];
  if (op == "tell") return w.page->tell(channel.c_str(), m);
  if (op == "focus") {
    if (w.minimized) w.page->set("min", false);
    w.page->show(true);
    w.page->focus();
    return;
  }
  w.info = m["info"];
  const auto &i = w.info;
  bool popup = i["popup"].yes();
  auto scale = i["scale"].num();
  Pages::Box box{0, 0, point(i["w"].num() / scale), point(i["h"].num() / scale)};
  int parent = 0;
  if (popup) {
    auto owner = windows.find(i["owner"].num());
    if (owner == windows.end() || !owner->second.page) return;
    auto &o = owner->second;
    parent = o.page->id;
    box.x = point(o.page->at().x + o.inset["x"].num() + i["x"].num() / scale);
    box.y = point(o.page->at().y + o.inset["y"].num() + i["y"].num() / scale);
  }
  if (op == "update") {
    if (popup) return w.page->place(box);
    w.page->set("title", m["title"]);
    limit(w);
    if (m["resize"]) {
      auto b = w.page->at();
      b.w = point(double(box.w) + w.inset["width"].num());
      b.h = point(double(box.h) + w.inset["height"].num());
      w.page->place(b);
    }
    return;
  }
  if (!popup) {
    auto at = i["moved"] ? h_.pointer() : Json();
    auto wa = area(at);
    auto place = [&](const char *axis, const char *dim, double offset, int &size) {
      auto start = wa[axis].num(), span = wa[dim].num();
      size = std::min(size, point(span - (!mac && S(axis) == "y" ? 40 : 0)));
      return point(start +
                   (at ? std::max(0., std::min(span - size, at[axis].num() - start - (offset ? offset : size / 2.))) : (span - size) / 2.));
    };
    box.x = place("x", "width", 0, box.w);
    box.y = place("y", "height", 16, box.h);
  }
  Pages::Want want;
  want.page = p_.app / (channel + ".html");
  want.preload = p_.app / ("preload-" + channel + ".js");
  want.query = {{"language", h_.language()}, {"title", m["title"].s()}, {"titleKey", m["titleKey"].s()}};
  want.title = m["title"].s();
  want.at = box;
  want.background = "#000000";
  want.autoplay = true;
  want.frame = want.inside = want.focusable = want.taskbar = want.resizable = want.maximizable = want.minimizable = !popup;
  if (!mac && !popup) {
    auto v = u.apps->view();
    for (auto &a : v["list"].list())
      if (a["id"].is(i["id"].s()) && a["icon"].s().size() > 22) want.icon = a["icon"].s().substr(22);
  }
  Pages::Heard heard;
  auto life = std::weak_ptr<bool>(alive_);
  heard.closing = [life, &u, id] { return life.expired() || u.apps->close(id); };
  heard.said = [life, &u, id, channel](const S &c, const Json &args) {
    if (life.expired()) return;
    if (c == channel + ":ready")
      u.apps->ready(id);
    else if (c == channel + ":out")
      u.apps->out(id, args.at(0));
    else if (c == "viewer-close")
      u.apps->close(id);
  };
  heard.happened = [this, life, &u, id](const S &e, const Json &v) {
    if (!life.expired()) event(u, id, e, v);
  };
  w.page = p_.pages.open(want, std::move(heard));
  if (popup)
    w.page->set("parent", parent);
  else {
    limit(w);
    w.page->set("keys", true);
  }
}
void AppPeerApps::event(Unit &u, Id id, const S &e, const Json &v) {
  auto it = u.windows.find(id);
  if (it == u.windows.end()) return;
  auto &w = it->second;
  if (e == "closed") {
    u.windows.erase(it);
    u.apps->gone(id);
    return;
  }
  if (e == "load" && v["at"].is("done")) w.page->show(!w.info["popup"]);
  if (e == "input") {
    u.apps->key(id, v);
    p_.window.send("win.key", Json{{"id", w.page->id}, {"n", v["n"]}, {"go", false}});
  }
  if (e == "state" && !v["min"] && !w.info["popup"]) {
    if (w.focused != v["focused"].yes()) u.apps->focus(id, w.focused = v["focused"].yes());
    w.inset = v["inset"];
    auto b = w.page->at();
    int width = b.w - w.inset["width"].i(), height = b.h - w.inset["height"].i();
    if (!w.width)
      limit(w);
    else if (width != w.width || height != w.height)
      u.apps->resize(id, width, height, false);
    w.width = width;
    w.height = height;
  }
  if (e == "state") w.minimized = v["min"].yes();
  if (e == "resized") u.apps->resize(id, w.width, w.height, true);
}
} // namespace td
