// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "overlay.h"
#include <algorithm>
#include <cmath>

namespace td {
namespace {
constexpr int64_t kHide = 2000, kSlide = 180;
constexpr double kEdge = 48;
constexpr int kClose = 1000, kTitle = 2000; // kTitle + n: the title bar's
constexpr int64_t kTip = 450;
constexpr double kStrip = 36;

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
// A button's picture, on a square of 16: how far a point is from its lines.
double along(double x, double y, std::initializer_list<std::pair<double, double>> l) {
  double d = 1e9;
  for (auto a = l.begin(), b = a + 1; b != l.end(); a++, b++) {
    const double vx = b->first - a->first, vy = b->second - a->second, t = std::clamp(((x - a->first) * vx + (y - a->second) * vy) / (vx * vx + vy * vy), 0.0, 1.0);
    d = std::min(d, std::hypot(x - a->first - t * vx, y - a->second - t * vy));
  }
  return d;
}
double frame(double x, double y, double l, double t, double w, double h, double r) { return std::fabs(inside(x, y, l, t, w, h, r)); }
double far(const std::string &id, double x, double y) {
  if (id == "extend") return std::min({frame(x, y, 1.5, 2.5, 13, 9, 1.4), along(x, y, {{5.5, 14}, {10.5, 14}}), along(x, y, {{4.8, 7}, {11.2, 7}}), along(x, y, {{6.5, 5.3}, {4.8, 7}, {6.5, 8.7}}), along(x, y, {{9.5, 5.3}, {11.2, 7}, {9.5, 8.7}})});
  if (id == "mirror") return std::min({frame(x, y, 1.5, 5, 9.5, 8.5, 1.4), along(x, y, {{5, 2.5}, {13, 2.5}, {14.5, 4}, {14.5, 11}})});
  if (id == "fg") return std::min(along(x, y, {{2, 3.5}, {7.5, 8}, {2, 12.5}, {2, 3.5}}), along(x, y, {{8.5, 3.5}, {14, 8}, {8.5, 12.5}, {8.5, 3.5}}));
  if (id == "pin") return std::min({along(x, y, {{5, 1.8}, {11, 1.8}}), along(x, y, {{6.2, 1.8}, {6.2, 6.6}, {3.8, 9.8}, {12.2, 9.8}, {9.8, 6.6}, {9.8, 1.8}}), along(x, y, {{8, 9.8}, {8, 14.6}})});
  if (id == "full") return std::min({along(x, y, {{2, 5.5}, {2, 2}, {5.5, 2}}), along(x, y, {{10.5, 2}, {14, 2}, {14, 5.5}}), along(x, y, {{14, 10.5}, {14, 14}, {10.5, 14}}), along(x, y, {{5.5, 14}, {2, 14}, {2, 10.5}})});
  if (id == "window") return std::min({along(x, y, {{2, 5.5}, {5.5, 5.5}, {5.5, 2}}), along(x, y, {{10.5, 2}, {10.5, 5.5}, {14, 5.5}}), along(x, y, {{14, 10.5}, {10.5, 10.5}, {10.5, 14}}), along(x, y, {{5.5, 14}, {5.5, 10.5}, {2, 10.5}})});
  if (id == "stop") return frame(x, y, 3.2, 3.2, 9.6, 9.6, 1.8);
  if (id == "hide") return along(x, y, {{3.5, 10.2}, {8, 5.8}, {12.5, 10.2}});
  if (id == "min") return along(x, y, {{3, 8}, {13, 8}});
  if (id == "max") return frame(x, y, 3.3, 3.3, 9.4, 9.4, 0.8);
  if (id == "back") return std::min(frame(x, y, 2.8, 5.2, 8, 8, 0.8), along(x, y, {{5.4, 2.8}, {13.2, 2.8}, {13.2, 10.6}}));
  if (id == "shut") return std::min(along(x, y, {{3.4, 3.4}, {12.6, 12.6}}), along(x, y, {{12.6, 3.4}, {3.4, 12.6}}));
  if (id == "screen") return std::min(frame(x, y, 1.5, 2.5, 13, 9, 1.4), along(x, y, {{5.5, 14}, {10.5, 14}}));
  return 1e9;
}
void icon(Brush &b, const std::string &id, double x, double y, double size, double thick, const Color &c) {
  const double u = size / 16;
  b.each(x - 1, y - 1, size + 2, size + 2, [&](uint32_t &d, double i, double j) { over(d, c, std::clamp(thick / 2 + 0.5 - far(id, (i - x) / u, (j - y) / u) * u, 0.0, 1.0)); });
}
// TdStream's sign, as UI.tdMark has it (shared/ui/ui-home.js): a play button, and its glass behind it. On a square of 24.
double play(double x, double y, double l, double t, double b, double r) { // how far outside its edge; round by 1.5
  const double m = (t + b) / 2, d = along(x, y, {{l, t}, {l, b}, {r, m}, {l, t}});
  return (x > l && std::fabs(y - m) < (b - t) / 2 * (r - x) / (r - l) ? -d : d) - 1.5;
}
void sign(Brush &b, double x, double y, double size, const Color &c) {
  const double u = size / 24;
  b.each(x, y, size, size, [&](uint32_t &d, double i, double j) {
    const double px = (i - x) / u, py = (j - y) / u;
    const double front = std::clamp(0.5 - play(px, py, 9.5, 5.5, 18.5, 20.5) * u, 0.0, 1.0), back = std::clamp(0.5 - play(px, py, 3.5, 4.5, 19.5, 15) * u, 0.0, 1.0);
    over(d, c, front + (1 - front) * back * 0.35);
  });
}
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
  for (const Json &x : b["buttons"].list()) buttons_.push_back({x["id"].s(), x["text"].s(), x["on"].yes(), x["off"].yes(), x.kind() == Json::Null, false});
  if (!b["hide"].s().empty()) hides_ = b["hide"].s();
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
  for (size_t k = 0; k < spots_.size(); k++) if (!shown_[k].line && spots_[k].has(x, y)) return kTitle + int(k);
  if (inBar(x, y)) for (size_t k = 0; k < places_.size(); k++) if (!bars_[k].line && Box{bar_.x + places_[k].x, bar_.y + places_[k].y, places_[k].w, places_[k].h}.has(x, y)) return int(k);
  return -1;
}

// Not while a button is held: a drag over there that reaches the edge.
bool Overlay::move(double x, double y, bool held, int64_t now) {
  px_ = x, py_ = y;
  const double away = side_ == "top" ? y : side_ == "bottom" ? h_ - y : side_ == "left" ? x : side_ == "right" ? w_ - x : 1e9;
  if (!held && bar_.w > 0 && away <= kEdge * scale_) toBar(true, now), hide_ = now + kHide;
  if (held && down_ < 0) return false;
  const bool mine = over(x, y);
  if (const int k = mine ? at(x, y) : -1; k != hot_) hot_ = k, hotAt_ = now, tipped_ = false, changed();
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
    else if (const Button *b = button(k); b && b->id == "hide") gone_ = true, barIn_ = false, changed();
    else if (b && !b->off) pressed(std::string(b->id));
  }
  return true;
}

