// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacown.h"
#include "js.h"
#include <cmath>
#include <csignal>

namespace td::mac {

OwnApps::OwnApps(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)) {
  if (h_.several) {
    apps::MeshMoves::Hooks m;
    m.selected = h_.selected, m.select = h_.select;
    moves_ = std::make_unique<apps::MeshMoves>(std::move(m));
  } else unit("");
  CutApps::Hooks c;
  c.request = [this](const char *cmd, Json a, std::function<void(const std::string &, const Json &)> done) { p_.helper.request(cmd, std::move(a), std::move(done), 20000); };
  c.send = [this](const Json &m) { if (const auto x = now()) h_.send(h_.several ? x->deviceId : "", m); };
  c.connected = [this] { return !over_ && now().has_value(); };
  c.allowed = [this] { const auto x = now(); return x ? may(x->deviceId) : !h_.several && may(""); };
  c.sharing = h_.sharing, c.share = h_.share;
  c.target = [this]() -> std::optional<CutApps::Area> {
    const std::string held = cut_ && h_.file()["apps"]["onVirtual"].yes() ? h_.virtualId() : "";
    const Json *d = display(held);
    if (held.empty() || !d) d = display(h_.stream()["monitor"].s());
    if (!d) d = display("");
    if (!d) return std::nullopt;
    const Json &b = (*d)["bounds"];
    const double k = (*d)["scaleFactor"].num(1), w = b["width"].num(), ht = b["height"].num();
    if (w <= 0 || ht <= 0) return std::nullopt;
    return CutApps::Area{b["x"].num(), b["y"].num(), w, ht, std::round(w * k), std::round(ht * k)};
  };
  c.picture = [this] { const Json s = h_.stream(); return std::pair(s["width"].num(), s["height"].num()); };
  c.work = [this] { const Json *d = display(""); return d ? std::pair((*d)["workArea"]["x"].num(), (*d)["workArea"]["y"].num()) : std::pair(0.0, 0.0); };
  c.hold = [this](bool on) { h_.hold("apps-open", on, [] {}); };
  c.mayHold = [this] { const Json f = h_.file(); return f["apps"]["onVirtual"].yes() && !f["virtual"]["enabled"].yes(); };
  c.alive = [](double pid) { return pid > 0 && !::kill(pid_t(pid), 0); };
  c.changed = p_.push, c.log = p_.log;
  cut_ = std::make_unique<CutApps>(p_.loop, std::move(c));
}
OwnApps::~OwnApps() {
  *alive_ = false;
  shutdown();
}

const Json *OwnApps::display(const std::string &id) const {
  const Json *best = nullptr;
  for (const Json &d : p_.system()["displays"].list()) {
    if (!id.empty() && js::str(d["id"]) == id) return &d;
    if (id.empty() && (!best || d["primary"].yes())) best = &d;
  }
  return best;
}
Json OwnApps::displays() const {
  Json l = Json::List{};
  for (const Json &d : p_.system()["displays"].list()) {
    const Json &b = d["bounds"], &w = d["workArea"];
    l.push(Json{{"x", b["x"]}, {"y", b["y"]}, {"w", b["width"]}, {"h", b["height"]}, {"main", d["primary"]}, {"scale", d["scaleFactor"]}, {"workW", w["width"]}, {"workH", w["height"]}});
  }
  return l;
}
apps::MacApps *OwnApps::there(const std::string &id) const {
  const auto x = units_.find(id);
  return x == units_.end() ? nullptr : x->second.get();
}
apps::MacApps &OwnApps::unit(const std::string &id) {
  if (apps::MacApps *const u = there(id)) return *u;
  apps::MacApps::Hooks m;
  m.request = [this](const char *cmd, Json a, apps::Done done) { p_.helper.request(cmd, std::move(a), std::move(done), 20000); };
  m.helper = [this](const char *cmd, Json a) { h_.input->helper(cmd, std::move(a)); }; // in the order it came
  m.send = [this, id](const Json &x) { h_.send(id, x); };
  m.connected = [this, id] { return !over_ && h_.peer(id).has_value(); };
  m.bluetooth = [this, id] { const auto c = h_.peer(id); return c && c->ble; };
  m.allowed = [this, id] { return may(id); };
  m.swap = [this, id] { const auto c = h_.peer(id); return c && c->os != "mac" && !p_.settings()["keys"]["swapCtrlCmd"].is(false); };
  m.settings = [this] { return Json{{"apps", p_.settings()["pcApps"]}, {"bitrateMbps", p_.settings()["pcScreen"]["mbps"]}}; };
  m.displays = [this] { return displays(); };
  m.virtualBounds = [this] {
    const std::string v = h_.virtualId();
    const Json *const d = v.empty() ? nullptr : display(v);
    return d ? Json{{"x", (*d)["bounds"]["x"]}, {"y", (*d)["bounds"]["y"]}} : Json();
  };
  m.hold = [this, id](bool on, std::function<void()> then) { // one display for every device's
    const bool was = !holds_.empty();
    on ? void(holds_.insert(id)) : void(holds_.erase(id));
    was == !holds_.empty() ? then() : h_.hold("apps", on, std::move(then));
  };
  m.cursor = [this] { return cursor_; };
  m.fps = [this, id] {
    ScreenDisplay first;
    for (const ScreenDisplay &d : h_.screens(id).displays()) if (d.primary || first.id.empty()) first = d;
    return double(PcScreen::fps(first, p_.settings()["pcScreen"]["fps"].i()));
  };
  m.start = [this, id](const Json &o) { return h_.screens(id).window(o); };
  m.stop = [this, id](int session) { h_.screens(id).windowStop(session); };
  m.changed = [this] { if (!over_) p_.push(); };
  apps::MacApps &x = *(units_[id] = std::make_unique<apps::MacApps>(p_.loop, std::move(m)));
  x.helperReady();
  return x;
}

