// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A window a plugin draws itself, without a page (ctx.window.open({draw: true}), docs/plugins.md): what it drew, as parts that are painted
// again whenever the system wants them, and what the pointer does on it. The same on every system; each has a Paint of its own
// (linux/drawn.cpp, windows/drawn.cpp, mac/drawn.mm). Everything in points, on the window's thread. What comes from the plugin may be anything.
#pragma once
#include "../engine/json.h"
#include "lens.h"
#include "svgpath.h"
#include <chrono>
#include <functional>
#include <map>
#include <memory>
#include <string>

namespace td {

class DrawPaint {
public:
  enum Align { Left, Middle, Right };
  struct Ink { // a colour, or colours along a line (p: x, y to x, y) or outwards (p: the middle and how far)
    enum Kind { None, Plain, Line, Round } kind = None;
    ShelfColour c;
    double p[4] = {0, 0, 0, 0};
    std::vector<std::pair<double, ShelfColour>> stops; // two or more
  };
  struct Pen {
    double width = 1, on = 0, off = 0; // on, off: dashes
    bool flat = false;                 // its ends; else round. Corners always are
  };
  virtual ~DrawPaint() = default;
  virtual void save(const double *m) = 0; // a b c d e f, as SVG's matrix; null: as it is
  virtual void restore() = 0;             // and what was clipped since
  virtual void clip(const ShelfPath &p) = 0;
  virtual void fill(const ShelfPath &p, const Ink &i, double seen) = 0;
  virtual void stroke(const ShelfPath &p, const Ink &i, const Pen &w, double seen) = 0;
  struct Font {
    double size = 13;
    int weight = 400;
    bool even = false; // digits all as wide as each other: a time that counts stands still
  };
  virtual void text(const ShelfBox &b, const std::string &s, const Font &f, ShelfColour c, Align a) = 0;     // one line in the middle of its height, cut with … where it doesn't fit
  virtual void image(const std::string &name, const std::string &bytes, const ShelfBox &b, double seen) = 0;        // all of it in b. bytes: a PNG, a JPEG…; the same for a name until forget()
  virtual void forget(const std::string &name) = 0;
  virtual double dense() const = 0;                                              // the display's pixels for a point, where it paints now
  virtual lens::Pixels pixels(const std::string &bytes) = 0;                     // a picture's own; none if it isn't one
  virtual void pixels(const lens::Pixels &p, const ShelfBox &b) = 0;             // as image(): all of it in b
};

namespace drawing {

inline ShelfPath box(const ShelfBox &b, const double *r) { // r: each corner's, from the top left round
  const double most = std::max(0.0, std::min(b.w, b.h) / 2), k = 0.44771525; // how far a quarter circle's handles are from the corner
  double c[4];
  for (int i = 0; i < 4; i++) c[i] = std::min(most, std::max(0.0, r[i]));
  const double x = b.x, y = b.y, X = b.x + b.w, Y = b.y + b.h;
  ShelfPath p;
  auto &s = p.steps;
  s.push_back({'M', {x + c[0], y}}), s.push_back({'L', {X - c[1], y}});
  if (c[1] > 0) s.push_back({'C', {X - c[1] * k, y, X, y + c[1] * k, X, y + c[1]}});
  s.push_back({'L', {X, Y - c[2]}});
  if (c[2] > 0) s.push_back({'C', {X, Y - c[2] * k, X - c[2] * k, Y, X - c[2], Y}});
  s.push_back({'L', {x + c[3], Y}});
  if (c[3] > 0) s.push_back({'C', {x + c[3] * k, Y, x, Y - c[3] * k, x, Y - c[3]}});
  s.push_back({'L', {x, y + c[0]}});
  if (c[0] > 0) s.push_back({'C', {x, y + c[0] * k, x + c[0] * k, y, x + c[0], y}});
  s.push_back({'Z', {}});
  return p;
}
inline ShelfPath oval(double x, double y, double rx, double ry) {
  const double k = 0.55228475;
  return {{{'M', {x + rx, y}}, {'C', {x + rx, y + ry * k, x + rx * k, y + ry, x, y + ry}}, {'C', {x - rx * k, y + ry, x - rx, y + ry * k, x - rx, y}},
           {'C', {x - rx, y - ry * k, x - rx * k, y - ry, x, y - ry}}, {'C', {x + rx * k, y - ry, x + rx, y - ry * k, x + rx, y}}, {'Z', {}}}};
}
inline bool colour(const Json &v, ShelfColour &c) { // #rgb, #rgba, #rrggbb, #rrggbbaa
  const std::string &s = v.s();
  if (s.empty() || s[0] != '#' || (s.size() != 4 && s.size() != 5 && s.size() != 7 && s.size() != 9)) return false;
  double *const to[] = {&c.r, &c.g, &c.b, &c.a};
  const size_t each = s.size() < 6 ? 1 : 2;
  c.a = 1;
  for (size_t i = 0; 1 + i * each < s.size(); i++) {
    int n = 0;
    for (size_t k = 0; k < each; k++) {
      const char x = s[1 + i * each + k];
      const int d = x >= '0' && x <= '9' ? x - '0' : x >= 'a' && x <= 'f' ? x - 'a' + 10 : x >= 'A' && x <= 'F' ? x - 'A' + 10 : -1;
      if (d < 0) return false;
      n = n * 16 + d;
    }
    *to[i] = each == 1 ? n / 15.0 : n / 255.0;
  }
  return true;
}
inline double number(const Json &v, double other = 0) {
  const double n = v.kind() == Json::Number ? v.num() : other;
  return std::isfinite(n) ? std::min(1e5, std::max(-1e5, n)) : other;
}
inline std::string bytes(const std::string &s) { // base64, whatever is before its comma (data:…;base64,)
  std::string o;
  unsigned v = 0;
  int n = 0;
  for (size_t i = s.find(',') == std::string::npos ? 0 : s.find(',') + 1; i < s.size(); i++) {
    const char c = s[i];
    const int d = c >= 'A' && c <= 'Z' ? c - 'A' : c >= 'a' && c <= 'z' ? c - 'a' + 26 : c >= '0' && c <= '9' ? c - '0' + 52 : c == '+' ? 62 : c == '/' ? 63 : -1;
    if (d < 0) continue;
    v = (v << 6 | unsigned(d)) & 0xffffff, n += 6;
    if (n >= 8) n -= 8, o += char(v >> n & 255);
  }
  return o;
}

} // namespace drawing

class Drawing {
public:
  // redraw: it looks different. say: what the pointer did, {k, x, y, …}. Neither calls back into it before it returns.
  std::function<void()> redraw;
  std::function<void(Json)> say;
  std::function<double(const std::string &, const DrawPaint::Font &)> wide; // how wide a line of text would be

