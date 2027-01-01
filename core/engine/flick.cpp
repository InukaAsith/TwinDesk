// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "flick.h"
#include "crypto.h"
#include "js.h"
#include "places.h"
#include <algorithm>
#include <cmath>
#include <filesystem>

namespace td {
namespace {

constexpr size_t kShown = 3, kThumbMax = 64 * 1024;
constexpr int kGapMs = 250;     // between two animations asked for from outside
constexpr int kThrownMs = 1500; // from the helper's word of a throw to its crossing (a file manager's drag ends in between)
constexpr int kAtMs = 33;       // the hand along the edge, told at most this often (Bluetooth: every third)
constexpr int kEdge[2] = {230, 460}; // the small window: how far into the screen, how long along the border

bool sided(const std::string &s) { return s == "left" || s == "right" || s == "top" || s == "bottom"; }
const char *other(const std::string &s) { return s == "left" ? "right" : s == "right" ? "left" : s == "top" ? "bottom" : "top"; }
double unit(const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()) ? std::min(1.0, std::max(0.0, v.num())) : 0.5; }
std::string text(const Json &v, size_t n) {
  if (v.kind() != Json::String) return "";
  std::string s = v.s();
  for (char &c : s) if (uint8_t(c) < 32) c = ' ';
  return js::cut(s, n);
}
bool base64ish(const std::string &s) {
  size_t end = s.size();
  while (end && s.size() - end < 2 && s[end - 1] == '=') end--;
  return end && std::all_of(s.begin(), s.begin() + long(end), [](char c) { return isalnum(uint8_t(c)) || c == '+' || c == '/'; });
}
Json filesOf(const Json &l) {
  Json out = Json::List{};
  if (l.kind() != Json::Array) return out;
  for (size_t k = 0; k < l.list().size() && k < kShown; k++) {
    const Json &f = l.list()[k];
    Json x{{"name", text(f["name"], 200)}, {"dir", f["dir"].is(true)}};
    if (f["thumb"].kind() == Json::String && f["thumb"].s().size() <= kThumbMax && base64ish(f["thumb"].s())) x.set("thumb", f["thumb"]);
    out.push(x);
  }
  return out;
}
bool isDir(const std::string &p) {
  std::error_code e;
  return std::filesystem::is_directory(std::filesystem::u8path(p), e);
}
bool pictured(const std::string &name) {
  static const char *const kinds[] = {"jpg", "jpeg", "png", "gif", "webp", "bmp", "heic", "heif", "tif", "tiff", "avif", "mp4", "mov", "m4v", "mkv", "webm", "avi"};
  const size_t at = name.rfind('.');
  if (at == name.npos) return false;
  std::string e = name.substr(at + 1);
  for (char &c : e) c = char(tolower(uint8_t(c)));
  return std::any_of(std::begin(kinds), std::end(kinds), [&](const char *k) { return e == k; });
}
bool across(const std::string &side) { return side == "left" || side == "right"; }

} // namespace

