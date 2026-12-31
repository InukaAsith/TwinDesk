// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Shelf's window, the same on every system: where everything is and what the pointer, the keys and a drag do to it
// (shared/file-shelf.html, .css and -renderer.js one to one). A system draws what draw() says (Paint) and tells it what happens;
// the engine (native/engine/fileshelf.h) says what's on it and does what it asks. Everything in points, on the window's thread.
#pragma once
#include "../engine/json.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <functional>
#include <string>
#include <vector>

namespace td {

struct ShelfBox {
  double x = 0, y = 0, w = 0, h = 0;
  bool has(double px, double py) const { return px >= x && py >= y && px < x + w && py < y + h; }
  ShelfBox in(double d) const { return {x + d, y + d, w - 2 * d, h - 2 * d}; }
};
struct ShelfColour {
  double r = 0, g = 0, b = 0, a = 1;
};
struct ShelfPath { // a drawing in 24 × 24: M, L and C, then Z
  struct Step { char k; double p[6]; };
  std::vector<Step> steps;
};

class ShelfPaint {
public:
  enum Align { Left, Middle };
  virtual ~ShelfPaint() = default;
  virtual void fill(const ShelfBox &b, double radius, ShelfColour c) = 0;
  virtual void stroke(const ShelfBox &b, double radius, double width, ShelfColour c, bool dashed) = 0; // inside it, as CSS's border
  // One line in the middle of its height, cut with … where it doesn't fit; or as many as it takes (wrap), `line` high each.
  virtual void text(const ShelfBox &b, const std::string &s, double size, int weight, ShelfColour c, Align a, bool wrap = false, double line = 0) = 0;
  virtual void path(const ShelfPath &p, const ShelfBox &b, ShelfColour c) = 0;
  virtual void clip(const ShelfBox &b, double radius) = 0; // until unclip()
  virtual void unclip() = 0;
  virtual double width(const std::string &s, double size, int weight) = 0;
  virtual int lines(const std::string &s, double size, int weight, double w) = 0;
};

namespace shelf {

// An SVG path's M L H V C A Z, large and small, as lines and curves.
inline ShelfPath parse(const char *s) {
  ShelfPath out;
  const auto more = [&s] { while (*s == ' ' || *s == ',') s++; return *s; };
  const auto num = [&s, &more] {
    more();
    double sign = 1, v = 0, f = 1;
    if (*s == '-') sign = -1, s++;
    for (; *s >= '0' && *s <= '9'; s++) v = v * 10 + (*s - '0');
    if (*s == '.') for (s++; *s >= '0' && *s <= '9'; s++) v += (*s - '0') * (f /= 10);
    return sign * v;
  };
  double x = 0, y = 0, sx = 0, sy = 0;
  const auto line = [&](double nx, double ny) { x = nx, y = ny, out.steps.push_back({'L', {x, y}}); };
  const auto arc = [&](double r, bool large, bool sweep, double nx, double ny) { // round ones only
    const double pi = 3.14159265358979323846, dx = (x - nx) / 2, dy = (y - ny) / 2, d = dx * dx + dy * dy;
    if (d < 1e-12) return;
    r = std::max(r, std::sqrt(d));
    const double k = (large == sweep ? -1 : 1) * std::sqrt(std::max(0.0, (r * r - d) / d)), cx = k * dy + (x + nx) / 2, cy = -k * dx + (y + ny) / 2;
    const double from = std::atan2(y - cy, x - cx);
    double by = std::atan2(ny - cy, nx - cx) - from;
    if (sweep && by < 0) by += 2 * pi;
    if (!sweep && by > 0) by -= 2 * pi;
    const int n = std::max(1, int(std::ceil(std::fabs(by) / (pi / 2) - 1e-9)));
    const double t = by / n, h = 4.0 / 3 * std::tan(t / 4);
    for (int i = 0; i < n; i++) {
      const double a = from + i * t, b = a + t;
      out.steps.push_back({'C', {cx + r * (std::cos(a) - h * std::sin(a)), cy + r * (std::sin(a) + h * std::cos(a)), cx + r * (std::cos(b) + h * std::sin(b)), cy + r * (std::sin(b) - h * std::cos(b)), cx + r * std::cos(b), cy + r * std::sin(b)}});
    }
    x = nx, y = ny;
  };
  for (char k = 0; more();) {
    if (isalpha(static_cast<unsigned char>(*s))) k = *s++;
    const bool rel = k >= 'a';
    const double ox = rel ? x : 0, oy = rel ? y : 0;
    switch (rel ? k - 32 : k) {
    case 'M': {
      x = ox + num(), y = oy + num(), sx = x, sy = y;
      out.steps.push_back({'M', {x, y}}), k = rel ? 'l' : 'L';
      break;
    }
    case 'L': { const double a = ox + num(), b = oy + num(); line(a, b); break; }
    case 'H': line(ox + num(), y); break;
    case 'V': line(x, oy + num()); break;
    case 'C': {
      ShelfPath::Step c{'C', {}};
      for (int i = 0; i < 6; i++) c.p[i] = (i % 2 ? oy : ox) + num();
      x = c.p[4], y = c.p[5], out.steps.push_back(c);
      break;
    }
    case 'A': {
      const double r = num();
      num(), num();
      const bool large = num() != 0, sweep = num() != 0;
      const double a = ox + num(), b = oy + num();
      arc(r, large, sweep, a, b);
      break;
    }
    case 'Z': x = sx, y = sy, out.steps.push_back({'Z', {}}); break;
    default: return out;
    }
  }
  return out;
}

enum Icon { Folder, Recent, Back, Close, Down, Portal, Share, Computer, Phone };
inline const ShelfPath &icon(Icon i) {
  static const ShelfPath all[] = {
    parse("M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2h8.4A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"),
    parse("M12 3a9 9 0 1 0 9 9h-2a7 7 0 1 1-2.05-4.95L14 10h7V3l-2.64 2.64A8.97 8.97 0 0 0 12 3zm-1 4v6l5 3 .9-1.5-3.9-2.3V7z"),
    parse("M15.5 4.5 8 12l7.5 7.5-1.4 1.4L5.2 12l8.9-8.9z"),
    parse("M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z"),
    parse("M11 4h2v9.2l3.6-3.6L18 11l-6 6-6-6 1.4-1.4 3.6 3.6zM5 18h14v2H5z"),
    parse("M12 3c5 0 9 4 9 9s-4 9-9 9-9-4-9-9 4-9 9-9zm0 3a6 6 0 1 0 0 12 6 6 0 0 0 0-12zm0 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6z"),
    parse("M18 16a3 3 0 0 0-2.4 1.2l-6.7-3.4a3 3 0 0 0 0-1.6l6.7-3.4A3 3 0 1 0 15 7c0 .3 0 .5.1.8L8.4 11.2a3 3 0 1 0 0 3.6l6.7 3.4A3 3 0 1 0 18 16z"),
    parse("M3 5.5A1.5 1.5 0 0 1 4.5 4h15A1.5 1.5 0 0 1 21 5.5v10a1.5 1.5 0 0 1-1.5 1.5H13v2h3v1.5H8V19h3v-2H4.5A1.5 1.5 0 0 1 3 15.5z"),
    parse("M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm0 3v13h8V5zm3 14.5h2V21h-2z"),
  };
  return all[i];
}

inline std::string bytes(double n) {
  char b[48];
  if (n < 1024) snprintf(b, sizeof b, "%.0f B", n);
  else if (n < 1048576) snprintf(b, sizeof b, "%.1f KB", n / 1024);
  else if (n < 1073741824) snprintf(b, sizeof b, "%.1f MB", n / 1048576);
  else snprintf(b, sizeof b, "%.1f GB", n / 1073741824);
  return b;
}

} // namespace shelf

class Shelf {
public:
  // say: what it asks of the engine ({do, …}). redraw: it looks different. Neither calls back into it before it returns.
  std::function<void(Json)> say;
  std::function<void()> redraw;
  std::function<int64_t()> clock = [] { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count(); };
  bool calm = false; // the system's "reduce motion"