bool Overlay::due(int64_t now) {
  if (barIn_ && now >= hide_ && down_ < 0) inBar(px_, py_) ? void(hide_ = now + kHide) : toBar(false, now);
  return dirty_ || now - moved_ <= kSlide + 20 || (!tipped_ && now - hotAt_ >= kTip && tips());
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
  if (now - hotAt_ >= kTip && down_ < 0 && tips()) {
    if (!std::exchange(tipped_, true)) {
      const double k = scale_, pad = std::round(8 * k);
      const Ink text = fonts().text(hint(), 12 * k, 1.4, false, 0, true);
      const double w = text.w + 2 * pad, h = text.h + pad, n = spots_[size_t(hot_ - kTitle)].x + spots_[size_t(hot_ - kTitle)].w / 2;
      tip_ = sheet(std::clamp(n - w / 2, 4 * k, std::max(4 * k, w_ - w - 4 * k)), strip() + std::round(5 * k), w, h, ++last_);
      Brush b{tip_};
      b.box(0, 0, w, h, 5 * k, rgb(0x2b, 0x2b, 0x2f)), b.line(0.5, 0.5, w - 1, h - 1, 5 * k, 1, white(0.14));
      b.ink(text, pad, pad / 2, rgb(0xf3, 0xf3, 0xf3));
    }
    out_.push_back(tip_);
  }
  return out_;
}