namespace flick {

Json clean(const Json &m) {
  if (m.kind() != Json::Object) return {};
  const std::string id = text(m["id"], 64), &what = m["do"].s();
  const double at = unit(m["at"]);
  if (what == "at") return {{"do", "at"}, {"id", id}, {"at", at}};
  if (what == "off") return {{"do", "off"}, {"id", id}};
  if (what == "pics") return {{"do", "pics"}, {"id", id}, {"files", filesOf(m["files"])}};
  if ((what != "hold" && what != "go") || !sided(m["side"].s())) return {};
  const Json files = filesOf(m["files"]);
  const double n = m["count"].kind() == Json::Number ? m["count"].num() : NAN, many = std::isfinite(n) && n == std::floor(n) && std::abs(n) <= 9007199254740991.0 ? std::min(n, 99999.0) : 1;
  return {{"do", what}, {"id", id}, {"side", m["side"]}, {"at", at}, {"count", std::max({1.0, double(files.list().size()), many})}, {"files", files}, {"drag", what == "go" && m["drag"].is(true)}, {"flick", m["flick"].is(true)}};
}

Json place(const Json &e, const Box &b) {
  const std::string &s = e["side"].s();
  return {{"x", s == "left" ? 0.0 : s == "right" ? double(b.w) : e["at"].num() * b.w}, {"y", s == "top" ? 0.0 : s == "bottom" ? double(b.h) : e["at"].num() * b.h}};
}
Box part(const Json &e, const Box &b) {
  const Json p = place(e, b);
  const bool a = across(e["side"].s());
  const int w = std::min(kEdge[a ? 0 : 1], b.w), h = std::min(kEdge[a ? 1 : 0], b.h);
  const auto near = [](double v, int size, int all) { return int(std::floor(std::min(std::max(v - size / 2.0, 0.0), double(all - size)) + 0.5)); };
  return {b.x + near(p["x"].num(), w, b.w), b.y + near(p["y"].num(), h, b.h), w, h};
}
Json spot(const Json &e, const Box &whole, const Box &b) {
  const Json p = place(e, whole);
  return {{"x", p["x"].num() - (b.x - whole.x)}, {"y", p["y"].num() - (b.y - whole.y)}, {"width", b.w}, {"height", b.h}};
}
Json pictures(const Json &files) {
  Json out = Json::List{};
  for (const Json &f : files.list()) out.push(Json{{"name", f["name"]}, {"dir", f["dir"].yes()}, {"thumb", f["thumb"].s().empty() ? "" : "data:image/jpeg;base64," + f["thumb"].s()}});
  return out;
}
Json event(const Json &e, const Box &b) {
  const std::string &s = e["side"].s();
  const bool a = across(s);
  const Json p = place(e, b);
  const double x = p["x"].num(), y = p["y"].num(), dx = s == "left" ? 1 : s == "right" ? -1 : 0, dy = s == "top" ? 1 : s == "bottom" ? -1 : 0;
  const double deep = std::min(520.0, (a ? b.w : b.h) * 0.36);
  const auto keep = [](double v, double most) { return std::min(std::max(v, 120.0), std::max(120.0, most - 120)); };
  Json out{{"leaving", e["leaving"].yes()}, {"drag", e["drag"].yes()}, {"flick", e["flick"].yes()}, {"side", s}, {"at", e["at"]}, {"x", x}, {"y", y}, {"dx", dx}, {"dy", dy}, {"width", b.w}, {"height", b.h},
           {"land", Json{{"x", a ? x + dx * deep : keep(x, b.w)}, {"y", a ? keep(y, b.h) : y + dy * deep}}}, {"count", e["count"]}, {"files", pictures(e["files"])}};
  if (!e["light"].s().empty()) out.set("light", e["light"]), out.set("soft", e["soft"].yes());
  return out;
}

} // namespace flick

struct Flick::Held { // what is held at an edge here, or went over it
  std::string id, to, side;
  Paths paths;
  Json told;
  int64_t sentAt = 0;
  bool held = false;
};

Flick::~Flick() { loop_.cancel(previewing_); }

// drag: files carried over, not flicked.
bool Flick::draws(bool drag) const {
  const Json &f = on_.settings();
  return drag ? !f["dragShow"].is(false) : !f["flick"].is("none");
}
std::string Flick::cant(bool drag) const { return !draws(drag) ? "Animation is off" : on_.why ? on_.why() : ""; }

// ---- told by another device ----