  explicit Shelf(bool mac) : mac_(mac) {}

  // ---- from the engine ----
  void state(const Json &s) {
    const std::string was = focus_ >= 100 && size_t(focus_ - 100) < items().size() ? items()[size_t(focus_ - 100)]["id"].s() : "";
    state_ = s;
    if (focus_ >= 100) {
      focus_ = -1;
      for (size_t k = 0; k < items().size() && !was.empty(); k++) if (items()[k]["id"].is(was.c_str())) focus_ = 100 + int(k);
    }
    press_ = {};
    paintDevices(), again();
  }
  const std::string &title() const { return word("title"); }

  // ---- drawing ----
  void draw(ShelfPaint &p, double w, double h) {
    w_ = w, h_ = h;
    const bool dark = state_["dark"].yes();
    c_ = dark ? Look{hex(0xf5f5f7), hex(0xa5a5ad), hex(0x202124), hex(0x3a3a40), hex(0x303138), hex(0x303138), hex(0x4c9dff)}
              : Look{hex(0x202124), hex(0x66666b), hex(0xf5f5f7), hex(0xd8d8dc), hex(0xe5e5ea), hex(0xe8e8ed), hex(0x007aff)};
    p.fill({0, 0, w, h}, 0, c_.bg);
    if (state_.kind() != Json::Object) return;
    const bool recent = view(), some = !items().empty();
    spots_.clear();

    // The header: its name, Clear, Recent or Back, Close.
    const double top = mac_ ? 34 : 10;
    double right = w - 12;
    const auto button = [&](int id, double bw, double bh) {
      const ShelfBox b{right - bw, top + (30 - bh) / 2, bw, bh};
      right -= bw + 2;
      spots_.push_back({id, b});
      if (over_ == id) p.fill(b, 7, c_.hover);
      if (focus_ == id && keys_) p.stroke(b.in(-4), 9, 2, c_.accent, false);
      return b;
    };
    if (!mac_) {
      const ShelfBox b = button(kClose, 30, 30);
      p.path(shelf::icon(shelf::Close), middle(b, 16), c_.muted);
    }
    const ShelfBox rb = button(kRecent, 30, 30);
    p.path(shelf::icon(recent ? shelf::Back : shelf::Recent), middle(rb, 18), c_.muted);
    if (!recent && some) {
      const ShelfBox b = button(kClear, std::ceil(p.width(word("clear"), 13, 400)) + 16, 28.2);
      p.text(b, word("clear"), 13, 400, c_.accent, ShelfPaint::Middle);
    }
    p.text({16, top, std::max(0.0, right - 6 - 16), 30}, word(recent ? "recent" : "title"), 16, 650, c_.fg, ShelfPaint::Left);
    double y = top + 34;
    if (some) p.text({16, y, w - 32, 15.4}, word("hint"), 11, 400, c_.muted, ShelfPaint::Left);
    y += some ? 21.4 : 6;

    // The share corner, below: a chip, or the devices while files are dragged there.
    const double full = panel(p, w - 20), t = open(), foot = 10 + 28.8 * (sharing_ ? 0 : 1) + full * t;
    footer_ = {0, h - foot, w, foot};
    main_ = {0, y, w, std::max(0.0, footer_.y - y)};

    // The files.
    p.clip(main_, 0);
    double at = y + 4 - scroll_;
    if (items().size() > 1) {
      const ShelfBox b{10, at, w - 20, 36.2};
      if (over_ == kAll) p.fill(b, 8, c_.hover);
      p.stroke(b, 8, 1, c_.line, true);
      p.text(b, word("all"), 13, 600, c_.accent, ShelfPaint::Middle);
      spots_.push_back({kAll, b}), at += 42.2;
    }
    if (!some) {
      const std::string &s = word(recent ? "emptyRecent" : "empty");
      const double tw = w - 20 - 8 - 28 - (recent ? 0 : 3), th = p.lines(s, 13, 400, tw) * 18.2;
      const ShelfBox b{14, at + 10, w - 28, th + 64 + (recent ? 0 : 3)};
      const ShelfColour c = dragging_ && !recent ? c_.accent : c_.muted;
      if (!recent) p.stroke(b, 12, 1.5, dragging_ ? c_.accent : c_.line, true);
      p.text({b.x + 14 + (recent ? 0 : 1.5), b.y + 32 + (recent ? 0 : 1.5), tw, th}, s, 13, 400, c, ShelfPaint::Middle, true, 18.2);
      at += th + 84 + (recent ? 0 : 3);
    }
    for (size_t k = 0; k < items().size(); k++) {
      const Json &i = items()[k];
      const ShelfBox b{10, at, w - 20, 52}, chip{16, at + 6, 36, 40};
      const int id = 100 + int(k);
      spots_.push_back({id, b});
      if (b.y < main_.y + main_.h && b.y + b.h > main_.y) {
        if (over_ == id) p.fill(b, 8, c_.hover);
        p.fill(chip, 8, c_.chip), p.stroke(chip, 8, 1, c_.line, false);
        if (i["kind"].is("folder")) p.path(shelf::icon(shelf::Folder), middle(chip, 22), c_.muted);
        else p.text(chip, i["extension"].s().empty() ? "—" : i["extension"].s(), 9, 650, c_.muted, ShelfPaint::Middle);
        const double lx = 62, lw = w - 16 - lx;
        p.text({lx, at + 8.2, lw, 18.2}, i["name"].s(), 13, 550, c_.fg, ShelfPaint::Left);
        std::string d = i["detail"].s();
        if (i["size"].kind() == Json::Number) d += (d.empty() ? "" : ", ") + shelf::bytes(i["size"].num());
        p.text({lx, at + 28.4, lw, 15.4}, d, 11, 400, c_.muted, ShelfPaint::Left);
        if (focus_ == id && keys_) p.stroke(b.in(-2), 9, 2, c_.accent, false);
        if (k + 1 < items().size()) p.fill({10, at + 52, w - 20, 1}, 0, c_.line);
      }
      at += k + 1 < items().size() ? 53 : 52;
    }
    p.unclip();
    tall_ = at + 10 + scroll_ - y;
    const double most = std::max(0.0, tall_ - main_.h);
    if (scroll_ > most + 0.01) { // fewer files, or less room: once more where it ends
      scroll_ = most;
      return draw(p, w, h);
    }
    if (most > 0) {
      const double th = std::max(28.0, main_.h * main_.h / tall_), ty = main_.y + (main_.h - th) * scroll_ / most;
      thumb_ = {w - 9, ty, 8, th};
      p.fill({w - 7, ty + 1, 5, th - 2}, 2.5, fade(c_.muted, over_ == kThumb || press_.id == kThumb ? 0.75 : 0.4));
    } else thumb_ = {};

    if (!sharing_) {
      const double tw = std::ceil(p.width(word("share"), 12, 400)), cw = tw + 42;
      const ShelfBox b{w - 10 - cw, h - 10 - 28.8, cw, 28.8};
      p.fill(b, 14.4, c_.chip);
      p.path(shelf::icon(shelf::Share), {b.x + 10, b.y + 6.4, 16, 16}, c_.muted);
      p.text({b.x + 32, b.y, tw + 1, 28.8}, word("share"), 12, 400, c_.muted, ShelfPaint::Left);
    }
    if (t > 0) {
      const ShelfBox b{10, h - 10 - full * t, w - 20, full * t};
      p.fill(b, std::min(12.0, b.h / 2), c_.chip);
      p.clip(b, std::min(12.0, b.h / 2));
      p.text({b.x + 12, b.y + 10, b.w - 24, 15.4}, hint_, 11, 400, c_.muted, ShelfPaint::Left);
      for (Target &g : targets_) {
        ShelfBox q = g.box;
        q.x += b.x, q.y += b.y, g.shown = q;
        const bool over = g.over && sharing_;
        if (over) q = {q.x - q.w * 0.02, q.y - q.h * 0.02, q.w * 1.04, q.h * 1.04};
        p.fill(q, 10, c_.bg);
        if (over || g.sent) p.stroke(q, 10, 1.5, g.sent ? hex(0x2fb36b) : c_.accent, false);
        const ShelfColour c = over ? c_.accent : g.kind == Target::Return ? c_.muted : c_.fg;
        const double k = over ? 1.04 : 1, iw = 26 * k;
        const ShelfPath &i = shelf::icon(g.icon);
        p.path(i, {q.x + (q.w - iw) / 2, q.y + 9.5 * k, iw, iw}, c);
        if (g.kind != Target::Return) p.text({q.x + 5.5, q.y + 39.5 * k, q.w - 11, 15.4 * k}, g.name, 11 * k, 400, c, ShelfPaint::Middle);
      }
      p.unclip();
    }
  }