int Overlay::strip() const { return frame_ == Frame::Own && !full_ ? int(std::lround(kStrip * scale_)) : 0; }
const Overlay::Button *Overlay::button(int k) const {
  const auto &l = k >= kTitle ? shown_ : bars_;
  const size_t n = size_t(k >= kTitle ? k - kTitle : k);
  return k >= 0 && k != kClose && n < l.size() ? &l[n] : nullptr;
}
std::string Overlay::hint() const {
  const Button *b = hot_ >= kTitle ? button(hot_) : nullptr;
  return b && b->bare ? b->text : "";
}
Overlay::Part Overlay::part(double x, double y) const {
  if (y < 0 || y >= strip()) return over(x, y) ? Part::Ours : Part::Picture;
  const Button *b = button(at(x, y));
  return !b ? Part::Title : b->id == "max" ? Part::Largest : Part::Ours;
}
std::vector<Overlay::Button> Overlay::row(bool title) const {
  std::vector<Button> l;
  if (buttons_.empty()) return l;
  const auto line = [&] { if (!l.empty() && !l.back().line) l.push_back({"", "", false, false, true, false}); };
  Button full;
  for (const Button &b : buttons_) {
    if (b.line) line();
    else if (title && b.id == "full") full = b, full.bare = true; // last, by the window's own
    else l.push_back(b);
  }
  line();
  if (!full.id.empty()) l.push_back(full);
  if (!title) line(), l.push_back({"hide", hides_, false, false, false, false});
  return l;
}

