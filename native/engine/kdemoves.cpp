// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "kdemoves.h"
#include "js.h"
#include "jstext.h"
#include <cmath>
#include <limits>

namespace td::apps {

namespace {
constexpr int kResizeGuard = 1600; // stock Windows takes no size from here for 1500 ms after one of its own
constexpr int kStart = 15000, kLoad = 5000, kStop = 5000;
constexpr size_t kWindows = 6, kMenus = 6; // AppWindows' own number of menus

double round(double v) { return std::floor(v + 0.5); }
double n(const Json &m, const char *k) { return m[k].num(std::nan("")); }
bool number(const Json &v) { return v.kind() == Json::Number; }
bool same(const Json &a, const Json &b) { return a.kind() == b.kind() && a.text() == b.text(); }
bool one(const std::string &t, std::initializer_list<const char *> l) { return std::any_of(l.begin(), l.end(), [&](const char *x) { return t == x; }); }
bool unit(const Json &v) { return number(v) && v.num() >= 0 && v.num() <= 1; }
double truthy(const Json &v, double other) { return js::truthy(v) ? v.num(std::nan("")) : other; }
// Math.min and Math.max: not a number stays none.
double least(double a, double b) { return std::isnan(a) || std::isnan(b) ? std::nan("") : std::min(a, b); }
double most(double a, double b) { return std::isnan(a) || std::isnan(b) ? std::nan("") : std::max(a, b); }

const Json *entryDisplay(const Json &displays, const std::string &side, const std::optional<double> &offset) {
  const auto &l = displays.list();
  if (l.empty()) return nullptr;
  const Json *primary = &l[0];
  for (const Json &d : l) if (js::truthy(d["primary"])) { primary = &d; break; }
  if (l.size() < 2 || !offset || !std::isfinite(*offset)) return primary;
  const bool vertical = side == "left" || side == "right";
  const char *along = vertical ? "y" : "x", *size = vertical ? "h" : "w";
  double from = INFINITY, to = -INFINITY;
  for (const Json &d : l) from = std::min(from, d[along].num()), to = std::max(to, d[along].num() + d[size].num());
  const double at = from + std::min(to - from - 1, *offset * (to - from));
  const auto distance = [&](const Json &d) { return side == "right" ? d["x"].num() : side == "left" ? -d["x"].num() - d["w"].num() : side == "bottom" ? d["y"].num() : -d["y"].num() - d["h"].num(); };
  const Json *best = nullptr;
  for (const Json &d : l) if (at >= d[along].num() && at < d[along].num() + d[size].num() && (!best || distance(d) < distance(*best))) best = &d;
  return best ? best : primary;
}
} // namespace

// Bounds are logical on both desktops; only the line has pixels.
Target target(const Crossing &c, const std::string &side, const Json &drag) {
  const Json *d = entryDisplay(c.displays, side, c.offset), none;
  if (!d) d = &none;
  const Json &s = js::truthy((*d)["scale"]) ? (*d)["scale"] : drag["scale"];
  const double scale = round((number(s) && s.num() >= 1 && s.num() <= 4 ? s.num() : 1) * 120) / 120;
  const auto pixels = [&](const char *over, const char *screen, const char *own) {
    const double size = least(truthy((*d)[over], INFINITY), truthy(drag[screen], truthy((*d)[over], n(drag, own))));
    return most(1, least(8192, round(size * scale)));
  };
  return {pixels("w", "screenWidth", "width"), pixels("h", "screenHeight", "height"), scale};
}

// Room for the copy's own title bar; the same shape even where the other desktop is smaller one way only.
Size fit(double width, double height, const Target &t) {
  const double by = least(1, least((t.width / t.scale - 16) / width, (t.height / t.scale - 80) / height));
  return {most(1, round(width * by)), most(1, round(height * by))};
}

namespace {
Json sizeOf(const Size &s) { return Json{{"width", s.width}, {"height", s.height}}; }
} // namespace

bool KdeMoves::Menu::local() const { return js::truthy(info["local"]); }

bool KdeMoves::eligible(const std::string &session, const std::string &desktop) {
  return session == "wayland" && desktop.size() == 3 && (desktop[0] | 32) == 'k' && (desktop[1] | 32) == 'd' && (desktop[2] | 32) == 'e';
}

KdeMoves::KdeMoves(Clock &clock, std::string binary, Hooks hooks) : clock_(clock), binary_(std::move(binary)), on_(std::move(hooks)), component_(bool(on_.component)) { apply(); }

KdeMoves::~KdeMoves() {
  closed_ = true;
  shutdown();
  clock_.cancel(stopTimer_);
}

bool KdeMoves::active(const Json &pcApps) const { return js::truthy(pcApps["moveWindows"]) && ready(); }
KdeMoves::W KdeMoves::find(const std::string &id) const {
  for (const W &w : windows_) if (w->uuid == id) return w;
  return nullptr;
}
KdeMoves::W KdeMoves::find(const AppWindows *pc, Id id) const {
  for (const W &w : windows_) if (w->pc == pc && w->wid == id) return w;
  return nullptr;
}
size_t KdeMoves::moved(const AppWindows *pc) const { return size_t(std::count_if(windows_.begin(), windows_.end(), [&](const W &w) { return w->pc == pc; })); }
std::string KdeMoves::uuid(const AppWindows *pc, Id id) const {
  const W w = find(pc, id);
  return w ? w->uuid : "";
}
KdeMoves::MenuPtr KdeMoves::menu(const AppWindows *pc, Id id) const {
  for (const W &w : windows_) {
    if (w->pc != pc || !w->live) continue;
    for (const MenuPtr &m : w->menus) if (m->wid == id && !m->failed && (m->local() || receiver_ == w)) return m;
  }
  return nullptr;
}
std::string KdeMoves::popup(const AppWindows *pc, Id id) const {
  const MenuPtr m = menu(pc, id);
  return m ? m->info["uuid"].s() : "";
}

// ---- the bridge ----

void KdeMoves::apply() {
  const Json s = on_.settings();
  if (suspended_ || closed_ || !js::truthy(s["pcApps"]["moveWindows"]) || !ready()) return shutdown();
  if (!js::truthy(s["pcScreen"]["input"]) && receiver_) cancel(receiver_);
  if (proc_) return;
  error_.clear();
  const int id = proc_ = ++procs_;
  startup_ = clock_.after(kLoad, [this] { startup_ = 0, fail("KWin did not load the window script"); });
  const std::weak_ptr<char> alive = alive_;
  const auto b = on_.bridge([this, id, alive](const std::string &line) { if (!alive.expired()) said(id, line); }, [this, id, alive](const std::string &why) { if (!alive.expired()) bridgeClosed(id, why); });
  if (b) bridges_[id] = b;
}
void KdeMoves::suspend(bool on) {
  suspended_ = on;
  if (on) shutdown();
  else apply();
}
void KdeMoves::said(int id, const std::string &line) {
  if (id != proc_) return;
  Json m;
  if (!Json::parse(line, m) || m.kind() != Json::Object) return fail("KWin bridge: not understood: " + js::cut(line, 80));
  event(m);
}
void KdeMoves::bridgeClosed(int id, const std::string &why) {
  std::shared_ptr<Bridge> keep; // it's speaking
  if (const auto b = bridges_.find(id); b != bridges_.end()) keep = std::move(b->second), bridges_.erase(b);
  if (id == proc_) fail(why.empty() ? "KWin bridge stopped" : why);
  if (id != stopping_) return;
  stopping_ = 0, clock_.cancel(std::exchange(stopTimer_, 0));
  if (suspended_ || closed_) finished(action_, "", nullptr);
  else run(action_);
}
void KdeMoves::fail(const std::string &why) {
  error_ = why;
  log(why);
  shutdown();
  changed();
}
void KdeMoves::shutdown() {
  clock_.cancel(std::exchange(startup_, 0));
  std::vector<AppWindows *> all;
  for (const W &w : windows_) if (std::find(all.begin(), all.end(), w->pc) == all.end()) all.push_back(w->pc);
  for (AppWindows *pc : all) back(pc);
  if (const auto b = bridges_.find(std::exchange(proc_, 0)); b != bridges_.end()) {
    const auto bridge = b->second;
    bridge->end();
  }
}
void KdeMoves::command(const std::string &id, const char *cmd, const Json &args) {
  const auto b = bridges_.find(proc_);
  if (!proc_ || b == bridges_.end()) return;
  Json m{{"cmd", cmd}, {"uuid", id}};
  for (const auto &[k, v] : args.map()) m.set(k, v);
  b->second->say(m.text());
}

// ---- KWin's part: is it there, and putting it in ----

Json KdeMoves::view() const {
  Json o = info_;
  if (busy_.kind() != Json::Null) o.set("busy", busy_);
  o.set("detail", detail_.empty() ? error_ : detail_), o.set("active", !windows_.empty());
  return o;
}
void KdeMoves::act(const std::string &action) {
  if (!component_ || closed_ || !busy_.s().empty() || !one(action, {"check", "deps", "install", "remove"}) || !windows_.empty() || suspended_) return;
  const Json &state = info_["state"];
  if (action == "remove" && !js::truthy(info_["managed"])) return;
  if (action == "install" && !state.is("missing") && !state.is("update") && !state.is("installed")) return;
  if (action == "deps" && !state.is("deps")) return;
  busy_ = action_ = action, detail_.clear();
  changed();
  if (!proc_ || action == "check") return run(action);
  stopping_ = proc_;
  stopTimer_ = clock_.after(kStop, [this] {
    stopTimer_ = 0;
    if (const auto b = bridges_.find(std::exchange(stopping_, 0)); b != bridges_.end()) {
      const auto bridge = b->second;
      bridge->kill();
    }
    finished(action_, "KWin bridge did not stop in time. Check again.", nullptr);
  });
  shutdown();
}
void KdeMoves::run(const std::string &action) {
  on_.component(action, [this, action, alive = std::weak_ptr<char>(alive_)](const std::string &why, const Json &info) {
    if (!alive.expired()) finished(action, why, &info);
  });
}
void KdeMoves::finished(const std::string &action, const std::string &why, const Json *info) {
  if (!why.empty()) {
    detail_ = js::trim(why);
    while (js::length(detail_) > 800) { // the end of it says what went wrong
      size_t k = 1;
      while (k < detail_.size() && (uint8_t(detail_[k]) & 0xc0) == 0x80) k++;
      detail_.erase(0, k);
    }
    if (action == "check") info_ = Json{{"state", "failed"}};
  } else if (info) info_ = *info, error_.clear();
  busy_ = "";
  if (!suspended_ && !closed_) apply();
  changed();
}

// ---- what KWin says ----

void KdeMoves::event(const Json &m) {
  const std::string &e = m["event"].s();
  if (e == "backend") return void(binary_ = m["binary"].s());
  if (e == "ready") return clock_.cancel(std::exchange(startup_, 0));
  if (e == "drag") {
    return on_.check(binary_, [this, m, id = proc_, alive = std::weak_ptr<char>(alive_)](const std::string &why, const std::string &out) {
      if (alive.expired() || id != proc_) return;
      if (!why.empty()) return fail(why);
      if (js::trim(out) == "held") drag(m); // Ctrl is down
    });
  }
  if (e == "child") return child(m);
  const W w = find(m["uuid"].s());
  if (!w) return;
  AppWindows *pc = w->pc;
  if (e == "gone" || !pc->movable()) return back(pc, w->wid);
  if (e == "unsupported") return lost(w, "KWin could not attach input to this window");
  if (e == "blocked") return cancel(w);
  const Json old = std::exchange(w->info, m);
  if (m["cmd"].is("claim")) {
    w->claimed = true;
    return sync(pc);
  }
  const bool menus = !old["menus"].list().empty() || !m["menus"].list().empty(), minimized = js::truthy(m["minimized"]);
  if (menus) {
    std::vector<MenuPtr> next;
    for (const Json &x : m["menus"].list()) {
      if (!w->live || next.size() == kMenus) break;
      if (js::truthy(x["excluded"]) || !(n(x, "width") > 0 && n(x, "height") > 0)) continue;
      const bool local = js::truthy(x["local"]);
      if (local ? minimized : !minimized || w != receiver_) continue;
      MenuPtr slot;
      for (const MenuPtr &had : w->menus) if (had->info["uuid"].s() == x["uuid"].s() && had->local() == local) slot = had;
      if (!slot) slot = std::make_shared<Menu>(), slot->wid = ++counter_, slot->owner = w->uuid;
      slot->info = x;
      const auto twice = std::find_if(next.begin(), next.end(), [&](const MenuPtr &o) { return o->info["uuid"].s() == x["uuid"].s(); });
      if (twice == next.end()) next.push_back(slot);
      else *twice = slot;
    }
    w->menus = std::move(next);
  }
  if (w->claimed && (menus || !same(old["title"], m["title"]))) sync(pc);
  const auto differs = [&](const char *k) { return !same(old[k], m[k]); };
  if (w->live && (m["cmd"].is("resize") || differs("width") || differs("height"))) settle(w);
  else if (w->live && (menus || !same(old["capture"]["width"], m["capture"]["width"]) || !same(old["capture"]["height"], m["capture"]["height"]) || differs("scale"))) geometry(w);
  // Brought back from the taskbar: used here first, the copy over there stays.
  if (!minimized && js::truthy(old["minimized"])) cancel(w);
}

// The helper can't cross while a button is held, so KWin's finished move goes on along its usual way.
void KdeMoves::drag(const Json &m) {
  if (!js::truthy(on_.settings()["pcApps"]["moveWindows"]) || (component_ && !busy_.s().empty()) || find(m["uuid"].s())) return;
  on_.cross(m["side"].s(), m["offset"].num(-1), [this, m, id = proc_, alive = std::weak_ptr<char>(alive_)](const std::optional<Crossing> &c) {
    if (!alive.expired() && id == proc_ && c && !find(m["uuid"].s())) crossed(m, c);
  });
}
void KdeMoves::crossed(const Json &m, const std::optional<Crossing> &c) {
  AppWindows *pc = on_.apps(c->to);
  if (!pc || !on_.helper()) return;
  if (on_.ours(n(m, "pid"))) { // only the copy in front goes back
    if (!on_.returnFocused || !on_.returnFocused(pc->device())) return;
  } else {
    if (!pc->movable() || windows_.size() >= kWindows) return;
    const W w = track(pc, m, target(*c, m["side"].s(), m), nullptr);
    command(w->uuid, "claim", sizeOf(w->size));
  }
  on_.go(m["side"].s(), m["offset"].num(), [this, id = m["uuid"].s(), alive = std::weak_ptr<char>(alive_)](bool ok) {
    if (ok || alive.expired()) return;
    if (const W w = find(id)) lost(w, "Could not switch the pointer");
  });
}
KdeMoves::W KdeMoves::track(AppWindows *pc, const Json &m, const Target &t, W parent) {
  const Json &home = js::truthy(m["home"]) ? m["home"] : m;
  const W w = std::make_shared<Window>();
  w->pc = pc, w->wid = ++counter_, w->uuid = m["uuid"].s(), w->info = m, w->target = t, w->size = fit(n(home, "width"), n(home, "height"), t), w->parent = std::move(parent);
  windows_.push_back(w);
  w->timer = clock_.after(kStart, [this, v = w.get()] {
    if (const W o = find(v->uuid); o.get() == v) o->timer = 0, lost(o, "No connection to the window viewer");
  });
  return w;
}
// A dialog of the window that's used from over there goes there too.
void KdeMoves::child(const Json &m) {
  if (find(m["uuid"].s())) return;
  const W parent = find(m["owner"].s());
  if (!parent || parent != receiver_ || !canControl(parent) || !js::truthy(parent->info["minimized"]) || !js::truthy(m["minimized"]) || !same(m["pid"], parent->info["pid"]) || !(n(m, "pid") > 0) || windows_.size() >= kWindows)
    return command(m["uuid"].s(), "return"); // its parent may have come back meanwhile
  track(parent->pc, m, parent->target, parent)->claimed = true;
  sync(parent->pc);
}

void KdeMoves::sync(AppWindows *pc) {
  Json l = Json::List{};
  for (const W &w : windows_) {
    if (w->pc != pc || !w->claimed) continue;
    const double scale = w->target.scale;
    const auto px = [&](double v) { return round(v * scale); };
    Json e{{"wid", w->wid}, {"id", "moved"}, {"moved", true}};
    if (w->info.has("title")) e.set("title", w->info["title"]);
    e.set("w", px(w->size.width)), e.set("h", px(w->size.height)), e.set("scale", scale);
    l.push(std::move(e));
    // Relative to the window, however deep the menu is: less than 0 and past its end are meant.
    for (const MenuPtr &m : w->menus) if (!m->failed)
      l.push(Json{{"wid", m->wid}, {"id", "moved"}, {"popup", true}, {"owner", w->wid}, {"x", px(n(m->info, "x"))}, {"y", px(n(m->info, "y"))}, {"w", px(n(m->info, "width"))}, {"h", px(n(m->info, "height"))}, {"scale", scale}});
  }
  pc->sync(std::move(l));
}
void KdeMoves::menuFailed(const MenuPtr &m, const std::string &why) {
  // A new number makes the viewer let go of its old window and what still comes for it. A hint that goes must not close
  // the menu under it.
  const W w = find(m->owner);
  m->pressed.reset();
  if (!m->retried) {
    log("retrying popup " + js::str(Json(m->wid)) + " " + why);
    m->retried = true, m->wid = ++counter_;
  } else {
    log("popup unavailable " + js::str(Json(m->wid)) + " " + why);
    m->failed = true;
    if (!m->local() && std::none_of(w->menus.begin(), w->menus.end(), [](const MenuPtr &o) { return !o->failed && !o->local(); })) return cancel(w);
  }
  sync(w->pc);
}

void KdeMoves::back(AppWindows *pc, std::optional<Id> id) {
  std::vector<W> returning; // parents come before what's theirs: the whole branch, also a dialog that has no picture yet
  for (const W &w : windows_) if (w->pc == pc && (!id || w->wid == *id || (w->parent && std::find(returning.begin(), returning.end(), w->parent) != returning.end()))) returning.push_back(w);
  for (const W &w : returning) {
    windows_.erase(std::remove(windows_.begin(), windows_.end(), w), windows_.end());
    clock_.cancel(std::exchange(w->timer, 0));
    cancel(w);
    clearPress(w);
    clock_.cancel(std::exchange(w->settled, 0));
    command(w->uuid, "return");
  }
  pc->letGo();
  sync(pc);
}
void KdeMoves::gone(AppWindows *pc) {
  if (moved(pc)) back(pc);
}
void KdeMoves::lost(const W &w, const std::string &why) {
  if (!find(w->uuid)) return;
  if (!why.empty()) error_ = why, log(why);
  back(w->pc, w->wid);
}

void KdeMoves::state(AppWindows *pc, Id id, const std::string &status, const std::string &error) {
  const W w = find(pc, id);
  if (!w) {
    if (const MenuPtr m = menu(pc, id); m && one(status, {"failed", "ended", "closed", "disconnected"})) menuFailed(m, error.empty() ? status : error);
    return;
  }
  if (status == "live") {
    clock_.cancel(std::exchange(w->timer, 0));
    if (w->live) return;
    w->live = true;
    command(w->uuid, "park", sizeOf(w->size)); // seen over there: out of the way here
    settle(w);
    error_.clear();
    changed();
  } else if (status == "disconnected") {
    w->live = false;
    cancel(w);
    clock_.cancel(w->timer);
    w->timer = clock_.after(4000, [this, v = w.get()] {
      if (const W o = find(v->uuid); o.get() == v) o->timer = 0, lost(o, "Window connection lost");
    });
  } else if (one(status, {"failed", "ended", "closed"})) lost(w, error.empty() ? "Window stream ended" : error);
}

// ---- used from over there ----

bool KdeMoves::canControl(const W &w) const {
  const Kvm k = on_.kvm();
  if (!w->live || k.locked || find(w->uuid) != w || !w->pc->movable() || !js::truthy(on_.settings()["pcScreen"]["input"])) return false;
  if (k.mode == "home") return true; // the other one may have a mouse of its own (RDP too)
  return k.mode == "driving" && !k.keyboardOnly && (k.partner.empty() || k.partner == w->pc->device());
}
// Only a new press begins the next gesture.
void KdeMoves::modeChanged() {
  for (const W &w : windows_) for (const MenuPtr &m : w->menus) m->pressed.reset();
  if (receiver_) cancel(receiver_);
}
void KdeMoves::cancel(const W &given) {
  const W w = given;
  if (receiver_ != w) return;
  receiver_ = nullptr;
  put(w, Json{{"t", "release"}});
  clearPress(w);
  const size_t had = w->menus.size();
  w->menus.erase(std::remove_if(w->menus.begin(), w->menus.end(), [](const MenuPtr &m) { return !m->local(); }), w->menus.end());
  if (w->menus.size() != had) sync(w->pc);
}
void KdeMoves::geometry(const W &w) { w->pc->geometry(w->wid, w->info); }
void KdeMoves::settle(const W &w) {
  geometry(w);
  clock_.cancel(w->settled);
  const int64_t wait = std::max<int64_t>(200, w->resizeUntil - clock_.now());
  w->settled = clock_.after(int(wait), [this, v = w.get()] {
    const W o = find(v->uuid);
    if (o.get() != v) return;
    o->settled = 0;
    if (!o->live) return;
    // A terminal, or a window of one size, takes another than it was given.
    const Size s{round(n(o->info, "width")), round(n(o->info, "height"))};
    if (s.width == o->size.width && s.height == o->size.height) return;
    o->size = s;
    sync(o->pc);
  });
}
void KdeMoves::resize(AppWindows *pc, Id id, double width, double height) {
  const W w = find(pc, id);
  if (!w) return;
  // The viewer can be larger than this screen: the same shape, so that the picture fills it.
  const double scale = w->target.scale, ratio = std::min({1.0, w->target.width / width, w->target.height / height});
  w->size = {std::max(1.0, round(width * ratio / scale)), std::max(1.0, round(height * ratio / scale))};
  w->resizeUntil = clock_.now() + kResizeGuard;
  sync(pc);
  if (!w->live) return;
  command(w->uuid, "resize", sizeOf(w->size));
  settle(w);
}

void KdeMoves::input(AppWindows *pc, const Json &m) {
  const MenuPtr menu = this->menu(pc, m["wid"].num(-1));
  const W w = menu ? find(menu->owner) : find(pc, m["wid"].num(-1));
  if (!w || !canControl(w)) return;
  const std::string &t = m["t"].s();
  const Json &x = m["x"], &y = m["y"], &b = m["b"], &code = m["code"];
  const bool move = t == "in.mm", down = t == "in.md", up = t == "in.mu", wheel = t == "in.wh", key = t == "in.kd" || t == "in.ku";
  if (!move && !down && !up && !wheel && !key) return;
  if ((move || down || up) && (!unit(x) || !unit(y))) return;
  if ((down || up) && (!number(b) || std::trunc(b.num()) != b.num() || b.num() < 0 || b.num() > 4)) return;
  if (key && (!on_.kvm().keyboard || code.kind() != Json::String || code.s().empty() || code.s().size() > 40 || !std::all_of(code.s().begin(), code.s().end(), [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }))) return;
  if (wheel && (!number(m["dx"]) || !number(m["dy"]))) return;
  if (menu && (menu->local() || b.is(0))) { // a menu's click goes as one
    if (down) menu->pressed = b.num();
    if (up && menu->pressed == b.num()) {
      menu->pressed.reset();
      put(w, Json{{"t", "in.md"}, {"x", x}, {"y", y}, {"b", b}, {"popup", menu->info["uuid"]}, {"click", true}, {"local", menu->local()}});
    }
    if (menu->local() || down || up) return;
  }
  if (down && receiver_ != w) {
    if (receiver_) cancel(receiver_);
    receiver_ = w;
  }
  if (receiver_ != w) return;
  Json i{{"t", t}};
  if (wheel) i.set("dx", m["dx"]), i.set("dy", m["dy"]);
  else if (key) i.set("code", code);
  else {
    i.set("x", x), i.set("y", y);
    if (!move) i.set("b", b);
  }
  if (menu) {
    if (key) return;
    i.set("popup", menu->info["uuid"]);
  }
  if (w->parent && !menu && dialogClick(w, i)) return;
  put(w, std::move(i));
}
void KdeMoves::clearPress(const W &w) {
  clock_.cancel(std::exchange(w->pressTimer, 0));
  w->press = Json();
}
// Qt can ask to be put in front between the press and the letting go: a dialog's ordinary click goes as one. A drag and
// a long press go as they come.
bool KdeMoves::dialogClick(const W &w, const Json &i) {
  if (const Json down = w->press; down.kind() == Json::Object) {
    if (i["t"].is("in.mm") && same(down["x"], i["x"]) && same(down["y"], i["y"])) return true;
    clearPress(w);
    if (i["t"].is("in.mu") && same(i["b"], down["b"])) {
      Json click = down;
      click.set("click", true);
      put(w, std::move(click));
      return true;
    }
    put(w, down);
  }
  if (!i["t"].is("in.md") || !i["b"].is(0)) return false;
  w->press = i;
  w->pressTimer = clock_.after(180, [this, v = w.get()] {
    const W o = find(v->uuid);
    if (o.get() != v) return;
    const Json held = o->press;
    clearPress(o);
    if (receiver_ == o && canControl(o)) put(o, held);
  });
  return true;
}

} // namespace td::apps