  // ---- the pointer ----
  enum Did { Nothing, Move, Took }; // Move: the window goes with the pointer (the Mac's header)
  Did down(double x, double y, int clicks = 1) {
    keys_ = false;
    if (thumb_.h > 0 && x >= thumb_.x - 3 && main_.has(x, y)) return press_ = {kThumb, x, y, scroll_}, again(), Took;
    const int id = at(x, y);
    if (!id) return mac_ && y < 68 ? Move : Nothing;
    press_ = {id, x, y, 0};
    focus_ = id == kAll ? -1 : id;
    if (clicks == 2 && id >= 100) press_ = {}, tell("reveal", {{"item", idOf(id)}});
    again();
    return Took;
  }
  void move(double x, double y, bool held) {
    if (press_.id == kThumb && held) {
      const double most = std::max(0.0, tall_ - main_.h), room = main_.h - thumb_.h;
      if (room > 0) scroll_ = std::clamp(press_.scroll + (y - press_.y) * most / room, 0.0, most), again();
      return;
    }
    if (held && (press_.id >= 100 || press_.id == kAll) && std::hypot(x - press_.x, y - press_.y) > 4) {
      Json ids = Json::List{};
      if (press_.id == kAll) for (const Json &i : items()) ids.push(i["id"]);
      else ids.push(idOf(press_.id));
      press_ = {}, over_ = 0;
      dragIds_ = ids, own_ = true, until_ = clock() + 30000;
      tell("drag", {{"ids", ids}});
      return again();
    }
    const int id = thumb_.h > 0 && x >= thumb_.x - 3 && main_.has(x, y) ? int(kThumb) : at(x, y);
    if (id != over_) over_ = id, again();
  }
  void up(double x, double y) {
    const Press was = std::exchange(press_, {});
    if (was.id && was.id < kAll && at(x, y) == was.id) pressed(was.id);
    again();
  }
  void left() { if (over_) over_ = 0, again(); }
  void right(double x, double y) { if (const int id = at(x, y); id >= 100) tell("menu", {{"item", idOf(id)}}); }
  void wheel(double by) {
    const double was = scroll_;
    scroll_ = std::clamp(scroll_ + by, 0.0, std::max(0.0, tall_ - main_.h));
    if (scroll_ != was) again();
  }
  // What the pointer rests on is called, if it has no words of its own.
  std::string tip(double x, double y) const {
    const int id = at(x, y);
    return id == kClose ? word("close") : id == kRecent ? word(view() ? "back" : "recent") : "";
  }
  enum Hand { Arrow, Finger, Grab, Grabbing };
  Hand hand(double x, double y) const {
    const int id = at(x, y);
    return !id ? Arrow : id < kAll ? Finger : press_.id >= kAll ? Grabbing : Grab;
  }