// The title bar: its name, the toolbar, the window's own buttons. As many words as there's room for.
void Overlay::buildStrip() {
  const double k = scale_, h = frame_ == Frame::Own ? strip() : h_;
  const auto px = [k](double v) { return std::round(v * k); };
  const bool own = frame_ == Frame::Own;
  if (frame_ == Frame::None || full_ || h < 1) return;
  const double high = std::min(px(26), h - px(4)), icons = px(16), pad = px(7), gap = px(2), window = own ? px(44) : 0, last = own ? 3 * window + px(6) : px(6), head = own ? px(36) : 0;
  shown_ = row(true);
  std::vector<Ink> words;
  for (const Button &b : shown_) words.push_back(b.line || b.bare ? Ink{} : fonts().text(b.text, 12 * k, 1.3, false, 0, true));
  const auto width = [&](size_t n) { return shown_[n].line ? px(1) + px(8) : shown_[n].bare ? icons + 2 * pad : icons + px(6) + words[n].w + 2 * pad; };
  const auto all = [&] { double w = 0; for (size_t n = 0; n < shown_.size(); n++) w += width(n) + gap; return w; };
  const auto room = [&](double title) { return all() + head + title + last <= w_; };
  const auto bare = [&](std::initializer_list<const char *> ids) { for (Button &b : shown_) for (const char *id : ids) if (b.id == id) b.bare = true; };
  const auto without = [&](const char *id) { for (size_t n = 0; n < shown_.size(); n++) if (shown_[n].id == id) { shown_.erase(shown_.begin() + ptrdiff_t(n)), words.erase(words.begin() + ptrdiff_t(n)); break; } };
  if (!room(own ? px(120) : 0)) bare({"fg", "pin"});
  if (!room(own ? px(90) : 0)) bare({"extend", "mirror", "stop"});
  for (const char *id : {"fg", "pin", "mirror", "extend", "stop"}) if (!room(0)) without(id);

  double x = own ? w_ - last - all() : 0;
  const double wide = own ? w_ : all() + last;
  wide_ = int(std::ceil(wide));
  Sheet s = sheet(0, 0, wide, h, ++last_);
  Brush b{s};
  const double dim = front_ ? 1 : 0.55;
  if (own) {
    b.box(0, 0, wide, h, 0, front_ ? rgb(0x1d, 0x1e, 0x22) : rgb(0x26, 0x27, 0x2b));
    b.box(0, h - std::max(1.0, px(1)), wide, std::max(1.0, px(1)), 0, white(0.07));
    icon(b, "screen", px(12), std::round((h - px(15)) / 2), px(15), 1.3 * k, rgb(0x5a, 0xa9, 0xff, dim));
    if (const double most = x - head - px(10); most >= px(24) && !title_.empty()) {
      const Ink t = fonts().text(title_, 12.5 * k, 1.3, false, int(most), true);
      b.ink(t, head, std::round((h - t.h) / 2), white(0.92 * dim));
    }
  }
  const auto put = [&](const Button &n, const Box &at, const Ink &word) {
    const bool on = n.id == "pin" ? pinned_ : n.on, hot = hot_ == kTitle + int(spots_.size());
    const double fade = (n.off ? 0.4 : 1) * dim;
    if (on) b.box(at.x, at.y, at.w, at.h, px(6), mac_ ? rgb(10, 132, 255, 0.9 * fade) : rgb(0, 0x67, 0xc0, fade));
    if (hot && !n.off) b.box(at.x, at.y, at.w, at.h, px(6), n.id == "stop" ? rgb(0xe5, 0x48, 0x4d, 0.28) : white(0.12));
    const Color c = n.id == "stop" ? rgb(0xff, 0x9a, 0x92, fade) : white((on || hot ? 1 : 0.86) * fade);
    icon(b, n.id, at.x + pad, at.y + std::round((at.h - icons) / 2), icons, 1.3 * k, c);
    b.ink(word, at.x + pad + icons + px(6), at.y + std::round((at.h - word.h) / 2), c);
  };
  for (size_t n = 0; n < shown_.size(); n++) {
    const double w = width(n);
    const Box at{x, std::round((h - high) / 2), w, high};
    if (shown_[n].line) b.box(x + px(4), std::round((h - px(16)) / 2), px(1), px(16), 0, white(0.16));
    else put(shown_[n], at, shown_[n].bare ? Ink{} : words[n]);
    spots_.push_back(at), x += w + gap;
  }
  if (own) for (const char *id : {"min", "max", "shut"}) {
    const Box at{w_ - window * double(3 - (id[0] == 's' ? 2 : id[1] == 'i' ? 0 : 1)), 0, window, h};
    const bool hot = hot_ == kTitle + int(spots_.size()), shut = id[0] == 's';
    if (hot) b.box(at.x, at.y, at.w, at.h, 0, shut ? rgb(0xc4, 0x2b, 0x1c) : white(0.1));
    icon(b, id[1] == 'a' && largest_ ? "back" : id, at.x + std::round((at.w - px(14)) / 2), std::round((h - px(14)) / 2), px(14), 1.1 * k, white(hot ? 1 : 0.9 * dim));
    shown_.push_back({id, "", false, false, false, false}), spots_.push_back(at);
  }
  fixed_.push_back(std::move(s));
}

