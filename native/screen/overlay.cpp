// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "overlay.h"
#include <algorithm>
#include <cmath>

namespace td {
namespace {
constexpr int64_t kHide = 2000, kSlide = 180;
constexpr double kEdge = 48;
constexpr int kClose = 1000;

double ease(double x) { // a page's `ease`: cubic-bezier(.25, .1, .25, 1)
  const auto at = [](double a, double b, double t) { return ((1 + 3 * a - 3 * b) * t + 3 * b - 6 * a) * t * t + 3 * a * t; };
  double lo = 0, hi = 1;
  for (int n = 0; n < 24; n++) (at(.25, .25, (lo + hi) / 2) < x ? lo : hi) = (lo + hi) / 2;
  return at(.1, 1, lo);
}

struct Color { double r, g, b, a; };
constexpr Color white(double a) { return {1, 1, 1, a}; }
constexpr Color rgb(int r, int g, int b, double a = 1) { return {r / 255.0, g / 255.0, b / 255.0, a}; }

void over(uint32_t &d, const Color &c, double cover) {
  const double a = c.a * cover, k = 1 - a;
  const auto mix = [&](int shift, double v) { return uint32_t(std::min(255.0, v * a * 255 + ((d >> shift) & 255) * k + 0.5)) << shift; };
  d = mix(0, c.b) | mix(8, c.g) | mix(16, c.r) | uint32_t(std::min(255.0, a * 255 + (d >> 24) * k + 0.5)) << 24;
}
double inside(double px, double py, double x, double y, double w, double h, double r) { // how far outside a rounded box's edge; negative: in it
  r = std::min({r, w / 2, h / 2});
  const double qx = std::fabs(px - x - w / 2) - w / 2 + r, qy = std::fabs(py - y - h / 2) - h / 2 + r;
  return std::hypot(std::max(qx, 0.0), std::max(qy, 0.0)) + std::min(std::max(qx, qy), 0.0) - r;
}
struct Brush {
  Sheet &s;
  template <class F> void each(double x, double y, double w, double h, F f) {
    for (int j = std::max(0, int(y)); j < std::min(s.h, int(std::ceil(y + h))); j++)
      for (int i = std::max(0, int(x)); i < std::min(s.w, int(std::ceil(x + w))); i++) f(s.px[size_t(j) * s.w + i], i + 0.5, j + 0.5);
  }
  void box(double x, double y, double w, double h, double r, const Color &c) {
    each(x, y, w, h, [&](uint32_t &d, double i, double j) { over(d, c, std::clamp(0.5 - inside(i, j, x, y, w, h, r), 0.0, 1.0)); });
  }
  void line(double x, double y, double w, double h, double r, double t, const Color &c) { // its edge, t wide, the middle of it on the box
    each(x - t, y - t, w + 2 * t, h + 2 * t, [&](uint32_t &d, double i, double j) { over(d, c, std::clamp(t / 2 + 0.5 - std::fabs(inside(i, j, x, y, w, h, r)), 0.0, 1.0)); });
  }
  void shadow(double x, double y, double w, double h, double r, double blur, const Color &c) {
    each(x - blur, y - blur, w + 2 * blur, h + 2 * blur, [&](uint32_t &d, double i, double j) {
      const double t = std::clamp(0.5 - inside(i, j, x, y, w, h, r) / (2 * blur), 0.0, 1.0);
      over(d, c, t * t * (3 - 2 * t));
    });
  }
  void ink(const Ink &k, double x, double y, const Color &c) {
    const int ox = int(std::lround(x)), oy = int(std::lround(y));
    for (int j = std::max(0, -oy); j < k.h && oy + j < s.h; j++)
      for (int i = std::max(0, -ox); i < k.w && ox + i < s.w; i++)
        if (const uint8_t a = k.a[size_t(j) * k.w + i]) over(s.px[size_t(oy + j) * s.w + ox + i], c, a / 255.0);
  }
};
Sheet sheet(double x, double y, double w, double h, uint64_t version) {
  Sheet s;
  s.x = int(std::lround(x)), s.y = int(std::lround(y)), s.w = std::max(1, int(std::ceil(w))), s.h = std::max(1, int(std::ceil(h)));
  s.px.assign(size_t(s.w) * s.h, 0), s.version = version;
  return s;
}
} // namespace

void Overlay::set(const Json &look) {
  if (look.text() == look_.text()) return;
  look_ = look;
  const Json &b = look_["bar"];
  side_ = b["side"].s(), mac_ = look_["mac"].yes();
  buttons_.clear();
  for (const Json &x : b["buttons"].list()) buttons_.push_back({x["id"].s(), x["text"].s(), x["on"].yes(), x["off"].yes(), x.kind() == Json::Null});
  hot_ = down_ = -1;
  changed();
}

void Overlay::size(int w, int h, double scale) {
  if (w == w_ && h == h_ && scale == scale_) return;
  w_ = w, h_ = h, scale_ = scale > 0 ? scale : 1;
  changed();
}

double Overlay::shownBar(int64_t now) const {
  const double t = std::clamp(double(now - moved_) / kSlide, 0.0, 1.0), e = t >= 1 ? 1 : mac_ ? ease(t) : 1 - (1 - t) * (1 - t) * (1 - t);
  return from_ + ((barIn_ ? 1 : 0) - from_) * e;
}
void Overlay::toBar(bool in, int64_t now) {
  if (in == barIn_) return;
  from_ = shownBar(now), moved_ = now, barIn_ = in;
}
Overlay::Box Overlay::barNow(int64_t now) const {
  Box b = bar_;
  const double gone = (1 - shownBar(now)) * (side_ == "top" || side_ == "bottom" ? 64 * scale_ : b.w + 40 * scale_);
  if (side_ == "top") b.y -= gone;
  else if (side_ == "bottom") b.y += gone;
  else if (side_ == "left") b.x -= gone;
  else b.x += gone;
  return b;
}
bool Overlay::inBar(double x, double y) const { return barIn_ && bar_.w > 0 && bar_.has(x, y); }
int Overlay::at(double x, double y) const {
  if (close_.w > 0 && close_.has(x, y)) return kClose;
  if (inBar(x, y)) for (size_t k = 0; k < places_.size(); k++) if (!buttons_[k].line && Box{bar_.x + places_[k].x, bar_.y + places_[k].y, places_[k].w, places_[k].h}.has(x, y)) return int(k);
  return -1;
}

// Not while a button is held: a drag over there that reaches the edge.
bool Overlay::move(double x, double y, bool held, int64_t now) {
  px_ = x, py_ = y;
  const double away = side_ == "top" ? y : side_ == "bottom" ? h_ - y : side_ == "left" ? x : side_ == "right" ? w_ - x : 1e9;
  if (!held && !buttons_.empty() && away <= kEdge * scale_) toBar(true, now), hide_ = now + kHide;
  if (held && down_ < 0) return false;
  const bool mine = over(x, y);
  if (const int k = mine ? at(x, y) : -1; k != hot_) hot_ = k, changed();
  return mine || down_ >= 0;
}
void Overlay::left(int64_t now) {
  px_ = py_ = -1;
  if (hot_ >= 0) hot_ = -1, changed();
  if (barIn_) hide_ = now + kHide;
}
bool Overlay::button(int which, bool down, double x, double y) {
  const int k = at(x, y);
  if (down) {
    if (!over(x, y)) return false;
    if (!which) down_ = k;
    return true;
  }
  if (which || down_ < 0) return false; // one that began over there ends there
  const int was = std::exchange(down_, -1);
  if (k == was && pressed) {
    if (k == kClose) pressed("close");
    else if (!buttons_[size_t(k)].off) pressed(std::string(buttons_[size_t(k)].id));
  }
  return true;
}

bool Overlay::due(int64_t now) {
  if (barIn_ && now >= hide_ && down_ < 0) inBar(px_, py_) ? void(hide_ = now + kHide) : toBar(false, now);
  return dirty_ || now - moved_ <= kSlide + 20;
}

const std::vector<Sheet> &Overlay::draw(int64_t now) {
  if (std::exchange(dirty_, false)) build();
  out_ = fixed_;
  if (bar_.w > 0 && shownBar(now) > 0.001) {
    Sheet s = barSheet_;
    const Box b = barNow(now);
    s.x += int(std::lround(b.x)), s.y += int(std::lround(b.y));
    out_.push_back(std::move(s));
  }
  return out_;
}

void Overlay::build() {
  const double k = scale_;
  const auto px = [k](double v) { return std::round(v * k); };
  fixed_.clear(), places_.clear();
  bar_ = close_ = {};
  if (w_ < 1 || h_ < 1) return;

  if (const Json &wait = look_["wait"]; wait) {
    const Ink text = fonts().text(wait["text"].s(), (mac_ ? 15 : 16) * k, 1.4, false, int(std::min(w_ * 0.8, 460 * k)), false), word = fonts().text(wait["close"].s(), 13 * k, 1.3, false, 0, true);
    const double icon = px(46), gap = px(14), bw = word.w + px(40), bh = word.h + px(16);
    const double w = std::max({icon, double(text.w), bw}), h = icon + gap + text.h + gap + px(4) + bh;
    Sheet s = sheet((w_ - w) / 2, (h_ - h) / 2, w, h, ++last_);
    Brush b{s};
    const double u = icon / 24, x = (w - icon) / 2;
    const Color grey = rgb(0x9a, 0x9f, 0xa8, 0.8);
    b.line(x + 2.5 * u, 4 * u, 19 * u, 13 * u, 2 * u, 1.3 * u, grey);
    b.box(x + 7.85 * u, 19.85 * u, 8.3 * u, 1.3 * u, 0.65 * u, grey);
    b.ink(text, (w - text.w) / 2, icon + gap, rgb(0x9a, 0x9f, 0xa8));
    const double by = h - bh;
    b.box((w - bw) / 2, by, bw, bh, 99 * k, rgb(127, 127, 127, hot_ == kClose ? 0.42 : 0.28));
    b.ink(word, (w - word.w) / 2, by + px(8), rgb(0xf3, 0xf3, 0xf3));
    close_ = {s.x + (w - bw) / 2, s.y + by, bw, bh};
    fixed_.push_back(std::move(s));
  }
  if (const std::string &numbers = look_["numbers"].s(); !numbers.empty()) {
    const Ink text = fonts().text(numbers, 12 * k, 1.4, true, 0, false);
    Sheet s = sheet(px(8), px(8), text.w + px(20), text.h + px(12), ++last_);
    Brush b{s};
    b.box(0, 0, s.w, s.h, 0, rgb(0, 0, 0, 0.7)), b.ink(text, px(10), px(6), rgb(0xd8, 0xf0, 0xd8));
    fixed_.push_back(std::move(s));
  }
  if (const Json &drop = look_["drop"]; drop && !drop["text"].s().empty()) {
    const Ink text = fonts().text(drop["text"].s(), 13 * k, 1.3, false, std::max(1, int(w_ * 0.8 - px(28))), true);
    const double w = text.w + px(28), h = text.h + px(12);
    Sheet s = sheet((w_ - w) / 2, h_ - px(16) - h, w, h, ++last_);
    Brush b{s};
    b.box(0, 0, w, h, 99 * k, rgb(20, 20, 22, 0.85));
    b.ink(text, px(14), px(6), drop["kind"].is("ok") ? rgb(0x6e, 0xe7, 0x87) : drop["kind"].is("bad") ? rgb(0xff, 0x8a, 0x80) : rgb(0xe8, 0xe8, 0xea));
    fixed_.push_back(std::move(s));
  }
  if (dragging_) {
    const double t = px(3);
    for (const Box &e : {Box{0, 0, double(w_), t}, Box{0, h_ - t, double(w_), t}, Box{0, t, t, h_ - 2 * t}, Box{w_ - t, t, t, h_ - 2 * t}}) {
      if (e.w < 1 || e.h < 1) continue;
      Sheet s = sheet(e.x, e.y, e.w, e.h, ++last_);
      Brush{s}.box(0, 0, e.w, e.h, 0, rgb(0x0a, 0x84, 0xff));
      fixed_.push_back(std::move(s));
    }
  }

  if (buttons_.empty() || side_ == "none" || side_.empty()) return;
  const bool tall = side_ == "left" || side_ == "right";
  const double pad = px(4), gap = px(4), blur = px(24), round = px(mac_ ? 12 : 8), corner = px(mac_ ? 8 : 4);
  const Color letters = mac_ ? rgb(0xf2, 0xf2, 0xf7) : rgb(0xf3, 0xf3, 0xf3);
  std::vector<Ink> words;
  double w = 0, h = 0;
  for (const Button &b : buttons_) {
    words.push_back(b.line ? Ink{} : fonts().text(b.text, 12 * k, 1.5, false, 0, true));
    const double bw = b.line ? std::max(1.0, px(1)) : words.back().w + px(20), bh = b.line ? px(16) : px(24);
    places_.push_back({0, 0, bw, bh});
    if (!b.line || !tall) tall ? void(w = std::max(w, bw)) : void(h = std::max(h, bh));
  }
  double at = pad;
  for (size_t n = 0; n < buttons_.size(); n++) {
    Box &p = places_[n];
    const double room = buttons_[n].line ? px(2) : 0;
    if (tall) p.x = pad, p.w = w, p.h = buttons_[n].line ? std::max(1.0, px(1)) : p.h, p.y = at + room, at += p.h + 2 * room + gap;
    else p.y = pad + std::round((h - p.h) / 2), p.x = at + room, at += p.w + 2 * room + gap;
  }
  (tall ? h : w) = at - gap - pad;
  bar_.w = w + 2 * pad, bar_.h = h + 2 * pad;
  bar_.x = side_ == "left" ? px(8) : side_ == "right" ? w_ - px(8) - bar_.w : std::round((w_ - bar_.w) / 2);
  bar_.y = side_ == "top" ? px(8) : side_ == "bottom" ? h_ - px(8) - bar_.h : std::round((h_ - bar_.h) / 2);
  barSheet_ = sheet(-blur, -blur, bar_.w + 2 * blur, bar_.h + 2 * blur, ++last_);
  Brush b{barSheet_};
  b.shadow(blur, blur + px(6), bar_.w, bar_.h, round, blur, rgb(0, 0, 0, 0.35));
  b.each(blur, blur, bar_.w, bar_.h, [&](uint32_t &d, double i, double j) { if (inside(i, j, blur, blur, bar_.w, bar_.h, round) < 0) d = 0; }); // not under it
  b.box(blur, blur, bar_.w, bar_.h, round, mac_ ? rgb(40, 40, 44, 0.82) : rgb(32, 32, 32, 0.85));
  const double thin = mac_ ? 0.5 * k : 1;
  b.line(blur + thin / 2, blur + thin / 2, bar_.w - thin, bar_.h - thin, mac_ ? round - thin / 2 : round, thin, white(mac_ ? 0.15 : 0.08));
  for (size_t n = 0; n < buttons_.size(); n++) {
    const Box &p = places_[n];
    const Button &x = buttons_[n];
    if (x.line) { b.box(blur + p.x, blur + p.y, p.w, p.h, 0, white(0.18)); continue; }
    const double dim = x.off ? 0.4 : 1;
    const bool on = x.id == "pin" ? pinned_ : x.on;
    if (on) b.box(blur + p.x, blur + p.y, p.w, p.h, corner, mac_ ? rgb(10, 132, 255, 0.9 * dim) : rgb(0, 0x67, 0xc0, dim));
    else if (hot_ == int(n)) b.box(blur + p.x, blur + p.y, p.w, p.h, corner, white((mac_ ? 0.12 : 0.1) * dim));
    b.ink(words[n], blur + p.x + std::round((p.w - words[n].w) / 2), blur + p.y + std::round((p.h - words[n].h) / 2), {letters.r, letters.g, letters.b, dim});
  }
}

} // namespace td