  // ---- the keys ----
  enum Key { Tab, BackTab, Enter, Space, Delete, Escape, Paste, UpKey, DownKey, PageUp, PageDown, Home, End };
  bool key(Key k) {
    switch (k) {
    case Escape: return tell("close"), true;
    case Paste: return tell("paste"), true;
    case UpKey: return wheel(-40), true;
    case DownKey: return wheel(40), true;
    case PageUp: return wheel(-main_.h * 0.875), true;
    case PageDown: return wheel(main_.h * 0.875), true;
    case Home: return wheel(-1e9), true;
    case End: return wheel(1e9), true;
    case Tab:
    case BackTab: {
      std::vector<int> all; // as they are in the page
      if (!view() && !items().empty()) all.push_back(kClear);
      all.push_back(kRecent);
      if (!mac_) all.push_back(kClose);
      for (size_t n = 0; n < items().size(); n++) all.push_back(100 + int(n));
      const auto x = std::find(all.begin(), all.end(), focus_);
      const int n = int(all.size()), i = x == all.end() ? (k == Tab ? 0 : n - 1) : (int(x - all.begin()) + (k == Tab ? 1 : n - 1)) % n;
      focus_ = all[size_t(i)], keys_ = true;
      if (focus_ >= 100) { // into sight
        const double top = 4 + (items().size() > 1 ? 42.2 : 0) + 53.0 * (focus_ - 100);
        scroll_ = std::clamp(scroll_, top + 56 - main_.h, std::max(0.0, top - 4));
        scroll_ = std::clamp(scroll_, 0.0, std::max(0.0, tall_ - main_.h));
      }
      return again(), true;
    }
    case Enter:
      if (focus_ >= 100) return tell("reveal", {{"item", idOf(focus_)}}), true;
      [[fallthrough]];
    case Space: return focus_ > 0 && focus_ < kAll ? (pressed(focus_), true) : false;
    case Delete: return focus_ >= 100 && !view() ? (tell("remove", {{"ids", Json::List{idOf(focus_)}}}), true) : false;
    }
    return false;
  }