void OwnApps::welcome(const std::string &id) { unit(id).client(); }
void OwnApps::closed(const std::string &id) {
  if (moves_) moves_->closed(id);
  if (apps::MacApps *const u = there(id)) u->closed();
  cut_->closed();
}
bool OwnApps::message(const Json &m, const std::string &id) {
  const std::string &t = m["t"].s();
  if (t == "apps.list" || t == "app.launch" || t == "app.focus" || t == "app.close") {
    if (!h_.several || h_.selected() == id) cut_->message(m);
    return true;
  }
  if (t.compare(0, 4, "papp") != 0 && t.compare(0, 3, "in.") != 0) return false;
  // What this Mac asked of another one's apps comes back with these names too (apppeerapps.h).
  if (t == "papps.result" || t == "papp.launched" || t == "papp.windows") return false;
  if (moves_ && t == "papp.policy") moves_->policy(id, m);
  if (t != "papp.return") return unit(id).message(m);
  p_.window.call("cursor", Json(std::initializer_list<std::pair<std::string, Json>>{}), [this, m, id, alive = std::weak_ptr<bool>(alive_)](const Json &c) {
    if (alive.expired() || over_) return;
    cursor_ = {c["x"].num(), c["y"].num()};
    if (apps::MacApps *const u = there(id)) u->message(m);
  });
  return true;
}
void OwnApps::helperReady() { for (const auto &x : units_) x.second->helperReady(); }
void OwnApps::windowState(const std::string &id, int session, const std::string &status, const std::string &error) {
  if (status == "failed" || status == "ended") p_.log("[apps] a window's picture " + status + (error.empty() ? "" : ": " + error));
  if (apps::MacApps *const u = there(id)) u->state(session, status);
}
void OwnApps::moveWindow(const Json &m, const std::string &to) {
  const double wid = m["moving"].num(), pid = m["movingPid"].num();
  if (!wid || (h_.returnWindow && h_.returnWindow(wid)) || !p_.settings()["pcApps"]["moveWindows"].yes()) return;
  apps::MacApps *const u = there(key(to));
  if (!u || (moves_ && !moves_->ready(to, [u](bool v) { u->accept(v); }))) return;
  u->moveOut(wid, pid, [this, alive = std::weak_ptr<bool>(alive_)](bool ok) {
    if (!ok && !alive.expired()) p_.log("[apps] window not moved: Move windows is off on the other computer, or it can’t go (Bluetooth, gone, already there)");
  });
}
void OwnApps::changed(const std::string &section) { if (section == "pcApps") allowed(); }
void OwnApps::allowed() {
  for (const auto &x : units_) x.second->apply();
  cut_->apply(h_.file()["apps"]["onVirtual"].yes());
}
bool OwnApps::waits(const std::string &name, const Json &, std::function<void(const Json &)> answer) {
  if (name != "ownApps") return false;
  apps::MacApps *u = selected();
  if (!u && !units_.empty()) u = units_.begin()->second.get();
  u ? u->own(std::move(answer)) : answer(Json::List{});
  return true;
}
void OwnApps::bringBack() { for (const auto &x : units_) x.second->bringBack(); }
bool OwnApps::adopt(const std::string &app) { // to another Mac each window on its own, else cut out of the picture
  const auto c = now();
  if (!c) return false;
  if (c->os != "mac") return cut_->adopt(app);
  apps::MacApps *const u = selected();
  if (u) u->adopt(app, [](bool) {});
  return u != nullptr;
}
void OwnApps::unadopt(const std::string &app) {
  for (const auto &x : units_) x.second->unadopt(app);
  cut_->unadopt(app);
}
size_t OwnApps::moved() const {
  size_t n = 0;
  for (const auto &x : units_) n += size_t(x.second->view()["moved"].i());
  return n;
}
Json OwnApps::view() const {
  const Json &s = p_.settings()["pcApps"];
  const apps::MacApps *const u = selected();
  const Json v = u ? u->view() : Json();
  int streaming = 0;
  for (const auto &x : units_) streaming += x.second->view()["streaming"].i();
  return Json{{"allow", s["allow"]}, {"launched", cut_->launched()}, {"windows", cut_->windows()}, {"sent", v["open"].i()}, {"open", v["open"].i()}, {"macAccepts", v["accepts"].yes()}, {"streaming", streaming}, {"moved", moved()},
    {"moveWindows", s["moveWindows"]}, {"moveKey", s["moveKey"]}, {"hidden", s["hidden"].kind() == Json::Array ? s["hidden"] : Json(Json::List{})}, {"message", ""}};
}
void OwnApps::shutdown() {
  if (over_) return;
  cut_->unadopt();
  for (const auto &x : units_) x.second->shutdown();
  over_ = true;
}

} // namespace td::mac
