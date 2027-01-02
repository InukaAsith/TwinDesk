// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugwins.h"
#include "js.h"
#include "places.h"
#include "plugmodel.h"
#include <algorithm>
#include <cmath>

namespace fs = std::filesystem;

namespace td {

namespace {

#ifdef __APPLE__
constexpr bool kMac = true;
#else
constexpr bool kMac = false;
#endif

int num(const Json &v, double least, double most, double other) {
  return int(v.kind() == Json::Number && std::isfinite(v.num()) ? std::round(std::min(most, std::max(least, v.num()))) : other);
}
bool edge(const Json &v) {
  for (const char *e : {"top", "bottom", "left", "right", "top-left", "top-right", "bottom-left", "bottom-right"}) if (v.is(e)) return true;
  return false;
}
bool starts(const std::string &s, const char *a) { return s.rfind(a, 0) == 0; }
bool ends(const std::string &s, const std::string &a) { return s.size() >= a.size() && !s.compare(s.size() - a.size(), a.size(), a); }
Json rect(int x, int y, int w, int h) { return Json{{"x", x}, {"y", y}, {"width", w}, {"height", h}}; }

} // namespace

PluginWindows::PluginWindows(Loop &loop, WindowPipe &window, Pages &pages, Hooks h) : loop_(loop), window_(window), pages_(pages), h_(std::move(h)) {}
PluginWindows::~PluginWindows() { alive_.reset(); }

// The sandbox: what its page is opened with.
Pages::Want PluginWindows::sandbox(const std::string &id, const std::string &html) {
  if (!streams_) streams_ = std::make_unique<PluginStreams>(loop_, [this](const std::string &id, const Json &what, std::function<void(bool, const Json &)> r) {
    auto *host = h_.host();
    host ? host->stream(id, what, r) : r(true, Json());
  }, h_.log);
  Pages::Want o;
  const fs::path dir = fs::u8path(h_.dir(id));
  o.page = dir / fs::u8path(html), o.preload = h_.app / ".." / "shared" / "plugin-page-preload.js", o.query = h_.query();
  o.partition = "plugin-" + id, o.root = pageUrl(dir, {}) + "/", o.stream = streams_->at(id);
  o.background = h_.background(), o.frame = true;
  return o;
}

PluginWindows::OneP PluginWindows::make(const std::string &id, Pages::Want w, OneP x) {
  x->id = id, x->w = w.at.w, x->h = w.at.h;
  const std::weak_ptr<One> me = x;
  Pages::Heard h;
  h.said = [this, me](const std::string &channel, const Json &args) { // TwinDesk.send(), .close(), .drop()
    const auto x = me.lock();
    const Json &m = args.at(0);
    if (!x || channel != "plugin-page" || m.kind() != Json::Object) return;
    if (m["close"].is(true) && x->closable) return loop_.post([this, me] { if (const auto x = me.lock()) gone(x); });
    if (!x->n) return;
    if (m.has("msg")) emit(x, "message", m["msg"]);
    Json files = Json::List{};
    if (x->files) for (const Json &p : m["drop"].list()) if (!p.s().empty() && fs::u8path(p.s()).is_absolute() && files.list().size() < 200) files.push(p); // the preload's: only what the person dropped
    if (!files.list().empty()) emit(x, "drop", files);
  };
  h.asked = [this, me](const std::string &channel, const Json &args, std::function<void(const Json &)> r) {
    const auto x = me.lock();
    auto *host = h_.host();
    if (!x || !host || channel != "plugin-page") return r(Json());
    const Json &m = args.at(0);
    if (!js::truthy(m["op"])) return host->state(x->id, [r](Json v) { r(Json{{"ok", true}, {"value", std::move(v)}}); });
    host->call(x->id, js::str(m["op"]), m["args"], [r](bool ok, const Json &v) { r(ok ? Json{{"ok", true}, {"value", v}} : Json{{"ok", false}, {"error", v}}); });
  };
  h.happened = [this, me](const std::string &what, const Json &m) {
    const auto x = me.lock();
    if (!x) return;
    if (what == "closed") return gone(x);
    if (what == "popup" && starts(places::lower(m["url"].s()), "https://")) window_.send("open", Json{{"url", m["url"]}});
    if (what == "load" && m["at"].is("done") && !std::exchange(x->loaded, true)) {
      for (const Json &f : std::exchange(x->first, {})) x->win->tell(f.at(0).s().c_str(), f.at(1));
      if (!x->page.empty()) return;
      if (!x->n) return x->win->show(true), x->win->focus();
      if (x->want) appear(x);
    } else if (what == "state" && m["focused"]) {
      const bool had = std::exchange(x->focused, m["focused"].yes());
      if (!had || x->focused || !x->n) return;
      emit(x, "blur");
      if (x->o["hideOnBlur"].is(true) && x->shown) shows(x, false);
    } else if (what == "draw" && x->draws && x->n) { // the pointer on what it drew
      if (m["k"].is("measured")) return emit(x, "measured", Json{{"n", m["n"]}, {"wide", m["wide"]}});
      if (!m["k"].is("drop")) {
        Json e{{"type", m["k"]}};
        for (const auto &[k, v] : m.map()) if (k != "e" && k != "id" && k != "k") e.set(k, v);
        return emit(x, "pointer", e);
      }
      Json files = Json::List{};
      if (x->files) for (const Json &p : m["files"].list()) if (!p.s().empty() && fs::u8path(p.s()).is_absolute() && files.list().size() < 200) files.push(p);
      emit(x, "pointer", Json{{"type", "nofiles"}});
      if (!files.list().empty()) emit(x, "drop", files);
    }
  };
  x->win = pages_.open(w, std::move(h));
  all_.push_back(x);
  return x;
}

PluginWindows::OneP PluginWindows::find(const std::string &id, int n) const {
  for (const auto &x : all_) if (x->id == id && x->n == n) return x;
  return nullptr;
}
void PluginWindows::emit(const OneP &x, const char *name, const Json &v) {
  Json l = Json::List{x->n, name};
  if (!strcmp(name, "message") || !strcmp(name, "drop") || !strcmp(name, "pointer") || !strcmp(name, "measured")) l.push(v);
  h_.said(x->id, l);
}
void PluginWindows::tell(const OneP &x, const char *channel, const Json &v) {
  if (x->draws) return; // no page to hear it
  if (x->loaded) return x->win->tell(channel, v);
  if (x->first.size() < 1000) x->first.push_back(Json::List{channel, v});
}
void PluginWindows::shows(const OneP &x, bool on, bool focus) {
  on ? x->win->show(focus) : x->win->hide();
  if (on && focus) x->win->focus();
  if (std::exchange(x->shown, on) != on && x->n) emit(x, on ? "shown" : "hidden");
}
void PluginWindows::appear(const OneP &x) {
  if (x->floats && asking_) return void(x->covered = true);
  shows(x, true, !x->o["focus"].is(false)); // focus: false: whoever is typing keeps typing
}
void PluginWindows::gone(const OneP &x) {
  const auto i = std::find(all_.begin(), all_.end(), x);
  if (i == all_.end()) return;
  const OneP keep = x;
  all_.erase(i);
  x->win.reset();
  if (x->n) emit(x, "closed");
}

bool PluginWindows::openPage(const std::string &id) {
  for (const auto &x : all_) if (x->id == id && !x->n && x->page.empty()) return x->win->show(true), x->win->focus(), true;
  auto *host = h_.host();
  const Json p = host ? host->manifestOf(id)["page"] : Json();
  if (p["html"].s().empty()) return false;
  Pages::Want o = sandbox(id, p["html"].s());
  Json a{{"x", 0}, {"y", 0}, {"width", 1280}, {"height", 720}};
  for (const Json &d : h_.system()["displays"].list()) if (d["primary"].yes()) a = d["workArea"];
  o.at = {a["x"].i() + (a["width"].i() - 940) / 2, a["y"].i() + (a["height"].i() - 680) / 2, 940, 680};
  o.min = Json::List{420, 360}, o.title = p["title"].s();
  const auto x = std::make_shared<One>();
  x->closable = true;
  return make(id, std::move(o), x), true;
}

// ---- a contributed page's html, over the main window's page ----

bool PluginWindows::view(const std::string &id, const std::string &page, const Json &r) {
  OneP x;
  for (const auto &o : all_) if (o->id == id && o->page == page && !page.empty()) x = o;
  const int win = h_.main();
  if (r.kind() != Json::Object) {
    if (x && std::exchange(x->shown, false)) x->win->hide();
    return bool(x);
  }
  std::string html;
  auto *host = h_.host();
  if (host) for (const Json &p : host->manifestOf(id)["contributes"]["pages"].list()) if (p["id"].is(page.c_str())) html = p["html"].s();
  if (html.empty() || !win) return false;
  const auto n = [](const Json &v) { return num(Json(plug::number(v)), 0, 20000, 0); };
  const Pages::Box b{n(r["x"]), n(r["y"]), n(r["w"]), n(r["h"])};
  if (!x) {
    Pages::Want o = sandbox(id, html);
    o.within = win, o.at = b;
    x = std::make_shared<One>();
    x->page = page;
    make(id, std::move(o), x);
  } else x->win->place(b);
  if (!std::exchange(x->shown, true)) x->win->show(false);
  return true;
}
void PluginWindows::mainGone() {
  for (const auto &x : std::vector<OneP>(all_)) if (!x->page.empty()) gone(x);
}

// ---- ctx.flick ----

bool PluginWindows::scene(const std::string &id, const std::string &html, Pages::Want &o) {
  auto *host = h_.host();
  if (!host || !host->running(id) || !plug::inside(html, ".html")) return false;
  const Pages::Want mine = sandbox(id, html);
  o.page = mine.page, o.preload = mine.preload, o.partition = mine.partition, o.root = mine.root, o.stream = mine.stream;
  o.query.insert(o.query.end(), mine.query.begin(), mine.query.end());
  return true;
}

// ---- ctx.window ----

Json PluginWindows::displays() const { // a Mac's notch is asked of its helper (appplug.cpp)
  Json l = Json::List{};
  for (const Json &d : h_.system()["displays"].list()) {
    Json x{{"id", js::str(d["id"])}, {"name", d["label"]}};
    for (const auto &[k, v] : d["bounds"].map()) x.set(k, v);
    x.set("work", d["workArea"]), x.set("scale", d["scaleFactor"]), x.set("primary", d["primary"].yes()), x.set("notch", Json());
    l.push(std::move(x));
  }
  return l;
}

Json PluginWindows::nearest(const Json &p) const {
  Json best;
  double least = 1e18;
  for (const Json &d : h_.system()["displays"].list()) {
    const Json &b = d["bounds"];
    const double x = p["x"].num(), y = p["y"].num(), l = b["x"].num(), t = b["y"].num(), r = l + b["width"].num(), e = t + b["height"].num();
    const double away = std::hypot(std::max({l - x, 0., x - r + 1}), std::max({t - y, 0., y - e + 1}));
    if (away < least) least = away, best = d;
  }
  return best ? best : Json{{"bounds", rect(0, 0, 1280, 720)}, {"workArea", rect(0, 0, 1280, 720)}};
}

// Where a window with `at` goes: the middle of an edge of a display, a corner of it, or {x, y}.
Pages::Box PluginWindows::at(const One &x, const Json &pointer) const {
  const Json &a = x.where;
  const int w = x.w, h = x.h;
  if (!edge(a)) return {num(a["x"], -100000, 100000, 0), num(a["y"], -100000, 100000, 0), w, h};
  Json b;
  if (!x.on.empty()) for (const Json &d : h_.system()["displays"].list()) if (js::str(d["id"]) == x.on) b = d["bounds"];
  if (!b) b = nearest(pointer)["bounds"];
  const std::string &e = a.s();
  const int bx = b["x"].i(), by = b["y"].i(), bw = b["width"].i(), bh = b["height"].i();
  return {ends(e, "left") ? bx : ends(e, "right") ? bx + bw - w : bx + int(std::floor((bw - w) / 2. + .5)),
          starts(e, "top") ? by : starts(e, "bottom") ? by + bh - h : by + int(std::floor((bh - h) / 2. + .5)), w, h};
}

void PluginWindows::cursor(std::function<void(const Json &)> fn) {
  window_.call("cursor", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [fn = std::move(fn), alive = std::weak_ptr<bool>(alive_)](const Json &p) { if (!alive.expired()) fn(p); });
}

void PluginWindows::open(const std::string &id, int n, const Json &o, std::function<void(const std::string &)> then) {
  if (!n || find(id, n) || !coming_.insert({id, n}).second) return then("no");
  size_t has = 0;
  for (const auto &c : coming_) has += c.first == id;
  for (const auto &x : all_) has += x->id == id && x->n;
  if (has > 6) return coming_.erase({id, n}), then("Too many windows open");
  cursor([this, id, n, o, then = std::move(then)](const Json &pointer) {
    auto *host = h_.host();
    if (!coming_.erase({id, n}) || !host || !host->running(id)) return then("off"); // it ended meanwhile
    const bool draws = o["draw"].is(true);
    if (!draws && !plug::inside(o["html"].s(), ".html")) return then("html: an .html file inside the plugin");
    const auto x = std::make_shared<One>();
    x->n = n, x->o = o, x->closable = true;
    // One that floats over other apps: placed, see-through, over the menu bar or not catching clicks. Never over TwinDesk's own
    // question (cover): nothing can be drawn on it to win a yes.
    const Json &a = o["at"];
    x->placed = edge(a) || a.kind() == Json::Object || a.kind() == Json::Array;
    const bool low = o["desktop"].is(true); // on the desktop, under every window
    x->floats = x->placed || low || o["over"].is(true) || o["transparent"].is(true) || o["clickThrough"].is(true) || draws;
    const Json &m = host->manifestOf(id);
    for (const char *k : {"needs", "wants"}) for (const Json &c : m[k].list()) if (c.is("files")) x->files = true;
    const bool frame = !x->floats && !o["frame"].is(false);
    x->w = num(o["width"], x->floats ? 1 : 120, 4000, 600), x->h = num(o["height"], x->floats ? 1 : 60, 3000, 420);
    x->where = x->placed ? a : Json(), x->on = o["display"] ? js::str(o["display"]) : "";
    Pages::Want w;
    if (draws) w.draw = w.transparent = x->draws = x->loaded = true, w.partition = "plugin-" + id;
    else w = sandbox(id, o["html"].s());
    const Json area = nearest(pointer)["workArea"];
    const int aw = area["width"].i(), ah = area["height"].i();
    if (x->placed) w.at = at(*x, pointer);
    else if (o["corner"].is(true)) w.at = {area["x"].i() + std::max(0, aw - x->w - 16), area["y"].i() + std::max(0, ah - x->h - 16), x->w, x->h};
    else w.at = {area["x"].i() + std::max(0, aw - x->w) / 2, area["y"].i() + std::max(0, ah - x->h) / 2, x->w, x->h};
    w.title = m["name"].s(), w.frame = frame, w.full = frame;
    if (!frame) w.resizable = w.taskbar = w.minimizable = w.maximizable = false;
    if (!frame && kMac && (o["onTop"].is(true) || x->floats)) w.type = "panel"; // it takes the keys while the app in front stays in front
    if (x->floats) w.shadow = o["shadow"].is(true), w.focusable = x->focusable = !o["focusable"].is(false);
    if (o["transparent"].is(true)) w.transparent = true;
    w.top = !low && (x->floats || o["over"].is(true) || o["onTop"].is(true)), w.level = o["over"].is(true) ? "screen-saver" : "floating"; // screen-saver: over the menu bar, the taskbar and full-screen apps
    make(id, std::move(w), x);
    if (low) x->win->set("desktop", true);
    if (low || (kMac && o["over"].is(true))) x->win->set("everywhere", Json{{"on", true}, {"full", true}});
    if (o["clickThrough"].is(true)) x->win->set("through", Json{{"on", true}, {"forward", true}});
    then("");
    if (draws && x->want) loop_.post([this, me = std::weak_ptr<One>(x)] { if (const auto x = me.lock(); x && x->win && x->want) appear(x); }); // nothing to load
  });
}

void PluginWindows::put(const OneP &x) {
  const auto go = [this](const OneP &x, const Json &pointer) {
    x->win->place(at(*x, pointer));
    if (x->cut) x->win->set("shape", Json::List{x->cut});
  };
  if (!edge(x->where) || !x->on.empty()) return go(x, Json());
  cursor([go, me = std::weak_ptr<One>(x)](const Json &p) { if (const auto x = me.lock(); x && x->win) go(x, p); });
}
void PluginWindows::displaysChanged() { // each keeps its place as they come, go and change
  for (const auto &x : all_) if (x->placed) put(x);
}

void PluginWindows::act(const std::string &id, const Json &m) {
  const OneP x = m["n"].i() ? find(id, m["n"].i()) : nullptr;
  if (!x) {
    if (m["a"].is("close")) coming_.erase({id, m["n"].i()});
    return;
  }
  const std::string &a = m["a"].s();
  if (x->draws && a == "draw") x->win->draw(m["list"]);
  else if (x->draws && a == "measure") x->win->measure(m["q"], m["list"]);
  else if (x->draws && a == "image") x->win->image(m["name"].s(), m["data"]);
  else if (a == "send") tell(x, "plugin-msg", m["msg"]);
  else if (a == "close") gone(x);
  else if (a == "show") {
    x->want = true;
    if (!x->loaded) return; // it shows once it's there
    if (x->o["center"].is(true) && !x->shown) return cursor([this, me = std::weak_ptr<One>(x)](const Json &p) {
      const auto x = me.lock();
      if (!x || !x->win || !x->want) return;
      const Json w = nearest(p)["workArea"];
      x->win->place({w["x"].i() + std::max(0, w["width"].i() - x->w) / 2, w["y"].i() + std::max(0, w["height"].i() - x->h) / 2, x->w, x->h});
      appear(x);
    });
    appear(x);
  } else if (a == "hide") {
    x->want = false, x->covered = false;
    if (x->shown) { // the keyboard goes to the app before it first
      if (x->focused) x->win->blur();
      shows(x, false);
    }
  } else if (a == "place") {
    const Json &p = m["p"], &to = p["at"];
    if (!x->placed || p.kind() != Json::Object) return;
    if (edge(to) || to.kind() == Json::Object || to.kind() == Json::Array) x->where = to;
    if (p.has("display")) x->on = p["display"] ? js::str(p["display"]) : "";
    x->w = num(p["width"], 1, 4000, x->w), x->h = num(p["height"], 1, 3000, x->h);
    put(x);
  } else if (!x->floats) return;
  else if (a == "shape") { // only this part of it is there; null: all of it
    const Json &r = m["r"];
    x->cut = r.kind() == Json::Object ? rect(num(r["x"], 0, 4000, 0), num(r["y"], 0, 3000, 0), num(r["width"], 1, 4000, x->w), num(r["height"], 1, 3000, x->h)) : Json();
    x->win->set("shape", x->cut ? Json::List{x->cut} : Json::List{});
  } else if (a == "keyboard") {
    const bool on = m["on"].yes();
    if (x->focusable == on) return;
    x->focusable = on;
    x->win->set("focusable", on), x->win->set("skipTaskbar", true);
    if (on) x->win->focus();
  } else if (a == "clickThrough") x->win->set("through", Json{{"on", m["on"].yes()}, {"forward", true}});
  else if (a == "material") { // Windows 11's own, behind this part of it; null: nowhere now
    const Json &r = m["r"];
    x->win->set("material", Json{{"kind", m["kind"].is("mica") || m["kind"].is("acrylic") ? m["kind"] : Json("")}, {"at", r.kind() == Json::Object ? rect(num(r["x"], 0, 4000, 0), num(r["y"], 0, 3000, 0), num(r["width"], 1, 4000, x->w), num(r["height"], 1, 3000, x->h)) : Json()}});
  } else if (a == "taskbar") x->win->set("taskbar", m["on"].yes());
}

// Files out of the window, from its page's dragstart: the person drops them in any app.
void PluginWindows::drag(const std::string &id, int n, const Json &files, std::function<void(bool)> then) {
  const OneP x = find(id, n);
  Json l = Json::List{};
  std::error_code e;
  for (const Json &p : files.list()) if (!p.s().empty() && fs::u8path(p.s()).is_absolute() && fs::exists(fs::u8path(p.s()), e) && l.list().size() < 200) l.push(p);
  if (!n || !x || !x->files || l.list().empty()) return then(false);
  window_.call("icon", Json{{"path", l.at(0)}}, [this, l, then = std::move(then), me = std::weak_ptr<One>(x), alive = std::weak_ptr<bool>(alive_)](const Json &png) {
    const auto x = me.lock();
    if (alive.expired() || !x || !x->win) return then(false);
    window_.send("win.drag", Json{{"id", x->win->id}, {"files", l}, {"icon", png.s()}});
    then(true);
  });
}

void PluginWindows::refreshed(const std::string &id) {
  auto *host = h_.host();
  const auto mine = [this, id] { return std::any_of(all_.begin(), all_.end(), [&](const auto &x) { return x->id == id; }); };
  if (!host || !mine()) return;
  host->state(id, [this, id, alive = std::weak_ptr<bool>(alive_)](const Json &v) {
    if (!alive.expired()) for (const auto &x : all_) if (x->id == id && x->loaded && !x->draws) x->win->tell("plugin-state", v); // a page that loads asks for it
  });
}

void PluginWindows::cover(bool on) {
  if (std::exchange(asking_, on) == on) return;
  for (const auto &x : std::vector<OneP>(all_)) {
    if (!x->floats) continue;
    if (on) x->covered = x->covered || x->shown, shows(x, false);
    else if (std::exchange(x->covered, false) && x->want) shows(x, true);
  }
}

void PluginWindows::stop(const std::string &id) {
  for (auto i = coming_.begin(); i != coming_.end();) i = i->first == id ? coming_.erase(i) : std::next(i);
  for (const auto &x : std::vector<OneP>(all_)) if (x->id == id) gone(x);
  if (streams_) streams_->stop(id);
}

} // namespace td