  // ---- a drag of files over it, from here or elsewhere. sx, sy: on the screen. files: it has some ----
  void dragOver(double x, double y, double sx, double sy) {
    const int64_t now = clock();
    if (!dragging_) dragging_ = true, again();
    if (footer_.has(x, y) && dragIds_.kind() == Json::Array && !devices().empty() && !sharing_) share(true);
    const bool moved = sx != lastX_ || sy != lastY_;
    Target *on = sharing_ ? target(x, y) : nullptr;
    for (Target &t : targets_) if (&t != on && t.over) t.over = false, dwell_ = 0, again();
    if (!on) return;
    if (!on->over) on->over = true, again();
    lastX_ = sx, lastY_ = sy;
    if (on->hold && !dwell_ && moved && now >= armed_) dwell_ = now + on->hold;
  }
  void dragLeave() {
    if (!dragging_) return;
    dragging_ = false, dwell_ = 0;
    for (Target &t : targets_) t.over = false;
    if (dragIds_.kind() == Json::Array && opened_.empty()) share(false);
    again();
  }
  void drop(double x, double y, const Json &paths) {
    dragging_ = false;
    Target *on = sharing_ ? target(x, y) : nullptr;
    dwell_ = 0;
    if (on) {
      on->over = false;
      if (!on->send) return endShare();
      tell("send", {{"device", on->device}, {"ids", dragIds_.kind() == Json::Array ? dragIds_ : Json(Json::List{})}, {"paths", paths}});
      on->sent = true, end_ = clock() + 700;
      return again();
    }
    const bool mine = dragIds_.kind() == Json::Array;
    endShare();
    if (!mine && !paths.list().empty()) tell("add", {{"paths", paths}}); // its own files stay where they are
  }
  // The drag that began here is over: what comes next is from elsewhere.
  void dragEnded() { if (std::exchange(own_, false) && dragIds_.kind() == Json::Array) until_ = std::min(until_, clock() + 750); }