void Flick::told(const Json &raw, const std::string &from, bool may) {
  Json m = flick::clean(raw);
  if (m.kind() != Json::Object) return;
  const std::string what = m["do"].s(), id = m["id"].s();
  const bool same = theirs_ && theirs_->second == from && theirs_->first == id;
  if (what == "hold" || what == "go") {
    if (!draws(m["drag"].yes() && !m["flick"].yes())) return;
    const int64_t now = this->now();
    if (!same && (now - last_ < kGapMs || !(may || on_.takes(from)))) return;
    if (!same) last_ = now;
    theirs_ = {id, from};
    // Held here already: let go from where it is, with no new picture of the screen.
    if (same && what == "go" && !m["drag"].yes() && view_ && view_->holding()) return show(Json{{"do", "at"}, {"at", m["at"]}}), show(Json{{"do", "go"}});
    return m.set("leaving", false), show(m);
  }
  if (!same) return;
  show(m);
  if (what == "off") theirs_.reset();
}
void Flick::closed(const std::string &from) {
  if (theirs_ && theirs_->second == from) theirs_.reset(), show(Json{{"do", "off"}});
  if (mine_ && mine_->to == from) {
    const bool held = std::exchange(mine_, nullptr)->held;
    if (held) show(Json{{"do", "off"}});
  }
}

// ---- ours ----

void Flick::cross(const Json &e) {
  if (!sided(e["side"].s())) return;
  const bool flick = now() - thrown_ < kThrownMs;
  thrown_ = 0;
  // After what crosses the edge is on its way: nothing here may hold up the pointer or the files.
  loop_.post([this, e, flick, alive = std::weak_ptr<bool>(alive_)] {
    if (alive.expired()) return;
    Paths l;
    for (const Json &p : e["paths"].list()) l.push_back(p.s());
    const double at = unit(e["at"]);
    begin("go", e["side"].s(), at, {e["to"].s(), e["toSide"].s(), e.has("toAt") ? unit(e["toAt"]) : at}, l, true, flick);
  });
}

void Flick::strip(const Json &m, const std::function<std::optional<Where>(const std::string &, double)> &find, const std::function<void(const Paths &, const std::string &)> &send) {
  const std::string &what = m["do"].s();
  if (what == "thrown") return void(thrown_ = now());
  const std::shared_ptr<Held> c = mine_ && mine_->held ? mine_ : nullptr;
  const double at = unit(m["offset"]);
  if (what == "hold") {
    Paths l;
    for (const Json &p : m["paths"].list()) if (p.kind() == Json::String) l.push_back(p.s());
    if (l.empty() || !sided(m["side"].s())) return;
    if (const auto r = find(m["side"].s(), at)) begin("hold", m["side"].s(), at, *r, l, false, false);
  } else if (!c) return;
  else if (what == "at") {
    const auto r = find(c->side, at);
    if (!r || r->to != c->to) return; // past the end of that device's part of the edge: it stays where it was
    show(Json{{"do", "at"}, {"at", at}});
    const int64_t now = this->now();
    if (now - c->sentAt < (on_.ble(c->to) ? kAtMs * 3 : kAtMs)) return;
    c->sentAt = now;
    say(c->to, Json{{"do", "at"}, {"id", c->id}, {"at", unit(r->at)}});
  } else {
    mine_ = nullptr;
    const bool drop = what == "drop";
    if (drop) send(c->paths, c->to);
    show(Json{{"do", drop ? "go" : "off"}});
    Json x = drop ? c->told : Json{{"id", c->id}};
    say(c->to, (x.set("do", drop ? "go" : "off"), x));
  }
}

