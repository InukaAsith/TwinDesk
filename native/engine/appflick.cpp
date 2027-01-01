// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appflick.h"
#include <algorithm>
#include <cmath>
#include <filesystem>

namespace td {
namespace {

constexpr int kLingerMs = 2500; // the next flick in a row starts at once
// Nothing here stays: whatever is or isn't heard, each of these ends it.
constexpr int kMaxMs = 6000;    // let go: a scene that never says it's done is taken away
constexpr int kHoldMs = 10000;  // held at the edge: the picture goes, the files are still held
constexpr int kCarryMs = 20000; // a drag held here, the picture with it
constexpr int kLastMs = 27000;  // from its first moment, and nothing makes it longer: the window itself goes
constexpr int kReadyMs = 4000;  // a page that isn't there by then: too late to be worth showing
constexpr int kFollowMs = 16, kShotMs = 160;
constexpr int kStartMs = 1800;  // for a drag to begin here

#ifdef _WIN32
constexpr bool kPixels = true;
#elif defined __APPLE__
constexpr bool kPixels = false;
#endif
flick::Box box(const Json &b) { return {b["x"].i(), b["y"].i(), b["width"].i(), b["height"].i()}; }
bool starts(const Json &m) { return m["do"].is("hold") || (m["do"].is("go") && !m["side"].s().empty()); }

} // namespace

// ---- the window ----

void FlickWindow::timer(Timer t, int ms, std::function<void()> fn) {
  p_.loop.cancel(std::exchange(timers_[t], 0));
  if (ms) timers_[t] = p_.loop.after(ms, [this, t, fn = std::move(fn)] { timers_[t] = 0, fn(); });
}

void FlickWindow::close() {
  under_.reset();
  for (int t = 0; t < Timers; t++) timer(Timer(t), 0);
  following_ = there_ = seen_ = false;
  e_ = nullptr, waiting_.reset(), ready_.clear(), key_.clear();
  page_.reset();
}

void FlickWindow::make(const Json &scene, const flick::Box &b, bool edge) {
  Pages::Want n;
  n.page = p_.app / ".." / "shared" / (edge ? "flick-edge.html" : "flick.html");
  n.preload = p_.app / ".." / "shared" / "plugin-page-preload.js";
  if (scene && h_.page) h_.page(scene, n); // off by now: ours
  n.query = {{"language", h_.language()}, {"accent", h_.accent()}};
  n.at = {b.x, b.y, b.w, b.h}, n.type = "notification", n.autoplay = true;
  n.transparent = n.top = true, n.taskbar = n.focusable = n.resizable = n.minimizable = n.maximizable = n.shadow = false;
  Pages::Heard x;
  x.said = [this](const std::string &channel, const Json &m) { if (channel == "plugin-page" && m.at(0)["close"].is(true)) over(); };
  x.happened = [this](const std::string &what, const Json &m) {
    if (what == "closed") close(); // it stopped, or the desktop took it away
    else if (what == "load" && m["at"].is("done")) {
      there_ = true;
      timer(Ready, 0);
      for (const auto &fn : std::exchange(ready_, {})) fn();
    }
  };
  there_ = seen_ = false;
  page_ = p_.pages.open(n, std::move(x));
  page_->set("through", Json{{"on", true}, {"forward", false}}); // a drag held over it goes to what's under it
  page_->set("top", Json{{"on", true}, {"level", "screen-saver"}});
#ifdef __APPLE__
  page_->set("everywhere", Json{{"on", true}, {"full", true}});
#endif
  timer(Ready, kReadyMs, [this] { close(); });
}

// The animation is over: nothing on the screen, and the window soon gone.
void FlickWindow::over() {
  timer(End, 0), timer(Follow, 0), timer(Last, 0);
  following_ = false;
  e_ = nullptr, waiting_.reset();
  if (page_ && seen_) page_->hide(), seen_ = false;
  timer(Gone, kLingerMs, [this] { close(); });
}

// What comes while the beginning is still on its way (the still of the screen, a page that loads) waits for it: a quick throw is let go
// by then, and a `hold` after its `go` would be held for good.
void FlickWindow::say(const Json &m) {
  if (waiting_) return waiting_->push_back(m);
  if (!page_) return;
  const std::string &what = m["do"].s();
  Json x = m;
  if (e_ && what == "at") {
    Json at = e_->m;
    at.set("at", m["at"]);
    x = flick::place(at, b_), x.set("do", "at"), x.set("at", m["at"]);
  } else if (e_ && what == "go") x = flick::event(e_->m, b_), x.set("do", "go");
  page_->tell("plugin-msg", x);
}

// Held for too long: it goes as if taken back.
void FlickWindow::tired() {
  if (!e_) return;
  e_->over = "off";
  say(Json{{"do", "off"}});
  timer(End, 1500, [this] { over(); });
}

void FlickWindow::at(std::function<void(double, double, const Json &)> fn) {
  p_.window.call("cursor", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [this, fn = std::move(fn), alive = std::weak_ptr<bool>(alive_)](const Json &c) {
    if (alive.expired()) return;
    const double x = c["x"].num(), y = c["y"].num();
    const Json *best = nullptr;
    double least = 0;
    for (const Json &d : p_.system()["displays"].list()) {
      const Json &b = d["bounds"];
      const double dx = std::max({b["x"].num() - x, 0.0, x - b["x"].num() - b["width"].num() + 1}), dy = std::max({b["y"].num() - y, 0.0, y - b["y"].num() - b["height"].num() + 1}), n = dx * dx + dy * dy;
      if (!best || n < least) best = &d, least = n;
    }
    if (best) fn(x, y, *best);
  });
}

// A drag held here: the picture goes where the pointer goes, until it's let go.
void FlickWindow::follow() {
  if (!following_) return;
  const int64_t now = p_.loop.now();
  if (now - since_ > kCarryMs) return drop();
  const bool on = h_.dragging && h_.dragging();
  if ((was_ && !on) || (!was_ && !on && now - since_ > kStartMs)) return drop();
  was_ |= on;
  at([this, e = e_](double x, double y, const Json &) {
    if (!following_ || e_ != e) return;
    const std::string key = std::to_string(x) + "," + std::to_string(y);
    if (key == last_) return;
    last_ = key;
    say(Json{{"do", "follow"}, {"x", x - b_.x}, {"y", y - b_.y}});
  });
  timer(Follow, kFollowMs, [this] { follow(); });
}
void FlickWindow::drop() {
  if (!following_) return;
  following_ = false;
  timer(Follow, 0);
  say(Json{{"do", "drop"}});
  timer(End, kMaxMs, [this] { over(); });
}

void FlickWindow::show(const Json &m, const Json &scene, std::function<void()> seen) {
  const std::string what = m["do"].s();
  if (what == "drop") return drop();
  const bool begins = starts(m);
  const std::string light = scene["light"].s();
  if (begins && light.empty()) under_.reset();
  if (begins && !light.empty() && !under_) {
    Hooks h = h_;
    h.page = nullptr, under_ = std::make_unique<FlickWindow>(p_, std::move(h));
  }
  const auto lit = std::make_shared<int>(1); // under it first, and its still taken
  const auto go = std::make_shared<std::function<void()>>();
  if (under_ && what != "pics") {
    Json x = m;
    x.set("drag", false), x.set("soft", m["drag"].yes() && !m["flick"].yes()), x.set("light", light), x.set("files", Json::List{});
    if (begins) ++*lit;
    under_->show(x, Json(), [lit, go] { if (!--*lit && *go) (*go)(); });
  }
  if (!begins) { // about what's shown
    if (!e_ || !e_->over.empty()) return;
    if (what == "at") return e_->m.set("at", m["at"]), say(m);
    if (what == "pics") return say(Json{{"do", "pics"}, {"files", flick::pictures(m["files"])}});
    e_->over = what;
    if (waiting_ && what == "off") return over(); // taken back before any of it was seen
    say(Json{{"do", what}});
    return timer(End, kMaxMs, [this] { over(); });
  }
  const auto e = e_ = std::make_shared<Shown>();
  e->what = what, e->m = m;
  waiting_.emplace();
  timer(End, 0), timer(Gone, 0), timer(Follow, 0), following_ = false;
  timer(Last, kLastMs, [this] { close(); });
  *go = [this, e, m, scene, seen] {
    at([this, e, m, scene, seen](double, double, const Json &display) { if (e_ == e) place(m, scene, display, seen); });
  };
  if (!--*lit) (*go)();
}

void FlickWindow::place(const Json &m, const Json &scene, const Json &display, std::function<void()> seen) {
  const flick::Box whole = box(display["bounds"]);
  const bool edge = m["edge"].yes();
  const flick::Box b = edge ? flick::part(m, whole) : whole;
  const std::string key = scene ? scene["id"].s() + "/" + scene["html"].s() : edge ? "edge" : "own";
  const auto e = e_;
  if (page_ && key_ != key) { // another page: a window of its own, what's shown stays
    page_.reset(), ready_.clear(), there_ = seen_ = false;
    timer(Ready, 0);
  }
  if (!page_) make(scene, b, edge), key_ = key;
  else page_->place({b.x, b.y, b.w, b.h});
  b_ = b;
  // A still of the screen for ours to bend, taken before anything of it shows. Never a plugin's, and not waited for long.
  const auto shot = std::make_shared<std::optional<std::string>>();
  const auto next = std::make_shared<std::function<void()>>([this, e, scene, whole, b, shot, seen] {
    if (e_ != e) return; // a newer one, or taken back meanwhile
    begun(e, scene, whole, b, **shot);
    if (seen) seen();
  });
  const auto have = [this, shot, next, e](const std::string &x) {
    if (*shot || e_ != e) return;
    *shot = x, timer(Still, 0);
    there_ ? (*next)() : ready_.push_back(*next);
  };
  if (scene || edge || !h_.still) return have("");
  timer(Still, kShotMs, [have] { have(""); });
  h_.still(b, display["scaleFactor"].num(1), display, [have, alive = std::weak_ptr<bool>(alive_)](const std::string &x) { if (!alive.expired()) have(x); });
}

void FlickWindow::begun(const std::shared_ptr<Shown> &e, const Json &scene, const flick::Box &whole, const flick::Box &b, const std::string &still) {
  const bool edge = e->m["edge"].yes(), hold = e->what == "hold";
  Json x = flick::event(e->m, edge ? whole : b);
  const Json spot = edge ? flick::spot(e->m, whole, b) : Json();
  for (const auto &[k, v] : spot.map()) x.set(k, v);
  x.set("do", e->what), x.set("data", scene ? scene["data"] : Json());
  if (!still.empty()) x.set("screen", still);
  page_->tell("plugin-msg", x);
  const std::vector<Json> later = std::move(*waiting_);
  waiting_.reset();
  for (const Json &m : later) say(m);
  if (!seen_) page_->show(false), seen_ = true;
#ifndef __APPLE__
  page_->raise();
#endif
  const bool carried = e->what == "go" && e->m["drag"].yes() && !e->m["leaving"].yes() && !edge;
  if (hold && e->over.empty()) timer(End, kHoldMs, [this] { tired(); });
  else timer(End, carried ? kCarryMs + kMaxMs : kMaxMs, [this] { over(); });
  if (!carried) return;
  following_ = true, was_ = false, last_.clear(), since_ = p_.loop.now();
  timer(Follow, kFollowMs, [this] { follow(); });
}

// ---- Wayland ----

#ifdef __linux__
namespace {
// Of a file only what's drawn: its kind and its small picture, never its name.
void filesOf(Json &out, const Json &l) {
  out.set("files", int(l.list().size()));
  for (size_t k = 0; k < l.list().size(); k++) {
    const Json &f = l.list()[k];
    const std::string i = std::to_string(k), &name = f["name"].s();
    if (f["dir"].yes()) out.set("dir" + i, true);
    else if (!f["thumb"].s().empty()) out.set("thumb" + i, f["thumb"]);
    else {
      const size_t at = name.rfind('.');
      std::string kind = at == name.npos ? "" : name.substr(at + 1);
      if (kind.empty() || kind.size() > 5 || !std::all_of(kind.begin(), kind.end(), [](char c) { return isalnum(uint8_t(c)); })) kind.clear();
      for (char &c : kind) c = char(toupper(uint8_t(c)));
      out.set("kind" + i, kind);
    }
  }
}
} // namespace

void FlickLayer::close() {
  loop_.cancel(std::exchange(gone_, 0)), loop_.cancel(std::exchange(last_, 0));
  shown_ = false;
  p_.reset(); // with it whatever it draws
}
void FlickLayer::start() {
  Program::Options o;
  o.input = "", o.hold = true;
  o.out = [this](const std::string &b) {
    got_ += b;
    for (size_t e; (e = got_.find('\n')) != std::string::npos; got_.erase(0, e + 1))
      if (shown_ && !got_.compare(0, e, "done " + std::to_string(n_))) done();
    if (got_.size() > 4096) got_.clear();
  };
  got_.clear();
  p_ = std::make_unique<Program>(loop_, command_, o, [this](const Program::Result &r) {
    broken_ = true; // not again and again: the files go all the same
    log_("[flick] the layer-shell helper stopped: " + (r.started ? std::to_string(r.signal ? r.signal : r.code) : r.err));
    close();
  });
}
void FlickLayer::done() {
  shown_ = false;
  loop_.cancel(std::exchange(last_, 0)), loop_.cancel(gone_);
  gone_ = loop_.after(kLingerMs, [this] { gone_ = 0, close(); });
}
void FlickLayer::show(const Json &m, const Json &) {
  if (broken_) return;
  const std::string &what = m["do"].s();
  if (starts(m)) {
    loop_.cancel(std::exchange(gone_, 0)), loop_.cancel(std::exchange(last_, 0));
    if (!p_) start();
    what_ = what, over_.clear(), shown_ = true;
    last_ = loop_.after(28000, [this] { last_ = 0, close(); }); // it takes its picture away by itself before that; this is for one that hangs
    Json x{{"do", what}, {"id", ++n_}, {"side", m["side"]}, {"at", m["at"]}, {"count", m["count"]}, {"leaving", m["leaving"].yes()}, {"edge", m["edge"].yes()}};
    return filesOf(x, m["files"]), say(x);
  }
  if (!shown_ || !over_.empty()) return;
  if (what == "at") return say(Json{{"do", "at"}, {"at", m["at"]}});
  if (what == "pics") {
    Json x{{"do", "pics"}};
    return filesOf(x, m["files"]), say(x);
  }
  if (what != "go" && what != "off") return;
  over_ = what, say(Json{{"do", what}});
}
#endif

// ---- the two together ----

AppFlick::AppFlick(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)) {
  Flick::Hooks f;
  f.settings = [this]() -> const Json & { return p_.settings()["files"]; };
  f.send = [this](const std::string &to, const Json &m) { h_.several && !to.empty() ? void(p_.to(to, m)) : p_.tell(m); };
  f.ble = [this](const std::string &to) {
    if (!h_.several) { const auto c = p_.peer(); return c && c->ble; }
    for (const AppPeer &x : p_.peers()) if (x.deviceId == to) return x.ble;
    return false;
  };
  f.takes = [this](const std::string &from) {
    if (h_.several) return p_.may(from, "files", false);
    const Json &s = p_.settings()["files"];
    return s["acceptDrops"].yes() || s["acceptFromMac"].yes();
  };
#ifdef __linux__
  const char *const type = getenv("XDG_SESSION_TYPE"), *const wl = getenv("WAYLAND_DISPLAY");
  const bool wayland = wl && *wl, session = wayland || (type && std::string(type) == "wayland");
  f.why = [this, session]() -> std::string { return able_ ? "" : session ? "Wayland doesn’t let an app draw at the edge of the screen" : !p_.helper.composited() ? "This desktop can’t draw see-through windows" : ""; };
  if (wayland && !h_.layer.empty()) look_ = p_.loop.after(3000, [this] { // it starts GTK: once the window is up
    look_ = 0;
    Program::Options o;
    o.ms = 5000;
    check_ = std::make_unique<Program>(p_.loop, std::vector<std::string>{h_.layer, "--check"}, o, [this](const Program::Result &r) { able_ = r.started && !r.code && !r.signal, p_.push(); });
  });
#endif
  f.view = [this]() -> std::unique_ptr<FlickView> {
#ifdef __linux__
    if (able_) return std::make_unique<FlickLayer>(p_.loop, std::vector<std::string>{h_.layer}, p_.log);
#endif
    FlickWindow::Hooks w;
    w.language = h_.language, w.accent = h_.accent, w.dragging = h_.dragging, w.page = h_.page;
#ifndef __linux__
    w.still = [this](const flick::Box &b, double scale, const Json &display, std::function<void(const std::string &)> then) {
      Json at{{"x", b.x}, {"y", b.y}, {"width", b.w}, {"height", b.h}};
      if (kPixels) { // its helper counts in pixels
        const Json &n = display["native"], &d = display["bounds"];
        at = Json{{"x", std::round(n["x"].num() + (b.x - d["x"].num()) * scale)}, {"y", std::round(n["y"].num() + (b.y - d["y"].num()) * scale)}, {"width", std::round(b.w * scale)}, {"height", std::round(b.h * scale)}};
      }
      p_.helper.request("screenStill", at, [then](const std::string &, const Json &m) { then(m["image"].s()); });
    };
#endif
    return std::make_unique<FlickWindow>(p_, std::move(w));
  };
  f.thumb = [this](const std::string &path, std::function<void(const std::string &)> then) {
#ifdef __linux__
    std::error_code e;
    const auto size = std::filesystem::file_size(std::filesystem::u8path(path), e);
    if (e || size > 8000000) return then("");
#endif
    h_.paper->small(path, 256, 256, std::move(then));
  };
  f.nearest = [this](std::function<void(const std::string &, double)> then) {
    if (able_) return then("right", 0.5); // Wayland doesn't say where the pointer is
    p_.window.call("cursor", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [this, then = std::move(then), alive = std::weak_ptr<bool>(alive_)](const Json &c) {
      if (alive.expired()) return;
      const double x = c["x"].num(), y = c["y"].num();
      for (const Json &d : p_.system()["displays"].list()) {
        const Json &b = d["bounds"];
        const double dx = x - b["x"].num(), dy = y - b["y"].num(), w = b["width"].num(1), t = b["height"].num(1);
        if (dx >= 0 && dy >= 0 && dx < w && dy < t) return then(dx < w / 2 ? "left" : "right", std::min(1.0, std::max(0.0, dy / t)));
      }
      then("right", 0.5);
    });
  };
  f.photo = [this](std::function<void(const std::string &)> then) { h_.paper->get(std::move(then)); };
  flick_ = std::make_unique<Flick>(p_.loop, std::move(f));
}
AppFlick::~AppFlick() { p_.loop.cancel(look_); }

} // namespace td