  // ---- time: call tick() after wait() ms; -1: nothing to wait for ----
  int wait() const {
    int64_t at = 0;
    const auto next = [&at](int64_t t) { if (t && (!at || t < at)) at = t; };
    next(dwell_), next(end_), next(dragIds_.kind() == Json::Array ? until_ : 0);
    const int64_t now = clock();
    if (turned_ && now < turned_ + kTurn) return 15;
    return at ? int(std::clamp<int64_t>(at - now, 1, 60000)) : turned_ ? 1 : -1;
  }
  void tick() {
    const int64_t now = clock();
    if (turned_) {
      if (now >= turned_ + kTurn) turned_ = 0;
      again();
    }
    if (dwell_ && now >= dwell_) {
      dwell_ = 0;
      for (const Target &t : targets_) if (t.over) { held(Target(t)); break; }
    }
    if ((end_ && now >= end_) || (dragIds_.kind() == Json::Array && until_ && now >= until_)) endShare();
  }

  // What a screen reader is told, and tests: every place with something in it.
  struct Part { std::string name; ShelfBox box; };
  std::vector<Part> parts() const {
    std::vector<Part> l;
    for (const Spot &s : spots_) l.push_back({s.id == kClose ? word("close") : s.id == kRecent ? word(view() ? "back" : "recent") : s.id == kClear ? word("clear") : s.id == kAll ? word("all") : items()[size_t(s.id - 100)]["name"].s(), s.box});
    if (sharing_) for (const Target &t : targets_) l.push_back({t.name, t.shown});
    l.push_back({word("share"), footer_});
    return l;
  }

private:
  enum { kClear = 1, kRecent, kClose, kAll, kThumb };
  static constexpr int kTurn = 220;
  struct Spot { int id; ShelfBox box; };
  struct Press { int id = 0; double x = 0, y = 0, scroll = 0; };
  struct Look { ShelfColour fg, muted, bg, line, chip, hover, accent; };
  struct Target {
    enum Kind { Device, Downloads, ToPortal, Return } kind = Device;
    std::string device, name;
    shelf::Icon icon = shelf::Computer;
    ShelfBox box, shown; // in the panel; in the window
    int hold = 0;
    bool send = false, over = false, sent = false;
  };