void Overlay::build() {
  const double k = scale_;
  const auto px = [k](double v) { return std::round(v * k); };
  fixed_.clear(), places_.clear();
  bars_.clear(), shown_.clear(), spots_.clear();
  bar_ = close_ = {};
  if (w_ < 1 || h_ < 1) return;
  const double top = strip();
  if (frame_ == Frame::Buttons) return buildStrip();

  if (const Json &wait = look_["wait"]; wait) {
    const Ink text = fonts().text(wait["text"].s(), (mac_ ? 15 : 16) * k, 1.4, false, int(std::min(w_ * 0.8, 460 * k)), false), word = fonts().text(wait["close"].s(), 13 * k, 1.3, false, 0, true);
    const double icon = px(46), gap = px(14), bw = word.w + px(40), bh = word.h + px(16);
    const double w = std::max({icon, double(text.w), bw}), h = icon + gap + text.h + gap + px(4) + bh;
    Sheet s = sheet((w_ - w) / 2, (top + h_ - h) / 2, w, h, ++last_);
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
    const double under = s.y + h;
    fixed_.push_back(std::move(s));
    // What will carry the picture, small at the bottom, where there's room for it.
    if (!wait["by"].s().empty()) {
      const Ink small = fonts().text(wait["by"].s(), 10.5 * k, 1.2, false, 0, true), name = fonts().text("TdStream", 23 * k, 1.2, false, 0, true);
      const double mark = px(24), bold = std::max(1.0, px(0.7)), line = mark + px(7) + name.w + bold, high = small.h + px(3) + name.h, y = h_ - px(26) - high;
      if (y > under + px(18) && std::max(line, double(small.w)) < w_) {
        const double wide = std::max(line, double(small.w)), x = (wide - line) / 2;
        Sheet m = sheet((w_ - wide) / 2, y, wide, high, ++last_);
        Brush b{m};
        b.ink(small, (wide - small.w) / 2, 0, white(0.45));
        sign(b, x, small.h + px(3) + (name.h - mark) / 2, mark, white(0.7));
        for (const double by : {0.0, bold}) b.ink(name, x + mark + px(7) + by, small.h + px(3), white(0.55)); // twice: bold
        fixed_.push_back(std::move(m));
      }
    }
  }
  if (const std::string &numbers = look_["numbers"].s(); !numbers.empty()) {
    const Ink text = fonts().text(numbers, 12 * k, 1.4, true, 0, false);
    Sheet s = sheet(px(8), top + px(8), text.w + px(20), text.h + px(12), ++last_);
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
    for (const Box &e : {Box{0, top, double(w_), t}, Box{0, h_ - t, double(w_), t}, Box{0, top + t, t, h_ - top - 2 * t}, Box{w_ - t, top + t, t, h_ - top - 2 * t}}) {
      if (e.w < 1 || e.h < 1) continue;
      Sheet s = sheet(e.x, e.y, e.w, e.h, ++last_);
      Brush{s}.box(0, 0, e.w, e.h, 0, rgb(0x0a, 0x84, 0xff));
      fixed_.push_back(std::move(s));
    }
  }

  if (!full_) return buildStrip();
  if (gone_ || side_ == "none" || side_.empty() || buttons_.empty()) return;
  bars_ = row(false);
  const bool tall = side_ == "left" || side_ == "right";
  const double pad = px(4), gap = px(4), blur = px(24), round = px(mac_ ? 12 : 8), corner = px(mac_ ? 8 : 4);
  const Color letters = mac_ ? rgb(0xf2, 0xf2, 0xf7) : rgb(0xf3, 0xf3, 0xf3);
  const double icons = px(20); // one, and what's between it and the words
  std::vector<Ink> words;
  double w = 0, h = 0;
  for (const Button &b : bars_) {
    words.push_back(b.line ? Ink{} : fonts().text(b.text, 12 * k, 1.5, false, 0, true));
    const double bw = b.line ? std::max(1.0, px(1)) : words.back().w + px(20) + icons, bh = b.line ? px(16) : px(24);
    places_.push_back({0, 0, bw, bh});
    if (!b.line || !tall) tall ? void(w = std::max(w, bw)) : void(h = std::max(h, bh));
  }
  double at = pad;
  for (size_t n = 0; n < bars_.size(); n++) {
    Box &p = places_[n];
    const double room = bars_[n].line ? px(2) : 0;
    if (tall) p.x = pad, p.w = w, p.h = bars_[n].line ? std::max(1.0, px(1)) : p.h, p.y = at + room, at += p.h + 2 * room + gap;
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
  for (size_t n = 0; n < bars_.size(); n++) {
    const Box &p = places_[n];
    const Button &x = bars_[n];
    if (x.line) { b.box(blur + p.x, blur + p.y, p.w, p.h, 0, white(0.18)); continue; }
    const double dim = x.off ? 0.4 : 1;
    const bool on = x.id == "pin" ? pinned_ : x.on;
    if (on) b.box(blur + p.x, blur + p.y, p.w, p.h, corner, mac_ ? rgb(10, 132, 255, 0.9 * dim) : rgb(0, 0x67, 0xc0, dim));
    else if (hot_ == int(n)) b.box(blur + p.x, blur + p.y, p.w, p.h, corner, white((mac_ ? 0.12 : 0.1) * dim));
    const Color c{letters.r, letters.g, letters.b, dim};
    const double left = blur + p.x + std::round((p.w - words[n].w - icons) / 2);
    icon(b, x.id == "full" ? "window" : x.id, left, blur + p.y + std::round((p.h - px(14)) / 2), px(14), 1.2 * k, c);
    b.ink(words[n], left + icons, blur + p.y + std::round((p.h - words[n].h) / 2), c);
  }
}

} // namespace td
