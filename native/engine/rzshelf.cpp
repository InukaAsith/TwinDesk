// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "rzshelf.h"
#include "../ada/ada.h"
#include "crypto.h"
#include "imgsize.h"
#include "js.h"
#include "places.h"
#include "png.h"
#include <cmath>
#include <fstream>

namespace td {
namespace {

using S = std::string;
#ifdef _WIN32
constexpr bool kWin = true;
#else
constexpr bool kWin = false;
#endif

S esc(const S &s) {
  S o;
  for (const char c : s) o += c == '&' ? "&amp;" : c == '<' ? "&lt;" : c == '>' ? "&gt;" : c == '"' ? "&quot;" : c == '\'' ? "&#39;" : S(1, c);
  return o;
}
S hostOf(const S &u) {
  const auto x = ada::parse<ada::url_aggregator>(u);
  return x ? S(x->get_host()) : "";
}
S what(const Json &o) {
  if (o["kind"].is("web")) return hostOf(o["url"].s());
  if (o["kind"].is("doc")) return o["name"].s();
  return o["appName"].s().empty() ? "App" : o["appName"].s();
}
S titleOf(const Json &o) { return o["title"].s().empty() ? what(o) : o["title"].s(); }
S picked(const S &url) { // a data: URL's picture, if it's one that may be opened
  const size_t at = url.find("base64,");
  return at != url.npos && imgsize::urlFits(url, imgsize::kIcon) ? js::unbase64(std::string_view(url).substr(at + 7)) : "";
}
S whole(const std::filesystem::path &p) {
  std::ifstream f(p, std::ios::binary);
  return {std::istreambuf_iterator<char>(f), {}};
}

} // namespace

S RzShelf::badged(const S &png, const S &badge, unsigned size) {
  const png::Ptr base = png::open(png), mark = png::open(badge);
  if (!base || !mark) return png;
  const unsigned n = unsigned(std::lround(size * 0.4)), from = size - n;
  const png::Ptr a = png::sized(*base, size, size), b = png::sized(*mark, n, n);
  if (!a || !b) return png;
  png::Bitmap o = *a;
  for (unsigned y = 0; y < n; y++) for (unsigned x = 0; x < n; x++) {
    const auto *const p = reinterpret_cast<const uint8_t *>(&b->px[(size_t(y) * n + x) * 4]);
    auto *const q = reinterpret_cast<uint8_t *>(&o.px[(size_t(from + y) * size + from + x) * 4]);
    if (!p[3]) continue;
    const double over = p[3] / 255.0, under = q[3] / 255.0 * (1 - over), all = over + under;
    for (int c = 0; c < 3; c++) q[c] = uint8_t(std::lround((p[c] * over + q[c] * under) / all));
    q[3] = uint8_t(std::lround(all * 255));
  }
  const S out = png::write(o);
  return out.empty() ? png : out;
}

// On a thread. Windows' taskbar draws the badge over the icon itself, and wants a file of the icon.
RzShelf::Look RzShelf::look(const S &icon, const S &app, const S &kind, const S &assets, const S &data) {
  Look l;
  l.badge = whole(std::filesystem::u8path(assets) / "icon.png");
  l.icon = icon.empty() ? l.badge : kWin ? icon : badged(icon, l.badge);
  if (!kWin) return l;
  if (const png::Ptr b = png::open(l.badge)) if (const png::Ptr s = png::sized(*b, 32, 32)) l.badge = png::write(*s);
  // An id of the taskbar's keeps the icon it had: one for each app and icon.
  l.key = sha256Hex((app.empty() ? kind : app) + l.icon).substr(0, 12);
  const png::Ptr p = png::open(l.icon), s = p ? png::sized(*p, 64, 64) : nullptr;
  const S dir = places::join(data, "app-icons"), at = places::join(dir, "rezume." + l.key + ".ico");
  if (s && places::folder(dir).empty() && places::write(at, png::ico(png::write(*s))).empty()) l.ico = at;
  return l;
}

void RzShelf::offer(const Json &o) {
  if (!o) return hide();
  const Json c = p_.settings()["rezume"];
  if (c["notify"].yes()) {
    const S w = what(o), t = titleOf(o), own = picked(o["icon"].s());
    note(0); // the last one only: every tab there would leave one here
    note_ = p_.number(), noteOf_ = o["id"].s();
    p_.window.send("note", Json{{"id", note_}, {"title", "Continue from " + h_.peer()}, {"body", t + (!w.empty() && w != t ? "\n" + w : "")}, {"silent", true}, {"urgency", ""}, {"stay", false}, {"actions", Json::List{}},
      {"icon", js::base64(own.empty() ? whole(p_.app / "assets" / "icon.png") : own)}});
  }
  if (c["taskbar"].yes()) bar(o);
}

void RzShelf::bar(const Json &o) {
  shown_ = o;
  const int n = ++gen_;
  disk_.run([this, n, o, title = titleOf(o), from = h_.peer(), icon = picked(o["icon"].s()), assets = (p_.app / "assets").u8string(), data = p_.data.u8string(), alive = std::weak_ptr<bool>(alive_)]() -> std::function<void()> {
    const Look l = look(icon, o["app"].s(), o["kind"].s(), assets, data);
    return [this, n, o, title, from, l, alive] { if (!alive.expired() && n == gen_) window(o, title, from, l); };
  });
}
void RzShelf::window(const Json &o, const S &title, const S &from, const Look &l) {
  shut();
  const S label = "Continue " + title + " from " + from;
  win_ = p_.number(), barred_ = min_ = false, badge_ = l.badge;
  p_.window.send("win.new", Json{{"id", win_}, {"width", 360}, {"height", 110}, {"title", label}, {"frame", true}, {"resizable", false}, {"minimizable", true}, {"maximizable", false}, {"background", "#1f1f22"}, {"icon", js::base64(l.icon)}});
  if (kWin) set("details", Json{{"id", "org.macshare.windows.rezume." + l.key}, {"start", h_.start}, {"name", "ReZume"}, {"ico", l.ico}});
  const S img = o["icon"].s().empty() ? "" : "<img src=\"" + esc(o["icon"].s()) + "\">";
  const S page = "<!doctype html><meta charset=\"utf-8\"><title>" + esc(label) + "</title>\n"
    "<style>body{margin:0;font:13px system-ui,sans-serif;background:#1f1f22;color:#eee;display:flex;align-items:center;gap:12px;padding:16px;height:78px;box-sizing:border-box}\n"
    "img{width:44px;height:44px;border-radius:10px}b{display:block;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:270px}span{opacity:.7}</style>\n" +
    img + "<div><b>" + esc(title) + "</b><span>From " + esc(from) + " · " + esc(what(o)) + "</span></div>";
  p_.window.send("win.load", Json{{"id", win_}, {"url", "data:text/html;charset=utf-8," + pagePercent(page, "-_.!~*'()")}});
}
// On the taskbar, not in front. Windows has a button only for one that was shown: see-through then.
void RzShelf::toBar() {
  if (std::exchange(barred_, true)) return;
  if (kWin) set("opacity", 0);
  else set("min", true); // it comes up as one
  p_.window.send("win.show", Json{{"id", win_}, {"on", true}, {"focus", false}});
  if (!kWin) return;
  set("min", true);
  p_.loop.after(300, safe([this, n = win_] { if (win_ == n) set("opacity", 1); })); // its preview there isn't blank
  overlay();
}
void RzShelf::overlay() {
  if (kWin && !badge_.empty()) set("overlay", Json{{"icon", js::base64(badge_)}, {"text", "TwinDesk ReZume"}});
}

bool RzShelf::event(const Json &m) {
  const Json &id = m["id"], &e = m["e"];
  if (e.is("note")) {
    if (!note_ || !id.is(note_)) return false;
    if (m["what"].is("click") && incoming()["id"].is(noteOf_)) rz_->take();
    else if (m["what"].is("close")) note_ = 0;
    return true;
  }
  if (!win_ || !id.is(win_)) return false;
  if (e.is("load")) p_.loop.after(50, safe([this, n = win_] { if (win_ == n) toBar(); }));
  else if (e.is("state")) {
    const bool was = std::exchange(min_, m["min"].yes());
    if (min_ && !was) overlay();
    if (was && !min_) { // its button clicked
      p_.window.send("win.show", Json{{"id", win_}, {"on", false}, {"focus", false}});
      p_.loop.post(safe([this, o = shown_["id"].s()] {
        if (incoming()["id"].is(o)) rz_->take();
        hide();
      }));
    }
  } else if (e.is("close")) { // from the taskbar
    if (rz_) rz_->dismiss(shown_["id"].s());
    hide();
  } else if (e.is("crashed")) shut();
  return true;
}

void RzShelf::note(int id) {
  if (note_) p_.window.send("note.close", Json{{"id", note_}});
  note_ = id;
}
void RzShelf::shut() {
  if (win_) p_.window.send("win.gone", Json{{"id", win_}});
  win_ = 0;
}
void RzShelf::hide() { shown_ = Json(), gen_++, shut(), note(0); }

void RzShelf::sync() {
  const Json c = p_.settings()["rezume"], i = incoming();
  if (!i) return shown_ ? hide() : void();
  if (!c["taskbar"].yes() && shown_) shown_ = Json(), gen_++, shut();
  else if (c["taskbar"].yes() && (!shown_ || !shown_["id"].is(i["id"].s()))) bar(i);
  if (!c["notify"].yes()) note(0);
}

} // namespace td