  static ShelfColour hex(unsigned v) { return {(v >> 16 & 255) / 255.0, (v >> 8 & 255) / 255.0, (v & 255) / 255.0, 1}; }
  static ShelfColour fade(ShelfColour c, double a) { return c.a = a, c; }
  static ShelfBox middle(const ShelfBox &b, double s) { return {b.x + (b.w - s) / 2, b.y + (b.h - s) / 2, s, s}; }
  const std::string &word(const char *k) const { return state_["s"][k].s(); }
  const Json::List &items() const { return state_["items"].list(); }
  const Json::List &devices() const { return state_["devices"].list(); }
  bool view() const { return state_["view"].is("recent"); }
  const std::string &idOf(int id) const { return items()[size_t(id - 100)]["id"].s(); }
  void again() const { if (redraw) redraw(); }
  void tell(const char *what, Json m = Json{{"do", ""}}) const { m.set("do", what), say ? say(std::move(m)) : void(); }

  int at(double x, double y) const {
    for (const Spot &s : spots_) if (s.box.has(x, y) && (s.id < kAll || main_.has(x, y)) && (s.id < 100 || size_t(s.id - 100) < items().size())) return s.id;
    return 0;
  }
  void pressed(int id) {
    if (id == kClose) tell("close");
    else if (id == kRecent) tell("view", {{"view", view() ? "shelf" : "recent"}});
    else if (id == kClear) tell("clear");
  }

