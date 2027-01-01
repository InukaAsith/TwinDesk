// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "apphud.h"
#include "pastefiles.h"
#include <algorithm>
#include <cmath>

namespace td {
namespace {

#ifdef __APPLE__ // mac/hud.js
constexpr int kW = 360;
constexpr bool kMac = true;
#else
constexpr int kW = 380;
constexpr bool kMac = false;
#endif
constexpr int kH = 64, kShowMs = 1400, kBigW = 460, kBigH = 230, kBigMs = 2200, kFadeMs = 400, kIdleMs = 30000;
[[maybe_unused]] constexpr int kGlow = 420, kGlowMs = 800, kGlowIdleMs = 60000;

} // namespace

AppHud::~AppHud() {
  for (One *o : {&hud_, &glow_}) p_.loop.cancel(o->hide), p_.loop.cancel(o->idle);
  for (One &o : numbers_) p_.loop.cancel(o.hide);
}

void AppHud::open(One &o, const char *page, const char *preload, int w, int h) {
  if (o.page) return;
  Pages::Want n;
  n.page = p_.app / page;
  if (preload) n.preload = p_.app / preload;
  const std::string &lang = p_.settings()["ui"]["language"].s();
  n.query = {{"language", lang.empty() ? "en" : lang}};
  n.at = {0, 0, w, h}, n.type = kMac ? "panel" : "notification", n.autoplay = !preload;
  n.transparent = n.top = true, n.taskbar = n.focusable = n.resizable = n.minimizable = n.maximizable = n.shadow = false;
  Pages::Heard x;
  x.said = [](const std::string &, const Json &) {};
  x.happened = [&o](const std::string &what, const Json &m) {
    if (what == "closed") { // the desktop took it away
      const auto was = std::move(o.page);
      o.there = false, o.then.clear();
    } else if (what == "load" && m["at"].is("done")) {
      o.there = true;
      for (const auto &fn : std::exchange(o.then, {})) fn();
    }
  };
  o.there = false;
  o.page = p_.pages.open(n, std::move(x));
  o.page->set("through", Json{{"on", true}, {"forward", false}});
  o.page->set("top", Json{{"on", true}, {"level", "screen-saver"}}); // over full-screen apps too
  if (!preload) return;
  o.page->set("everywhere", Json{{"on", true}, {"full", kMac}});
  o.page->set("protect", true); // where it can be: never in what's shown of this screen elsewhere
}
void AppHud::on(One &o, std::function<void()> fn) {
  if (o.there) return fn();
  o.then.assign(1, std::move(fn)); // only the newest
}
void AppHud::at(std::function<void(double, double, const Json &)> fn) {
  p_.window.call("cursor", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [this, fn = std::move(fn), there = std::weak_ptr<bool>(alive_)](const Json &c) {
    if (there.expired()) return;
    const double x = c["x"].num(), y = c["y"].num();
    if (const Json d = nearest(x, y)) fn(x, y, d);
  });
}
Json AppHud::nearest(double x, double y) const {
  const Json *best = nullptr;
  double least = 0;
  for (const Json &d : p_.system()["displays"].list()) {
    const Json &b = d["bounds"];
    const double dx = std::max({b["x"].num() - x, 0.0, x - b["x"].num() - b["width"].num() + 1}), dy = std::max({b["y"].num() - y, 0.0, y - b["y"].num() - b["height"].num() + 1});
    const double n = dx * dx + dy * dy;
    if (!best || n < least) best = &d, least = n;
  }
  return best ? *best : Json();
}
void AppHud::rest(One &o, int ms) {
  p_.loop.cancel(o.idle);
  o.idle = p_.loop.after(ms, [this, &o] {
    o.idle = 0;
    if (&o == &hud_ && session_) return;
    dropped_ |= &o == &hud_;
    o.page.reset(), o.there = false, o.then.clear();
  });
}
bool AppHud::pops() const { // General › Show a popup
  const Json &on = p_.settings()["app"]["hud"];
  return on.kind() != Json::Bool || on.yes();
}
void AppHud::session(bool on) {
  session_ = on;
  if (on && (dropped_ || kMac) && pops()) dropped_ = false, open(hud_, "hud.html", "preload-hud.js", kW, kH); // the first one shows at once
  if (!on && hud_.page && !hud_.hide) rest(hud_, kIdleMs);
}

Json AppHud::named(const Json &v) const {
  const auto c = p_.peer();
  const std::string name = c ? c->name : "the other device";
  Json vars{{"me", me_()}, {"name", name}, {"Name", name}};
  if (v.kind() != Json::Object) return v ? Json(pastefiles::words(Json{{"key", v}, {"vars", vars}})) : Json("");
  for (const auto &[k, x] : v["vars"].map()) vars.set(k, x);
  Json o = v;
  return o.set("vars", vars), o;
}

void AppHud::show(const char *kind, const Json &text, const Json &sub) {
  const bool big = std::string(kind).rfind("link", 0) == 0;
  const Json t = named(text), s = named(sub);
  p_.log(pastefiles::words(t));
  if (!pops() && !big && std::string(kind) != "lock") return;
  p_.loop.cancel(hud_.idle), hud_.idle = 0;
  open(hud_, "hud.html", "preload-hud.js", kW, kH);
  on(hud_, [this, big, m = Json{{"kind", kind}, {"text", t}, {"sub", s}}] {
    at([this, big, m](double, double, const Json &display) {
      if (!hud_.there) return;
      const Json &d = display["workArea"];
      const int w = big ? kBigW : kW, h = big ? kBigH : kH;
      const double y = big ? d["y"].num() + (d["height"].num() - h) / 2 - d["height"].num() * 0.08 : d["y"].num() + d["height"].num() - h - 72;
      hud_.page->place({int(std::lround(d["x"].num() + (d["width"].num() - w) / 2)), int(std::lround(y)), w, h});
      hud_.page->tell("hud", m), hud_.page->show(false);
      p_.loop.cancel(hud_.hide);
      hud_.hide = p_.loop.after(big ? kBigMs : kShowMs, [this] {
        if (hud_.page) hud_.page->tell("hud", Json{{"kind", "hide"}});
        hud_.hide = p_.loop.after(kFadeMs, [this] {
          hud_.hide = 0;
          if (hud_.page) hud_.page->hide(), rest(hud_, kIdleMs);
        });
      });
    });
  });
}

// kvm-map.js identify(). Wayland doesn't let an app place a window: there the helper draws them, if it can.
void AppHud::numbers(const std::string &list) {
#ifdef __linux__
  if (const char *wl = getenv("WAYLAND_DISPLAY"); wl && *wl && !list.empty() && p_.helper.running() && p_.helper.send("identify", Json{{"list", list}})) return;
#endif
  for (size_t from = 0; from < list.size();) {
    const size_t end = std::min(list.find(';', from), list.size());
    int x, y, w, h, n;
    const bool all = sscanf(list.substr(from, end - from).c_str(), "%d,%d,%d,%d,%d", &x, &y, &w, &h, &n) == 5;
    from = end + 1;
    if (!all) continue;
    constexpr int kSize = 200;
    One &o = numbers_.emplace_back();
    open(o, "edgeflash.html", nullptr, kSize, kSize); // a bare page of ours; what's on it is this
    if (!o.page) { numbers_.pop_back(); continue; }
    on(o, [&o, n, spot = Pages::Box{int(std::lround(x + (w - kSize) / 2.0)), int(std::lround(y + (h - kSize) / 2.0)), kSize, kSize}] {
      o.page->place(spot);
      o.page->run("document.body.style.cssText='margin:0;display:flex;align-items:center;justify-content:center;height:100vh;font:600 120px -apple-system,system-ui,Segoe UI,sans-serif;color:#fff;"
        "background:rgba(0,0,0,.55);border-radius:36px;overflow:hidden';document.body.textContent='" + std::to_string(n) + "'");
      o.page->show(false);
    });
    o.hide = p_.loop.after(1800, [this, &o] {
      o.hide = 0;
      numbers_.remove_if([&](const One &x) { return &x == &o; });
    });
  }
}

// X11 only, with something that draws see-through windows: Wayland doesn't let an app place one.
const char *AppHud::cantFlash() {
#ifdef __linux__
  const char *type = getenv("XDG_SESSION_TYPE"), *wl = getenv("WAYLAND_DISPLAY");
  if ((wl && *wl) || (type && std::string(type) == "wayland")) return "Wayland doesn’t let an app draw at the edge of the screen";
#endif
  return "";
}
void AppHud::flash(Side side, bool leaving, const Json &spot) {
#ifdef __linux__
  if (*cantFlash() || !p_.helper.composited()) return;
  if (!moves_) {
    if (asked_) return;
    Program::Options o;
    o.ms = 1500;
    asked_ = std::make_unique<Program>(p_.loop, std::vector<std::string>{"gsettings", "get", "org.gnome.desktop.interface", "enable-animations"}, o, [this, side, leaving, spot](const Program::Result &r) {
      moves_ = r.code != 0 || r.out.compare(0, 5, "false");
      flash(side, leaving, spot);
    });
    return;
  }
  if (!*moves_) return;
  if (!glow_.page) has_ = "null";
  open(glow_, "edgeflash.html", nullptr, kGlow, kGlow);
  on(glow_, [this, side, leaving, spot] {
    const auto draw = [this, side, leaving](double px, double py, const Json &display) {
      if (!glow_.there) return;
      const Json &d = display["bounds"];
      const auto put = [](double p, double from, double size) { return std::round(std::max(from, std::min(from + size - kGlow, p - kGlow / 2))); };
      const double x = put(px, d["x"].num(), d["width"].num()), y = put(py, d["y"].num(), d["height"].num());
      std::string color = p_.system()["accent"].s();
      color = "#" + color.substr(color.rfind('#', 0) == 0, 6);
      if (color.size() != 7 || color.find_first_not_of("0123456789abcdefABCDEF", 1) != color.npos) color = "#3584e4";
      glow_.page->place({int(x), int(y), kGlow, kGlow});
      if (has_ != anim_.text()) glow_.page->run("window.setAnim(" + (has_ = anim_.text()) + ")");
      const Json &clip = anim_[(std::string(leaving ? "leave" : "arrive") + (side == NoSide ? "Spot" : "")).c_str()];
      glow_.page->run("window.play && window.play(" + Json{{"px", px - x}, {"py", py - y}, {"side", side == NoSide ? Json() : Json(kSides[side])}, {"leaving", leaving}, {"color", color}}.text() + ")");
      glow_.page->show(false);
      p_.loop.cancel(glow_.hide);
      glow_.hide = p_.loop.after(std::max(kGlowMs, clip ? int(clip["ms"].num()) + 80 : 0), [this] { glow_.hide = 0; if (glow_.page) glow_.page->hide(); });
      rest(glow_, kGlowIdleMs);
    };
    spot ? draw(spot["x"].num(), spot["y"].num(), nearest(spot["x"].num(), spot["y"].num())) : at(draw);
  });
#else
  (void)side, (void)leaving, (void)spot;
#endif
}

} // namespace td