void Flick::begin(const char *what, const std::string &side, double at, const Where &to, const Paths &paths, bool drag, bool flick) {
  const std::string id = on_.id ? on_.id() : randomHex(6);
  Json files = Json::List{};
  for (size_t k = 0; k < paths.size() && k < kShown; k++) files.push(Json{{"name", places::base(paths[k])}, {"dir", isDir(paths[k])}});
  const double count = paths.empty() ? 1 : double(paths.size());
  Json told{{"id", id}, {"side", sided(to.side) ? to.side : other(side)}, {"at", unit(to.at)}, {"count", count}, {"files", files}};
  if (drag) told.set("drag", true);
  if (flick) told.set("flick", true);
  const auto c = mine_ = std::make_shared<Held>();
  c->id = id, c->to = to.to, c->side = side, c->paths = paths, c->told = told, c->held = !std::string(what).compare("hold");
  Json said = told;
  say(to.to, (said.set("do", what), said));
  show(Json{{"do", what}, {"side", side}, {"at", at}, {"count", count}, {"files", files}, {"drag", drag}, {"flick", flick}, {"leaving", true}});
  shown_ = c;
  // Their small pictures, of what are pictures, once they're all made.
  if (!on_.thumb) return;
  struct Making {
    Json files;
    int left = 1;
    bool any = false;
  };
  const auto all = std::make_shared<Making>();
  all->files = files;
  const auto one = [this, all, c, id, alive = std::weak_ptr<bool>(alive_)] {
    if (--all->left || !all->any || alive.expired()) return;
    c->told.set("files", all->files);
    if (shown_ == c) show(Json{{"do", "pics"}, {"files", all->files}});
    if (!on_.ble(c->to)) say(c->to, Json{{"do", "pics"}, {"id", id}, {"files", all->files}}); // not over Bluetooth: it would wait in front of the pointer
  };
  for (size_t k = 0; k < files.list().size(); k++) {
    const Json &f = files.list()[k];
    if (f["dir"].yes() || !pictured(f["name"].s())) continue;
    all->left++;
    on_.thumb(paths[k], [all, one, k](const std::string &b) {
      if (!b.empty() && b.size() <= kThumbMax) all->files.items()[k].set("thumb", b), all->any = true;
      one();
    });
  }
  one();
}

// ---- drawing ----

void Flick::scene(const std::string &id, const Json &s, bool drag) {
  Json &x = drag ? dragScene_ : scene_;
  const bool has = s.kind() == Json::Object;
  if (!has && !x["id"].is(id)) return; // another plugin's
  x = has ? Json{{"id", id}, {"html", s["html"]}, {"data", s["data"]}, {"light", s["light"].s()}} : Json();
  if (view_) view_->close();
}

// Half a second at the edge, as if held there, then over it. drag: carried over instead.
std::string Flick::preview(bool arriving, bool drag) {
  const std::string why = cant(drag);
  if (!why.empty()) return why;
  on_.nearest([this, arriving, drag, alive = std::weak_ptr<bool>(alive_)](const std::string &side, double at) {
    if (alive.expired()) return;
    const auto e = std::make_shared<Json>(Json{{"side", side}, {"at", at}, {"count", 1}, {"files", Json::List{Json{{"name", "TwinDesk.jpg"}, {"dir", false}}}}, {"leaving", !arriving}});
    if (drag) e->set("drag", true);
    const auto as = [e](const char *what) { Json m = *e; return m.set("do", what), m; };
    loop_.cancel(previewing_), previewing_ = 0;
    if (!drag) show(as("hold"));
    if (on_.photo) on_.photo([this, e, alive](const std::string &b) { // a photo to see it with: this computer's desktop picture
      if (alive.expired() || b.empty()) return;
      e->set("files", Json::List{Json{{"name", "TwinDesk.jpg"}, {"dir", false}, {"thumb", b}}});
      show(Json{{"do", "pics"}, {"files", (*e)["files"]}});
    });
    if (drag) show(as("go"));
    else previewing_ = loop_.after(900, [this, as] { previewing_ = 0, show(as("go")); });
  });
  return "";
}

void Flick::show(const Json &m) {
  const std::string &what = m["do"].s();
  const bool begins = what == "hold" || (what == "go" && !m["side"].s().empty());
  if (!begins && !view_) return;
  const bool drag = begins ? m["drag"].yes() && !m["flick"].yes() : carried_;
  if (begins) {
    if (!cant(drag).empty()) return;
    carried_ = drag, loop_.cancel(previewing_), previewing_ = 0, shown_ = nullptr;
  }
  if (!view_ && !(view_ = on_.view())) return;
  const Json &scene = drag ? dragScene_ : scene_;
  if (!begins || !drag || scene || on_.settings()["dragStyle"].is("glow")) return view_->show(m, scene);
  Json x = m;
  x.set("edge", true), view_->show(x, scene);
}

} // namespace td