  // ---- the share corner ----
  // Files dragged from the shelf into it open the devices connected. Holding on a device opens what it can take: its Downloads (drop)
  // and a Portal (hold: the pointer goes there with the files still held, dropped where they're let go). A hold starts only once the
  // pointer has moved onto a target after it was drawn: what lands under a still pointer when the choices open doesn't fire by itself.
  Target *target(double x, double y) {
    for (Target &t : targets_) if (t.shown.w > 0 && t.shown.has(x, y)) return &t;
    return nullptr;
  }
  void share(bool on) {
    if (sharing_ == on) return;
    sharing_ = on;
    turned_ = calm ? 0 : std::max<int64_t>(1, clock());
    again();
  }
  double open() const { // how far the panel is
    double t = turned_ ? std::clamp(double(clock() - turned_) / kTurn, 0.0, 1.0) : 1;
    t = t * t * (3 - 2 * t);
    return sharing_ ? t : turned_ ? 1 - t : 0;
  }
  void endShare() {
    dragIds_ = Json(), opened_.clear(), dwell_ = end_ = until_ = 0, own_ = false;
    share(false), paintDevices(), again();
  }
  void held(const Target &t) {
    if (t.kind == Target::Device) opened_ = t.device, paintDevices(), again();
    else if (t.kind == Target::Return) opened_.clear(), paintDevices(), again();
    else if (t.kind == Target::ToPortal) {
      const Json ids = dragIds_.kind() == Json::Array ? dragIds_ : Json(Json::List{});
      endShare(), tell("portal", {{"device", t.device}, {"ids", ids}});
    }
  }
  void paintDevices() {
    armed_ = clock() + 250, dwell_ = 0;
    targets_.clear();
    if (!opened_.empty()) {
      const Json *d = nullptr;
      for (const Json &x : devices()) if (x["id"].s() == opened_) d = &x;
      if (!d) return opened_.clear(), paintDevices();
      hint_ = (*d)["name"].s();
      const auto add = [&](Target::Kind k, shelf::Icon i, const char *name, int hold, bool send) {
        Target t;
        t.kind = k, t.device = opened_, t.name = word(name), t.icon = i, t.hold = hold, t.send = send;
        targets_.push_back(t);
      };
      add(Target::Downloads, shelf::Down, "downloads", 0, true);
      if ((*d)["portal"].yes()) add(Target::ToPortal, shelf::Portal, "portal", 500, false);
      add(Target::Return, shelf::Back, "devicesBack", 450, false); // last: Downloads takes the device's place
      return;
    }
    hint_ = word(devices().empty() ? "noDevices" : "shareHint");
    for (const Json &d : devices()) {
      Target t;
      t.device = d["id"].s(), t.name = d["name"].s(), t.icon = d["os"].is("android") || d["os"].is("ios") ? shelf::Phone : shelf::Computer;
      t.hold = 650, t.send = true; // let go at once: its Downloads
      targets_.push_back(t);
    }
  }
  // Where the devices are in it; how high it is.
  double panel(ShelfPaint &, double w) {
    double x = 10, y = 33.4;
    for (Target &t : targets_) {
      const double tw = t.kind == Target::Device ? 72 : t.kind == Target::Return ? 40 : 76;
      if (x > 10 && x + tw > w - 10 + 0.01) x = 10, y += 72.4;
      t.box = {x, y, tw, 64.4}, x += tw + 8;
    }
    return std::min(200.0, y + (targets_.empty() ? 0 : 64.4) + 12);
  }

  const bool mac_;
  Json state_;
  Look c_;
  double w_ = 0, h_ = 0, scroll_ = 0, tall_ = 0;
  ShelfBox main_, footer_, thumb_;
  std::vector<Spot> spots_;
  int over_ = 0, focus_ = -1;
  bool keys_ = false; // the last thing was a key: show what has it
  Press press_;
  Json dragIds_;        // what's dragged from here
  bool own_ = false;    // … by a drag still going on
  bool dragging_ = false, sharing_ = false;
  std::string opened_, hint_;
  std::vector<Target> targets_;
  double lastX_ = -1e9, lastY_ = -1e9;
  int64_t until_ = 0, dwell_ = 0, armed_ = 0, end_ = 0, turned_ = 0;
};

} // namespace td