  // What it shows from now on (docs/plugins.md, Drawn windows).
  void set(const Json &list) {
    left_ = kMost;
    Part all;
    for (const Json &v : list.list()) add(all, v, 0);
    all_ = std::move(all);
    std::map<std::string, double> on;
    for (const auto &n : reels_) on[n] = began_.count(n) ? began_[n] : now();
    reels_.clear(), began_ = std::move(on);
    redraw();
  }
  void image(const std::string &name, const Json &data) { // null: it's gone
    gone_.push_back(name), behind_.erase(name);
    std::string b = drawing::bytes(data.s());
    if (b.empty() || b.size() > 8u << 20 || (!images_.count(name) && images_.size() >= 32)) images_.erase(name);
    else images_[name] = std::move(b);
    redraw();
  }
  void measure(const Json &n, const Json &list) { // said back: {k: measured, n, wide: [...]}
    Json l = Json::List{};
    for (const Json &v : list.list()) {
      if (l.list().size() >= 64) break;
      const std::string t = v["text"].s().substr(0, 2000);
      l.push(t.empty() ? 0.0 : std::ceil(wide(t, font(v)) * 10) / 10);
    }
    say(Json{{"k", "measured"}, {"n", n}, {"wide", std::move(l)}});
  }
  void paint(DrawPaint &p) {
    for (const auto &n : gone_) p.forget(n);
    gone_.clear(), next_ = 1e18;
    const double at = now();
    for (const Part &x : all_.in) part(p, x, 1, at);
  }

  // ---- the time it waits for: the next picture of a reel, or a move that wasn't told yet ----
  void seen(bool on) { seen_ = on; }
  int wait() const { // ms, -1: for nothing
    const double at = std::min(seen_ ? next_ : 1e18, moved_ ? told_ + kEach : 1e18);
    return at > 1e17 ? -1 : std::max(1, int(std::ceil(at - now())));
  }
  void tick() {
    if (moved_ && now() >= told_ + kEach - 1) tell(std::exchange(moved_, Json()));
    if (now() >= next_ - 1) next_ = 1e18, redraw();
  }

  // ---- the pointer ----
  void move(double x, double y, bool held) {
    if (!std::exchange(in_, true)) tell(at("enter", x, y));
    Json m = at("move", x, y);
    if (held) m.set("held", true);
    if (now() >= told_ + kEach) moved_ = Json(), tell(std::move(m));
    else moved_ = std::move(m); // not more often than a display shows; the last one always
  }
  void leave() { if (std::exchange(in_, false)) moved_ = Json(), say(Json{{"k", "leave"}}); }
  void button(bool down, int which, double x, double y, int clicks = 1) { // which: 0 left, 1 middle, 2 right, as a page's
    if (moved_) tell(std::exchange(moved_, Json()));
    Json m = at(down ? "down" : "up", x, y);
    m.set("button", which);
    if (clicks > 1) m.set("clicks", clicks);
    say(std::move(m));
  }
  void wheel(double x, double y, double dx, double dy) { // in a page's pixels
    Json m = at("wheel", x, y);
    m.set("dx", dx), m.set("dy", dy), say(std::move(m));
  }
  void over(double x, double y) { if (!std::exchange(files_, true)) say(at("files", x, y)); } // files are held over it
  void away() { if (std::exchange(files_, false)) say(Json{{"k", "nofiles"}}); }
  void drop(Json files) { files_ = false, say(Json{{"k", "drop"}, {"files", std::move(files)}}); }

private:
  static constexpr int kMost = 6000;
  static constexpr double kEach = 12;
  struct Part {
    enum Kind { Shape, Text, Image, Group, Reel, Lens } kind = Group;
    bool turned = false, clipped = false;
    double m[6] = {1, 0, 0, 1, 0, 0}, seen = 1;
    ShelfPath path; // a group's: what it's clipped to
    DrawPaint::Ink fill, stroke;
    DrawPaint::Pen pen;
    ShelfBox box;
    std::string text; // or the image's, the reel's name
    double ms = 100; // a reel's, for each
    DrawPaint::Font font;
    DrawPaint::Align align = DrawPaint::Left;
    std::vector<Part> in;
    lens::Glass glass; // a lens's, and where its picture is, and what of that was itself
    lens::Box of, mend;
    double blur = 9;
    bool rough = false;
  };
  struct Behind { // a picture that's looked at through a lens, and what was last seen of it
    lens::Pixels sharp, soft, seen;
    std::string key;
  };
  static double now() { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
  static Json at(const char *k, double x, double y) { return Json{{"k", k}, {"x", std::round(x * 10) / 10}, {"y", std::round(y * 10) / 10}}; }
  void tell(Json m) { told_ = now(), say(std::move(m)); }

  static DrawPaint::Font font(const Json &v) { return {std::min(400.0, std::max(1.0, drawing::number(v["size"], 13))), std::min(900, std::max(100, v["weight"].i(400))), v["even"].is(true)}; }
  static DrawPaint::Ink ink(const Json &v) {
    DrawPaint::Ink i;
    if (v.kind() == Json::String) {
      if (drawing::colour(v, i.c) && i.c.a > 0) i.kind = DrawPaint::Ink::Plain;
      return i;
    }
    const Json &line = v["line"], &round = v["round"];
    const Json &p = line ? line : round;
    for (size_t k = 0; k < 4; k++) i.p[k] = drawing::number(p.at(k));
    for (const Json &s : v["stops"].list()) {
      ShelfColour c;
      if (i.stops.size() < 16 && drawing::colour(s.at(1), c)) i.stops.emplace_back(std::min(1.0, std::max(i.stops.empty() ? 0.0 : i.stops.back().first, drawing::number(s.at(0)))), c);
    }
    if (i.stops.size() > 1 && (line || i.p[2] > 0)) i.kind = line ? DrawPaint::Ink::Line : DrawPaint::Ink::Round;
    return i;
  }
  static ShelfBox rect(const Json &v) { return {drawing::number(v.at(0)), drawing::number(v.at(1)), std::max(0.0, drawing::number(v.at(2))), std::max(0.0, drawing::number(v.at(3)))}; }
  static bool shape(const Json &v, ShelfPath &to) {
    if (v["path"].kind() == Json::String) return to = shelf::parse(v["path"].c()), !to.steps.empty();
    if (v["circle"].kind() == Json::Array) {
      const Json &c = v["circle"];
      const double r = drawing::number(c.at(2));
      return to = drawing::oval(drawing::number(c.at(0)), drawing::number(c.at(1)), r, drawing::number(c.at(3), r)), r > 0;
    }
    if (v["box"].kind() != Json::Array) return false;
    const Json &r = v["round"];
    double c[4];
    for (size_t k = 0; k < 4; k++) c[k] = drawing::number(r.kind() == Json::Array ? r.at(k) : r);
    return to = drawing::box(rect(v["box"]), c), true;
  }
  void add(Part &to, const Json &v, int deep) {
    if (v.kind() != Json::Object || deep > 12 || --left_ < 0) return;
    Part p;
    p.seen = std::min(1.0, std::max(0.0, drawing::number(v["seen"], 1)));
    if (p.seen <= 0) return;
    if (const Json &m = v["at"]; m.kind() == Json::Array) {
      p.turned = true;
      for (size_t k = 0; k < 6; k++) p.m[k] = drawing::number(m.at(k), p.m[k]);
      if (std::fabs(p.m[0] * p.m[3] - p.m[1] * p.m[2]) < 1e-7) return; // flat: nothing of it is seen
    }
    if (const Json &in = v["in"]; in.kind() == Json::Array) {
      if (v["clip"].kind() == Json::Object) p.clipped = shape(v["clip"], p.path);
      for (const Json &x : in.list()) add(p, x, deep + 1);
    } else if (const Json &reel = v["reel"]; reel.kind() == Json::Array) {
      p.kind = Part::Reel, p.ms = std::max(16.0, drawing::number(v["ms"], 100)), p.text = v["name"].s();
      for (const Json &x : reel.list()) {
        Part one;
        for (const Json &y : x.list()) add(one, y, deep + 1);
        p.in.push_back(std::move(one));
        if (p.in.size() > 240) break;
      }
      if (p.in.empty()) return;
      reels_.push_back(p.text);
    } else if (v["text"].kind() == Json::String) {
      p.kind = Part::Text, p.text = v["text"].s().substr(0, 2000), p.box = rect(v["box"]), p.fill = ink(v["fill"]);
      p.font = font(v), p.align = v["align"].is("middle") ? DrawPaint::Middle : v["align"].is("right") ? DrawPaint::Right : DrawPaint::Left;
      if (p.fill.kind != DrawPaint::Ink::Plain || p.text.empty()) return;
    } else if (v["image"].kind() == Json::String) {
      p.kind = Part::Image, p.text = v["image"].s(), p.box = rect(v["box"]);
      p.clipped = bool(v["round"]) && shape(Json{{"box", v["box"]}, {"round", v["round"]}}, p.path);
      if (p.box.w <= 0 || p.box.h <= 0) return;
    } else if (v["lens"].kind() == Json::String) {
      const auto rect2 = [](const Json &j) { const ShelfBox b = rect(j); return lens::Box{b.x, b.y, b.w, b.h}; };
      p.kind = Part::Lens, p.text = v["lens"].s(), p.box = rect(v["box"]), p.of = rect2(v["of"]), p.mend = rect2(v["mend"]), p.rough = v["rough"].is(true);
      if (p.box.w < 1 || p.box.h < 1 || p.of.w < 1 || p.of.h < 1 || p.box.w * p.box.h > 4e6) return;
      const auto part1 = [&](const char *k, double other, double most) { return std::min(most, std::max(0.0, drawing::number(v[k], other))); };
      lens::Glass &g = p.glass;
      g.round = part1("round", 0, 1e4), g.frost = part1("frost", 0, 1), g.light = part1("light", 1, 2), g.rich = part1("bright", 1, 2), p.blur = part1("blur", 9, 60);
      for (size_t k = 0; k < 4; k++) g.flat[k] = v["flat"].at(k).is(true);
      if (ShelfColour c; drawing::colour(v["tint"], c)) g.tint[0] = c.r, g.tint[1] = c.g, g.tint[2] = c.b, g.tint[3] = c.a;
      if (const Json &m = v["melt"]; m.kind() == Json::Array) {
        const Json &s = m.at(0);
        g.melts = s.is("top") ? 0 : s.is("bottom") ? 1 : s.is("left") ? 2 : s.is("right") ? 3 : -1, g.from = drawing::number(m.at(1)), g.to = drawing::number(m.at(2));
      }
    } else {
      p.kind = Part::Shape, p.fill = ink(v["fill"]), p.stroke = ink(v["stroke"]);
      p.pen.width = std::max(0.0, drawing::number(v["width"], 1)), p.pen.flat = v["ends"].is("flat");
      p.pen.on = std::max(0.0, drawing::number(v["dash"].at(0))), p.pen.off = std::max(0.0, drawing::number(v["dash"].at(1)));
      if (p.pen.on + p.pen.off < 0.01) p.pen.on = p.pen.off = 0;
      if (p.pen.width <= 0) p.stroke.kind = DrawPaint::Ink::None;
      if ((p.fill.kind == DrawPaint::Ink::None && p.stroke.kind == DrawPaint::Ink::None) || !shape(v, p.path)) return;
    }
    to.in.push_back(std::move(p));
  }
  void part(DrawPaint &p, const Part &x, double seen, double at) {
    seen *= x.seen;
    const bool keep = x.turned || x.clipped;
    if (keep) p.save(x.turned ? x.m : nullptr);
    if (x.clipped) p.clip(x.path);
    if (x.kind == Part::Shape) {
      if (x.fill.kind != DrawPaint::Ink::None) p.fill(x.path, x.fill, seen);
      if (x.stroke.kind != DrawPaint::Ink::None) p.stroke(x.path, x.stroke, x.pen, seen);
    } else if (x.kind == Part::Text) {
      ShelfColour c = x.fill.c;
      c.a *= seen, p.text(x.box, x.text, x.font, c, x.align);
    } else if (x.kind == Part::Image) {
      if (const auto i = images_.find(x.text); i != images_.end()) p.image(i->first, i->second, x.box, seen);
    } else if (x.kind == Part::Lens) look(p, x);
    else if (x.kind == Part::Group) for (const Part &y : x.in) part(p, y, seen, at);
    else {
      const auto b = began_.find(x.text);
      const double gone = std::max(0.0, at - (b == began_.end() ? 0 : b->second)), n = std::floor(gone / x.ms);
      for (const Part &y : x.in[size_t(std::fmod(n, double(x.in.size())))].in) part(p, y, seen, at);
      if (x.in.size() > 1) next_ = std::min(next_, at - gone + (n + 1) * x.ms);
    }
    if (keep) p.restore();
  }

  void look(DrawPaint &p, const Part &x) {
    const auto i = images_.find(x.text);
    if (i == images_.end()) return;
    Behind &b = behind_[x.text];
    if (!b.sharp) {
      if (!(b.sharp = p.pixels(i->second))) return;
      const double kx = b.sharp.w / x.of.w, ky = b.sharp.h / x.of.h;
      if (x.mend.w > 0 && x.mend.h > 0) lens::mend(b.sharp, {x.mend.x * kx, x.mend.y * ky, x.mend.w * kx, x.mend.h * ky});
      b.soft = lens::blurred(b.sharp, x.blur * std::min(1.0, kx));
    }
    const double k = x.rough ? std::min(1.0, p.dense()) : std::clamp(p.dense(), 0.5, 3.0); // on its way: with fewer
    std::string key;
    const auto &g = x.glass;
    for (const double n : {x.box.w, x.box.h, k, x.of.x, x.of.y, x.of.w, x.of.h, g.round, g.frost, g.light, g.rich, g.tint[0], g.tint[1], g.tint[2], g.tint[3], double(g.melts), g.from, g.to, double(g.flat[0] + 2 * g.flat[1] + 4 * g.flat[2] + 8 * g.flat[3])}) key += std::to_string(n) + ' ';
    if (b.key != key) b.key = key, b.seen = lens::through(b.sharp, b.soft, x.of, x.box.w, x.box.h, k, g);
    p.pixels(b.seen, {x.box.x, x.box.y, b.seen.w / k, b.seen.h / k});
  }

  Part all_;
  int left_ = 0;
  std::vector<std::string> reels_, gone_;
  std::map<std::string, double> began_; // reels by name: one that's drawn again goes on
  std::map<std::string, std::string> images_;
  std::map<std::string, Behind> behind_;
  double next_ = 1e18, told_ = 0;
  Json moved_;
  bool in_ = false, files_ = false, seen_ = false;
};

} // namespace td
