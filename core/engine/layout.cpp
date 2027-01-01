// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "layout.h"
#include <limits>
#include <set>

#ifdef __clang__ // JavaScript rounds after every step: a multiplication and an addition in one (Apple's processors) end in another digit
#pragma STDC FP_CONTRACT OFF
#endif

namespace td {

const char *const kSides[4] = {"left", "right", "top", "bottom"};

Side sideOf(const Json &v) {
  for (int s = 0; s < 4; s++) if (v.is(kSides[s])) return Side(s);
  return NoSide;
}

Ids sorted(Ids ids) {
  std::stable_sort(ids.begin(), ids.end(), js::before);
  return ids;
}

namespace {

constexpr Side kEach[] = {Left, Right, Top, Bottom};
bool in(const Ids &l, const std::string &id) { return std::find(l.begin(), l.end(), id) != l.end(); }
double rounded(double v) { // Math.round
  const double f = std::floor(v);
  return v - f >= 0.5 ? f + 1 : f;
}
double hypot2(double a, double b) { // Math.hypot as V8 does it: the last digit decides between two places as far
  a = std::fabs(a), b = std::fabs(b);
  const double most = std::max(a, b);
  if (most == 0) return 0;
  double sum = 0, off = 0;
  for (const double v : {a / most, b / most}) {
    const double s = v * v - off, to = sum + s;
    off = (to - sum) - s, sum = to;
  }
  return std::sqrt(sum) * most;
}
size_t units(const std::string &s) { // .length
  size_t n = 0;
  for (const char c : s) n += (uint8_t(c) & 0xc0) != 0x80 ? uint8_t(c) >= 0xf0 ? 2 : 1 : 0;
  return n;
}
bool validId(const std::string &id) { return !id.empty() && units(id) <= 64; }

} // namespace

Displays displaysOf(const Json &v) {
  Displays o;
  for (const auto &[id, list] : v.map()) {
    if (list.kind() != Json::Array) continue;
    auto &to = o[id];
    for (const Json &d : list.list()) to.push_back({d["id"].s(), d["x"].num(), d["y"].num(), d["w"].num(), d["h"].num()});
  }
  return o;
}

// ---- layout-world.js ----
namespace world {
namespace {

constexpr double kLimit = 200000;
constexpr size_t kMaxDevices = 10;
constexpr double kMinTouch = 40;
using Mons = std::vector<Monitor>;
using MineAt = std::function<Mons(Place)>;

bool vertical(Side s) { return s == Left || s == Right; }
bool isPos(double v) { return std::isfinite(v) && std::fabs(v) <= kLimit; }
bool isPos(const Json &v) { return v.kind() == Json::Number && isPos(v.num()); }

template <class T> std::optional<Box> bounds(const std::vector<T> &l) {
  if (l.empty()) return {};
  double x0 = l[0].x, y0 = l[0].y, x1 = l[0].x + l[0].w, y1 = l[0].y + l[0].h;
  for (const T &d : l) x0 = std::min(x0, d.x), y0 = std::min(y0, d.y), x1 = std::max(x1, d.x + d.w), y1 = std::max(y1, d.y + d.h);
  return Box{x0, y0, x1 - x0, y1 - y0};
}

std::vector<Display> own(const Displays &displays, const std::string &id) {
  std::vector<Display> o;
  if (const auto *l = displays.find(id)) for (const Display &d : *l) if (d.w > 0 && d.h > 0) o.push_back(d);
  return o;
}
std::vector<Display> screensOf(const Displays &displays, const std::string &id, bool phone) {
  std::vector<Display> l = own(displays, id);
  if (l.empty()) l.push_back(phone ? Display{"screen", 0, 0, 412, 915} : Display{"screen", 0, 0, 1920, 1080});
  return l;
}

using Span = std::pair<double, double>;
Span along(const Box &m, Side s) { return vertical(s) ? Span(m.y, m.y + m.h) : Span(m.x, m.x + m.w); }
double edgeAt(const Box &m, Side s) { return s == Right ? m.x + m.w : s == Left ? m.x : s == Bottom ? m.y + m.h : m.y; }
double ahead(const Box &c, Side s, double e) { return s == Right ? c.x - e : s == Left ? e - (c.x + c.w) : s == Bottom ? c.y - e : e - (c.y + c.h); }

std::vector<Span> subtract(Span all, const std::vector<Span> &cuts) {
  std::vector<Span> pieces{all};
  for (const auto &[c, d] : cuts) {
    std::vector<Span> next;
    for (const auto &[p, q] : pieces) {
      if (d <= p || c >= q) {
        next.push_back({p, q});
        continue;
      }
      if (c > p) next.push_back({p, c});
      if (d < q) next.push_back({d, q});
    }
    pieces = std::move(next);
  }
  pieces.erase(std::remove_if(pieces.begin(), pieces.end(), [](const Span &s) { return !(s.second - s.first >= 1); }), pieces.end());
  return pieces;
}

double overH(const Box &a, const Box &b) { return std::min(a.y + a.h, b.y + b.h) - std::max(a.y, b.y); }
double overW(const Box &a, const Box &b) { return std::min(a.x + a.w, b.x + b.w) - std::max(a.x, b.x); }
bool overlap(const Box &a, const Box &b) { return overW(a, b) > 0.5 && overH(a, b) > 0.5; }
bool sideBySide(const Box &m, const Box &o) { return overH(m, o) >= 1 && (std::fabs(m.x + m.w - o.x) < 1 || std::fabs(o.x + o.w - m.x) < 1); }
bool stacked(const Box &m, const Box &o) { return overW(m, o) >= 1 && (std::fabs(m.y + m.h - o.y) < 1 || std::fabs(o.y + o.h - m.y) < 1); }
bool touches(const Box &m, const Box &o) { return sideBySide(m, o) || stacked(m, o); }
double shared(const Box &m, const Box &o) { return sideBySide(m, o) ? overH(m, o) : stacked(m, o) ? overW(m, o) : 0; }
bool anyOverlap(const Mons &a, const Mons &b) {
  return std::any_of(a.begin(), a.end(), [&](const Box &m) { return std::any_of(b.begin(), b.end(), [&](const Box &o) { return overlap(m, o); }); });
}
bool anyTouch(const Mons &a, const Mons &b) {
  return std::any_of(a.begin(), a.end(), [&](const Box &m) { return std::any_of(b.begin(), b.end(), [&](const Box &o) { return touches(m, o); }); });
}
Mons moved(Mons l, double dx, double dy) {
  for (Monitor &m : l) m.x += dx, m.y += dy;
  return l;
}

std::optional<std::pair<double, double>> spanOf(const World &w, const Map &m, const std::string &id, Side side) { // start, length
  const auto b = bounds(placed(w, m.displays, {id}, m.phone));
  if (!b) return {};
  return vertical(side) ? std::make_pair(b->y, b->h) : std::make_pair(b->x, b->w);
}
double off(double a, const Stretch &x) { return a < x.from ? x.from - a : a > x.to ? a - x.to : 0; }
const Stretch &nearest(const std::vector<Stretch> &l, double a) {
  const Stretch *best = &l[0];
  for (const Stretch &x : l) if (off(a, x) < off(a, *best)) best = &x;
  return *best;
}
double part(double v) { return std::min(1.0, std::max(0.0, v)); }
std::string fixed4(double v) { // toFixed(4) of 0 to 1: halves go up, where printf has them go to the even one
  char b[24];
  const double n = v * 32; // the only halves there are: odd 32nds
  if (n == std::floor(n) && std::fmod(n, 2) == 1) v = (std::floor(v * 10000) + 1) / 10000;
  snprintf(b, sizeof b, "%.4f", v);
  for (char &c : b) if (c == ',') c = '.'; // where people write it so
  return b;
}

Place fit(const Mons &others, const MineAt &mineAt, Place start, double snap) {
  Place at{rounded(start.x), rounded(start.y), {}};
  if (others.empty()) return at;
  for (int round = 0; round < 8; round++) { // 1. off the others
    std::optional<std::pair<Place, double>> best;
    for (const Monitor &m : mineAt(at)) {
      for (const Monitor &o : others) {
        if (!overlap(m, o)) continue;
        const Span ways[] = {{o.x - (m.x + m.w), 0}, {o.x + o.w - m.x, 0}, {0, o.y - (m.y + m.h)}, {0, o.y + o.h - m.y}};
        for (const auto &[dx, dy] : ways) {
          const Place p{at.x + dx, at.y + dy, {}};
          int bad = 0;
          for (const Monitor &mm : mineAt(p)) bad += anyOverlap({mm}, others);
          const double cost = std::fabs(dx) + std::fabs(dy) + bad * 1e6;
          if (!best || cost < best->second) best = {p, cost};
        }
      }
    }
    if (!best) break;
    at = best->first;
  }
  const auto touching = [&](const Place &p) { return anyTouch(mineAt(p), others); };
  const auto clear = [&](const Place &p) { return !anyOverlap(mineAt(p), others); };
  if (!touching(at)) { // 2. touching one
    std::optional<std::pair<Place, double>> best;
    for (const Monitor &m : mineAt(at)) {
      for (const Monitor &o : others) {
        const auto need = [](double len, double other) { return std::min(kMinTouch, std::min(len, other)); };
        const double nh = need(m.h, o.h), nw = need(m.w, o.w);
        const double slideY = overH(m, o) >= nh ? 0 : m.y + m.h / 2 < o.y + o.h / 2 ? o.y + nh - (m.y + m.h) : o.y + o.h - nh - m.y;
        const double slideX = overW(m, o) >= nw ? 0 : m.x + m.w / 2 < o.x + o.w / 2 ? o.x + nw - (m.x + m.w) : o.x + o.w - nw - m.x;
        const Span ways[] = {{o.x - (m.x + m.w), slideY}, {o.x + o.w - m.x, slideY}, {slideX, o.y - (m.y + m.h)}, {slideX, o.y + o.h - m.y}};
        for (const auto &[dx, dy] : ways) {
          const Place p{at.x + dx, at.y + dy, {}};
          if (!clear(p) || !touching(p)) continue;
          const double cost = hypot2(dx, dy);
          if (!best || cost < best->second) best = {p, cost};
        }
      }
    }
    if (best) at = best->first;
  }
  const Box mb = *bounds(mineAt(at)); // 3. lined up
  std::vector<double> px, py;
  for (const Monitor &o : others) {
    const Span xs[] = {{0, 0}, {mb.w, o.w}, {mb.w / 2, o.w / 2}}, ys[] = {{0, 0}, {mb.h, o.h}, {mb.h / 2, o.h / 2}};
    for (const auto &[mine, theirs] : xs) px.push_back(o.x + theirs - mine - mb.x + at.x);
    for (const auto &[mine, theirs] : ys) py.push_back(o.y + theirs - mine - mb.y + at.y);
  }
  for (double Place::*axis : {&Place::x, &Place::y}) {
    std::optional<double> pick;
    for (const double v : axis == &Place::x ? px : py) {
      if (std::fabs(v - at.*axis) > snap) continue;
      Place p = at;
      p.*axis = rounded(v);
      if (!clear(p) || !touching(p)) continue;
      if (!pick || std::fabs(v - at.*axis) < std::fabs(*pick - at.*axis)) pick = p.*axis;
    }
    if (pick) at.*axis = *pick;
  }
  return {rounded(at.x), rounded(at.y), {}};
}

std::optional<Place> dock(const Mons &others, const Mons &base) {
  std::optional<std::pair<Place, double>> best;
  for (const Monitor &g : base) {
    for (const Monitor &m : others) {
      for (const Side side : kEach) {
        const bool v = vertical(side);
        const double across = side == Right ? m.x + m.w - g.x : side == Left ? m.x - (g.x + g.w) : side == Bottom ? m.y + m.h - g.y : m.y - (g.y + g.h);
        const double g0 = v ? g.y : g.x, gl = v ? g.h : g.w, m0 = v ? m.y : m.x, ml = v ? m.h : m.w;
        const double t = std::min(kMinTouch, std::min(gl, ml));
        for (const double a : {m0 - g0, m0 + ml - gl - g0, m0 + (ml - gl) / 2 - g0, std::max(m0 - gl + t, std::min(m0 + ml - t, g0)) - g0}) {
          const Place d = v ? Place{across, rounded(a), {}} : Place{rounded(a), across, {}};
          const Mons to = moved(base, d.x, d.y);
          if (anyOverlap(to, others)) continue;
          double contact = 0, need = 0;
          for (const Monitor &b : to) {
            for (const Monitor &o : others) {
              if (const double c = shared(b, o); c != 0) contact += c, need = std::max(need, std::min(v ? b.h : b.w, v ? o.h : o.w) / 2);
            }
          }
          if (contact == 0) continue;
          const double cost = hypot2(d.x, d.y) + 4 * std::max(0.0, need - contact);
          if (!best || cost < best->second) best = {d, cost};
        }
      }
    }
  }
  if (!best) return {};
  return best->first;
}

} // namespace

World normalize(const Json &v) {
  World o;
  Ids ids;
  for (const auto &x : v.map()) ids.push_back(x.first);
  for (const std::string &id : sorted(std::move(ids))) {
    const Json &p = v[id];
    if (!validId(id) || !isPos(p["x"]) || !isPos(p["y"])) continue;
    if (o.size() >= kMaxDevices) break;
    Place &to = o[id];
    to.x = rounded(p["x"].num()), to.y = rounded(p["y"].num());
    if (isPos(p["ox"]) && isPos(p["oy"])) to.origin = {rounded(p["ox"].num()), rounded(p["oy"].num())};
  }
  return o;
}
World normalize(const World &w) {
  World o;
  for (const std::string &id : sorted(w.keys())) {
    const Place &p = w.at(id);
    if (!validId(id) || !isPos(p.x) || !isPos(p.y)) continue;
    if (o.size() >= kMaxDevices) break;
    Place &to = o[id];
    to.x = rounded(p.x), to.y = rounded(p.y);
    if (p.origin && isPos(p.origin->first) && isPos(p.origin->second)) to.origin = {rounded(p.origin->first), rounded(p.origin->second)};
  }
  return o;
}
Json json(const World &w) {
  Json o = kNone;
  for (const auto &[id, p] : w) {
    Json x{{"x", p.x}, {"y", p.y}};
    if (p.origin) x.set("ox", p.origin->first), x.set("oy", p.origin->second);
    o.set(id, std::move(x));
  }
  return o;
}

World anchor(const World &w, const Displays &d) {
  World o;
  for (const auto &[id, p] : normalize(w)) {
    const auto b = p.origin ? bounds(own(d, id)) : std::nullopt;
    o[id] = b ? Place{p.x + (b->x - p.origin->first), p.y + (b->y - p.origin->second), {}} : Place{p.x, p.y, {}};
  }
  return o;
}
World pin(const World &w, const Displays &d) {
  World o;
  for (const auto &[id, p] : normalize(w)) {
    Place &to = o[id];
    to.x = p.x, to.y = p.y;
    if (const auto b = bounds(own(d, id))) to.origin = {rounded(b->x), rounded(b->y)};
  }
  return o;
}

Mons placed(const World &w, const Displays &displays, const Ids &ids, const IdIs &phone) {
  Mons o;
  for (const std::string &dev : ids) {
    const Place *at = w.find(dev);
    if (!at) continue;
    const auto list = screensOf(displays, dev, phone(dev));
    const Box b = *bounds(list);
    for (const Display &d : list) {
      Monitor m;
      m.x = at->x + d.x - b.x, m.y = at->y + d.y - b.y, m.w = d.w, m.h = d.h, m.dev = dev, m.id = d.id;
      o.push_back(std::move(m));
    }
  }
  return o;
}

World fromCells(const ById<Cell> &cells, const Displays &d, const IdIs &phone) {
  ById<Box> size;
  std::set<double> rows;
  for (const auto &[id, c] : cells) size[id] = *bounds(screensOf(d, id, phone(id))), rows.insert(c.y);
  const std::vector<double> ys(rows.begin(), rows.end());
  World o;
  double top = 0;
  for (size_t ri = 0; ri < ys.size(); ri++) {
    Ids row;
    for (const auto &[id, c] : cells) if (c.y == ys[ri]) row.push_back(id);
    std::stable_sort(row.begin(), row.end(), [&](const auto &a, const auto &b) { return cells.at(a).x < cells.at(b).x; });
    double h = 0;
    for (const std::string &id : row) h = std::max(h, size.at(id).h);
    std::optional<double> right;
    for (const std::string &id : row) {
      const Place *above = nullptr;
      if (ri > 0) for (const auto &[k, c] : cells) if (c.y == ys[ri - 1] && c.x == cells.at(id).x) {
        above = o.find(k);
        break;
      }
      const double x = right ? *right : above ? above->x : 0, high = size.at(id).h;
      const double y = ri == 0 && ys.size() > 1 ? top + h - high : ri == 0 ? top + rounded((h - high) / 2) : top;
      o[id] = {rounded(x), rounded(y), {}};
      right = x + size.at(id).w;
    }
    top += h;
  }
  return o;
}

World complete(const World &w, const ById<Cell> &cells, const Displays &d, const Ids &ids, const IdIs &phone) {
  const World stored = normalize(w);
  World o;
  for (const std::string &id : ids) if (const Place *p = stored.find(id)) o[id] = *p;
  if (o.empty()) {
    ById<Cell> sub;
    for (const std::string &id : ids) if (const Cell *c = cells.find(id)) sub[id] = *c;
    o = fromCells(sub, d, phone);
  }
  for (const std::string &id : sorted(ids)) {
    if (o.has(id)) continue;
    const auto b = bounds(placed(o, d, o.keys(), phone));
    o[id] = b ? Place{b->x + b->w, b->y, {}} : Place{};
  }
  return o;
}

Stretches stretches(const World &w, const Map &map, const std::string &self) {
  Mons mine, others;
  for (Monitor &m : placed(w, map.displays, map.ids, map.phone)) (m.dev == self ? mine : others).push_back(std::move(m));
  const bool allMine = in(map.rules.whole, self);
  Stretches o;
  struct Found : Stretch {
    size_t mon = 0;
    const Monitor *other = nullptr;
  };
  for (const Side side : kEach) {
    std::vector<Found> res;
    for (size_t n = 0; n < mine.size(); n++) {
      const Monitor &m = mine[n];
      const double e = edgeAt(m, side);
      std::vector<Span> inner; // our own monitors beyond this edge
      for (size_t k = 0; k < mine.size(); k++) if (k != n && std::fabs(ahead(mine[k], side, e)) < 1) inner.push_back(along(mine[k], side));
      for (const auto &[a, b] : subtract(along(m, side), inner)) {
        std::vector<const Monitor *> cands;
        std::set<double> cuts{a, b};
        for (const Monitor &c : others) {
          const auto [from, to] = along(c, side);
          if (!(ahead(c, side, e) > -1) || !(std::min(b, to) - std::max(a, from) >= 1)) continue;
          cands.push_back(&c);
          for (const double v : {from, to}) if (v > a && v < b) cuts.insert(v);
        }
        if (cands.empty()) continue;
        const std::vector<double> marks(cuts.begin(), cuts.end());
        for (size_t i = 0; i + 1 < marks.size(); i++) {
          const double p = marks[i], q = marks[i + 1];
          double front = e; // out from the edge: the front goes to the far side of what's away
          const Monitor *best = nullptr, *stop = nullptr;
          for (size_t step = 0; step < kMaxDevices * 8 && !best; step++) {
            const Monitor *pc = nullptr;
            bool any = false;
            double next = front;
            for (const Monitor *c : cands) {
              const auto [from, to] = along(*c, side);
              if (!(from <= p && to >= q) || !(std::fabs(ahead(*c, side, front)) < 1)) continue;
              any = true;
              if (map.present(c->dev) && (!best || js::before(c->dev, best->dev))) best = c;
              if (!map.phone(c->dev) && (!pc || js::before(c->dev, pc->dev))) pc = c;
              if (const double away = edgeAt(*c, side); std::fabs(away - e) > std::fabs(next - e)) next = away;
            }
            if (!any || best) break;
            if (pc && !stop) stop = pc;
            if (!map.rules.skip || next == front) break;
            front = next;
          }
          if (!best) {
            if (!stop) continue;
            Blocked *last = o.blocked.empty() ? nullptr : &o.blocked.back();
            if (last && last->side == side && last->dev == stop->dev && last->at == e && std::fabs(last->to - p) < 1) last->to = q;
            else o.blocked.push_back({side, p, q, e, stop->dev});
            continue;
          }
          Found *last = res.empty() ? nullptr : &res.back();
          if (last && last->dev == best->dev && last->display == best->id && last->at == e && std::fabs(last->to - p) < 1) {
            last->to = q;
            continue;
          }
          Found f;
          f.from = p, f.to = q, f.at = e, f.dev = best->dev, f.display = best->id, f.gap = std::fabs(front - e), f.mon = n, f.other = best;
          res.push_back(std::move(f));
        }
      }
    }
    // The whole edge (#376): a monitor whose edge leads to one device only, onto that one's full side.
    std::vector<size_t> mons;
    for (const Found &x : res) if (std::find(mons.begin(), mons.end(), x.mon) == mons.end()) mons.push_back(x.mon);
    for (const size_t n : mons) {
      std::vector<Found> list;
      for (const Found &x : res) if (x.mon == n) list.push_back(x);
      const Found f = list[0];
      if (!std::all_of(list.begin(), list.end(), [&](const Found &x) { return x.dev == f.dev && x.display == f.display; })) continue;
      const bool theirs = in(map.rules.whole, f.dev);
      if (!theirs && !allMine) continue;
      const auto [mf, mt] = along(mine[n], side);
      const double at = edgeAt(mine[n], side), low = mf, high = mt;
      if (std::any_of(o.blocked.begin(), o.blocked.end(), [&](const Blocked &b) { return b.side == side && b.at == at && b.to > low && b.from < high; })) continue;
      Found full = f;
      full.from = mf, full.to = mt, full.whole = true, full.mon = SIZE_MAX;
      std::tie(full.tf, full.tt) = along(*f.other, opposite(side));
      if (!theirs) {
        full.from = f.from, full.to = f.to;
        for (const Found &x : list) full.from = std::min(full.from, x.from), full.to = std::max(full.to, x.to);
      }
      res.erase(std::remove_if(res.begin(), res.end(), [&](const Found &x) { return x.mon == n; }), res.end());
      res.push_back(std::move(full));
    }
    for (const Found &x : res) if (x.to - x.from >= 8) o.side[side].push_back(x);
    std::stable_sort(o.side[side].begin(), o.side[side].end(), [](const Stretch &a, const Stretch &b) { return a.from < b.from; });
  }
  o.blocked.erase(std::remove_if(o.blocked.begin(), o.blocked.end(), [](const Blocked &b) { return !(b.to - b.from >= 8); }), o.blocked.end());
  return o;
}

std::string zonesText(const World &w, const Map &m, const std::string &self, const Stretches &st) {
  std::string o;
  for (const Side side : kEach) {
    const auto s = spanOf(w, m, self, side);
    if (!s) continue;
    const auto f = [&](double v) { return part((v - s->first) / std::max(1.0, s->second)); };
    std::vector<Span> merged;
    for (const Stretch &x : st.side[side]) {
      const Span z(f(x.from), f(x.to));
      if (!merged.empty() && z.first <= merged.back().second + 1e-6) merged.back().second = std::max(merged.back().second, z.second);
      else merged.push_back(z);
    }
    for (const auto &[a, b] : merged) o += (o.empty() ? "" : ",") + std::string(kSides[side]) + ":" + fixed4(a) + "-" + fixed4(b);
  }
  return o.empty() ? "none" : o;
}

std::optional<Crossed> cross(const World &w, const Map &m, const std::string &from, Side side, double offset) {
  if (side == NoSide) return {};
  const auto st = stretches(w, m, from).side[side];
  const auto s = spanOf(w, m, from, side);
  if (st.empty() || !s) return {};
  const double a = s->first + part(std::isnan(offset) ? 0 : offset) * s->second;
  const Stretch &best = nearest(st, a);
  double p = std::min(best.to - 0.5, std::max(best.from + 0.5, a));
  if (best.whole) p = best.tf + ((p - best.from) / std::max(1.0, best.to - best.from)) * (best.tt - best.tf);
  const auto t = spanOf(w, m, best.dev, opposite(side));
  if (!t) return {};
  return Crossed{best.dev, part((p - t->first) / std::max(1.0, t->second))};
}

double land(const World &w, const Map &m, const std::string &id, Side side, double offset, const std::string &dev) {
  if (side == NoSide || !std::isfinite(offset)) return offset;
  std::vector<Stretch> st;
  for (Stretch &x : stretches(w, m, id).side[side]) if (x.dev == dev) st.push_back(std::move(x));
  const auto s = st.empty() ? std::nullopt : spanOf(w, m, id, side);
  if (!s) return offset;
  const double a = s->first + part(offset) * s->second;
  const Stretch &best = nearest(st, a);
  if (off(a, best) == 0) return offset;
  const double p = std::min(best.to - 0.5, std::max(best.from + 0.5, a));
  return part((p - s->first) / std::max(1.0, s->second));
}

Place drop(const World &w, const Map &m, const std::string &id, double x, double y, double snap) {
  Ids rest;
  for (const std::string &k : m.ids) if (k != id && w.has(k)) rest.push_back(k);
  if (m.phone(id)) {
    World sub;
    for (const std::string &k : rest) sub[k] = w.at(k);
    return leaf(sub, m.displays, id, {x, y, {}}, m.phone);
  }
  const auto mineAt = [&](Place p) {
    World one;
    one[id] = p;
    return placed(one, m.displays, {id}, m.phone);
  };
  return fit(placed(w, m.displays, rest, m.phone), mineAt, {x, y, {}}, snap);
}

std::vector<Ids> groupsOf(const World &w, const Displays &d, const Ids &ids, const IdIs &phone) {
  const Mons mons = placed(w, d, ids, phone);
  ById<std::string> up;
  const auto find = [&](std::string k) {
    while (up.at(k) != k) k = up.at(k);
    return k;
  };
  for (const std::string &id : ids) if (w.has(id)) up[id] = id;
  for (size_t i = 0; i < mons.size(); i++) {
    for (size_t j = i + 1; j < mons.size(); j++) {
      if (mons[i].dev == mons[j].dev || !touches(mons[i], mons[j])) continue;
      const std::string a = find(mons[i].dev), b = find(mons[j].dev);
      up[a] = b;
    }
  }
  ById<Ids> by;
  for (const std::string &id : sorted(up.keys())) by[find(id)].push_back(id);
  std::vector<Ids> o;
  for (const auto &x : by) o.push_back(x.second);
  return o;
}

Place leaf(const World &w, const Displays &d, const std::string &id, Place want, const IdIs &phone) {
  const Mons others = placed(w, d, w.keys(), phone);
  const Place at{rounded(want.x), rounded(want.y), {}};
  const auto mineAt = [&](Place p) {
    World one;
    one[id] = p;
    return placed(one, d, {id}, phone);
  };
  const Box mb = *bounds(mineAt({}));
  std::optional<std::pair<Place, double>> best;
  for (const Monitor &m : others) {
    if (phone(m.dev)) continue;
    for (const Side side : kEach) {
      const bool v = vertical(side);
      const double len = v ? mb.h : mb.w, mlen = v ? m.h : m.w, m0 = v ? m.y : m.x, w0 = v ? at.y : at.x;
      const double t = std::min(kMinTouch, std::min(len, mlen)), lo = m0 - len + t, hi = m0 + mlen - t;
      const double across = side == Right ? m.x + m.w : side == Left ? m.x - mb.w : side == Bottom ? m.y + m.h : m.y - mb.h;
      for (const double a : {std::max(lo, std::min(hi, w0)), m0, m0 + mlen - len, m0 + (mlen - len) / 2}) {
        if (!(a >= lo - 0.5 && a <= hi + 0.5)) continue;
        const Place p = v ? Place{across, rounded(a), {}} : Place{rounded(a), across, {}};
        const Mons mine = mineAt(p);
        if (anyOverlap(mine, others)) continue;
        bool only = true, it = false; // that computer, and nothing else
        double contact = 0;
        for (const Monitor &mm : mine) {
          for (const Monitor &o : others) {
            if (touches(mm, o)) (o.dev == m.dev ? it : only) = o.dev == m.dev;
            contact += shared(mm, o);
          }
        }
        if (!only || !it) continue;
        const double cost = hypot2(p.x - at.x, p.y - at.y) + 4 * std::max(0.0, std::min(len, mlen) / 2 - contact);
        if (!best || cost < best->second) best = {p, cost};
      }
    }
  }
  return best ? best->first : at;
}

World settle(const World &w, const Displays &d, const Ids &ids, const IdIs &phone, const std::string &keep) {
  Ids order, phones;
  for (const std::string &id : sorted(ids)) if (w.has(id)) (phone(id) ? phones : order).push_back(id);
  const auto first = [&](Ids &l) {
    if (const auto x = std::find(l.begin(), l.end(), keep); !keep.empty() && x != l.end()) std::rotate(l.begin(), x, x + 1);
  };
  first(order), first(phones);
  World o;
  for (const std::string &id : order) {
    const Mons others = placed(o, d, o.keys(), phone);
    const auto mineAt = [&](Place p) {
      World one;
      one[id] = p;
      return placed(one, d, {id}, phone);
    };
    const Place at{w.at(id).x, w.at(id).y, {}};
    o[id] = anyOverlap(mineAt(at), others) ? fit(others, mineAt, at, 0) : at;
  }
  for (size_t round = 0; round < 2 * kMaxDevices; round++) {
    std::vector<Ids> groups = groupsOf(o, d, order, phone);
    if (groups.size() < 2) break;
    std::stable_sort(groups.begin(), groups.end(), [&](const Ids &a, const Ids &b) {
      if (!keep.empty() && in(a, keep) != in(b, keep)) return in(a, keep);
      return a.size() != b.size() ? a.size() > b.size() : js::before(a[0], b[0]);
    });
    const Box main = *bounds(placed(o, d, groups[0], phone));
    const Ids *g = nullptr;
    double closest = 0;
    for (size_t k = 1; k < groups.size(); k++) {
      const Box b = *bounds(placed(o, d, groups[k], phone));
      const double away = hypot2(std::max({0.0, b.x - (main.x + main.w), main.x - (b.x + b.w)}), std::max({0.0, b.y - (main.y + main.h), main.y - (b.y + b.h)}));
      if (!g || away < closest) g = &groups[k], closest = away;
    }
    const Mons base = placed(o, d, *g, phone);
    Ids rest;
    for (const std::string &k : order) if (!in(*g, k)) rest.push_back(k);
    const Mons others = placed(o, d, rest, phone);
    const auto shifted = [&](Place p) { return moved(base, p.x, p.y); };
    const auto docked = dock(others, base);
    Place to = docked ? *docked : fit(others, shifted, {}, 0);
    if (!anyTouch(shifted(to), others)) { // nowhere straight ahead: beside the rightmost monitor, at its top
      const Mons all = placed(o, d, groups[0], phone);
      const Monitor *right = &all[0];
      for (const Monitor &m : all) if (m.x + m.w > right->x + right->w || (m.x + m.w == right->x + right->w && m.y < right->y)) right = &m;
      const Box gb = *bounds(base);
      to = fit(others, shifted, {right->x + right->w - gb.x, right->y - gb.y, {}}, 0);
    }
    for (const std::string &k : *g) o[k] = {o.at(k).x + to.x, o.at(k).y + to.y, {}};
  }
  for (const std::string &id : phones) o[id] = leaf(o, d, id, w.at(id), phone);
  return o;
}

World keep(const World &stored, const World &w, const std::string &id, const Displays &d, const Ids &ids, const IdIs &phone) {
  const auto live = [&](const World &x) { return settle(complete(anchor(x, d), {}, d, ids, phone), d, ids, phone); };
  World o = pin(w, d);
  const World was = normalize(stored);
  Ids gone;
  for (const auto &[k, p] : o) {
    const Place *old = k == id ? nullptr : was.find(k);
    if (old && old->origin && (old->x != p.x || old->y != p.y || old->origin != p.origin)) gone.push_back(k);
  }
  if (gone.empty()) return o;
  const World now = live(o);
  const auto same = [&](const World &x) {
    const World l = live(x);
    return std::all_of(ids.begin(), ids.end(), [&](const std::string &k) {
      const Place *a = now.find(k), *b = l.find(k);
      return !a || (b && std::fabs(b->x - a->x) < 1 && std::fabs(b->y - a->y) < 1);
    });
  };
  World all = o;
  for (const std::string &k : gone) all[k] = was.at(k);
  if (same(all)) return all;
  for (const std::string &k : gone) {
    World one = o;
    one[k] = was.at(k);
    if (same(one)) o[k] = was.at(k);
  }
  return o;
}

} // namespace world

// ---- layout.js ----
namespace layout {
namespace {

constexpr double kLimit = 64;
constexpr size_t kMaxCells = 10;
bool isCoord(double v) { return std::isfinite(v) && v == std::floor(v) && std::fabs(v) <= kLimit; }
bool isCoord(const Json &v) { return v.kind() == Json::Number && isCoord(v.num()); }
bool freeCell(const Cells &c, double x, double y) {
  return std::none_of(c.begin(), c.end(), [&](const auto &k) { return k.second.x == x && k.second.y == y; });
}
bool touch(const Cell &a, const Cell &b) { return std::fabs(a.x - b.x) + std::fabs(a.y - b.y) == 1; }
Layout edited(const Layout &l, const std::string &by) { // the same with a new number
  Layout o = l;
  o.rev = l.rev + 1, o.by = by;
  return o;
}
Edit refused(Layout l, const char *error = "") { return {false, std::move(l), error}; }
Edit done(Layout l) { return {true, std::move(l), ""}; }

} // namespace

Layout normalize(const Json &v) {
  Layout o;
  const Json &rev = v["rev"], &cells = v["cells"], &whole = v["whole"];
  if (rev.kind() == Json::Number && rev.num() >= 0 && rev.num() < 1099511627776.0 && rev.num() == std::floor(rev.num())) o.rev = rev.num();
  if (v["by"].kind() == Json::String) o.by = js::cut(v["by"].s(), 64);
  Ids ids;
  for (const auto &x : cells.map()) ids.push_back(x.first);
  for (const std::string &id : sorted(std::move(ids))) {
    const Json &c = cells[id];
    if (!validId(id) || !isCoord(c["x"]) || !isCoord(c["y"])) continue;
    if (!freeCell(o.cells, c["x"].num(), c["y"].num()) || o.cells.size() >= kMaxCells) continue;
    o.cells[id] = {c["x"].num(), c["y"].num()};
  }
  for (const auto &[id, p] : world::normalize(v["world"])) if (o.cells.has(id)) o.world[id] = p;
  o.skip = !(v["skip"].kind() == Json::Bool && !v["skip"].yes());
  Ids w;
  for (const Json &id : whole.list()) if (id.kind() == Json::String && o.cells.has(id.s()) && !in(w, id.s())) w.push_back(id.s());
  o.whole = sorted(std::move(w));
  if (o.whole.size() > kMaxCells) o.whole.resize(kMaxCells);
  return o;
}
Layout normalize(const Layout &l) { return normalize(json(l)); }
Json json(const Layout &l) {
  Json cells = kNone;
  for (const auto &[id, c] : l.cells) cells.set(id, {{"x", c.x}, {"y", c.y}});
  Json o{{"rev", l.rev}, {"by", l.by}, {"cells", std::move(cells)}};
  if (!l.world.empty()) o.set("world", world::json(l.world));
  if (!l.skip) o.set("skip", false);
  if (!l.whole.empty()) {
    Json w{Json::List{}};
    for (const std::string &id : l.whole) w.push(id);
    o.set("whole", std::move(w));
  }
  return o;
}

Edit setWhole(const Layout &layout, const std::string &id, bool on, const std::string &by) {
  const Layout l = normalize(layout);
  if (!l.cells.has(id) || in(l.whole, id) == on) return refused(l);
  Layout o = edited(l, by);
  if (on) o.whole.push_back(id), o.whole = sorted(std::move(o.whole));
  else o.whole.erase(std::find(o.whole.begin(), o.whole.end(), id));
  return done(std::move(o));
}
Edit setSkip(const Layout &layout, bool on, const std::string &by) {
  const Layout l = normalize(layout);
  if (l.skip == on) return refused(l);
  Layout o = edited(l, by);
  o.skip = on;
  return done(std::move(o));
}

std::string canonical(const Layout &layout) {
  const Layout l = normalize(layout);
  const auto list = [](const auto &m) {
    std::string o;
    for (const std::string &id : sorted(m.keys())) o += (o.empty() ? "" : ";") + id + ":" + Json::number(m.at(id).x) + "," + Json::number(m.at(id).y);
    return o;
  };
  std::string o = Json::number(l.rev) + "|" + l.by + "|" + list(l.cells);
  if (!l.world.empty()) o += "|" + list(l.world);
  if (!l.skip) o += "|noskip";
  for (size_t k = 0; k < l.whole.size(); k++) o += (k ? "," : "|whole:") + l.whole[k];
  return o;
}
bool newer(const Layout &a, const Layout &b) {
  const Layout x = normalize(a), y = normalize(b);
  if (x.rev != y.rev) return x.rev > y.rev;
  if (x.by != y.by) return js::before(y.by, x.by);
  return js::before(canonical(y), canonical(x));
}

Edges neighbors(const Layout &layout, const std::string &id) {
  const Layout l = normalize(layout);
  Edges o;
  const Cell *me = l.cells.find(id);
  if (!me) return o;
  double away[4] = {};
  for (const auto &[k, c] : l.cells) {
    if (k == id || (c.x != me->x && c.y != me->y)) continue;
    const bool row = c.y == me->y;
    const double d = row ? c.x - me->x : c.y - me->y;
    const Side s = row ? (d < 0 ? Left : Right) : d < 0 ? Top : Bottom;
    if (o.side[s].empty() || std::fabs(d) < away[s]) o.side[s] = k, away[s] = std::fabs(d);
  }
  return o;
}
Side sideTo(const Layout &l, const std::string &from, const std::string &to) {
  const Edges n = neighbors(l, from);
  for (const Side s : kEach) if (!to.empty() && n.side[s] == to) return s;
  return NoSide;
}

std::vector<Ids> pieces(const Cells &c) {
  const Ids all = sorted(c.keys());
  std::set<std::string> left(all.begin(), all.end());
  std::vector<Ids> o;
  for (const std::string &start : all) {
    if (!left.erase(start)) continue;
    Ids piece{start};
    for (size_t i = 0; i < piece.size(); i++) {
      for (const std::string &k : all) if (left.count(k) && touch(c.at(piece[i]), c.at(k))) left.erase(k), piece.push_back(k);
    }
    o.push_back(sorted(std::move(piece)));
  }
  std::stable_sort(o.begin(), o.end(), [](const Ids &p, const Ids &q) { return p.size() != q.size() ? p.size() > q.size() : js::before(p[0], q[0]); });
  return o;
}

Cells pack(const Cells &cells, const std::string &keep) {
  Cells o = cells;
  for (size_t round = 0; round < kMaxCells; round++) {
    const std::vector<Ids> ps = pieces(o);
    if (ps.size() < 2) break;
    size_t kept = 0;
    if (!keep.empty() && o.has(keep)) while (!in(ps[kept], keep)) kept++;
    const Ids &main = ps[kept], &loose = ps[kept == 0 ? 1 : 0];
    const auto fits = [&](double dx, double dy) {
      bool nigh = false;
      for (const std::string &k : loose) {
        const Cell c{o.at(k).x + dx, o.at(k).y + dy};
        if (!isCoord(c.x) || !isCoord(c.y)) return false;
        for (const auto &[f, at] : o) if (at.x == c.x && at.y == c.y && !in(loose, f)) return false;
        nigh = nigh || std::any_of(main.begin(), main.end(), [&](const std::string &m) { return touch(c, o.at(m)); });
      }
      return nigh;
    };
    std::optional<Cell> best;
    for (int d = 1; d <= 4 * kLimit && !best; d++) { // the shortest way, sideways first
      for (int up = 0; up <= d && !best; up++) {
        const int side = d - up;
        for (const int dx : {-side, side}) {
          for (const int dy : {-up, up}) {
            if (!best && fits(dx, dy)) best = Cell{double(dx), double(dy)};
          }
        }
      }
    }
    if (!best) break;
    for (const std::string &k : loose) o[k] = {o.at(k).x + best->x, o.at(k).y + best->y};
  }
  return o;
}
bool joined(const Layout &l) { return pieces(normalize(l).cells).size() < 2; }

std::vector<Cell> targets(const Layout &layout, const std::string &id) {
  const Layout l = normalize(layout);
  std::vector<Cell> o;
  for (const auto &[k, c] : l.cells) {
    if (k == id) continue;
    for (const Cell &s : {Cell{-1, 0}, Cell{1, 0}, Cell{0, -1}, Cell{0, 1}}) {
      const Cell to{c.x + s.x, c.y + s.y};
      if (!isCoord(to.x) || !isCoord(to.y) || !freeCell(l.cells, to.x, to.y)) continue;
      if (std::none_of(o.begin(), o.end(), [&](const Cell &h) { return h.x == to.x && h.y == to.y; })) o.push_back(to);
    }
  }
  std::stable_sort(o.begin(), o.end(), [](const Cell &a, const Cell &b) { return a.y != b.y ? a.y < b.y : a.x < b.x; });
  return o;
}

Layout view(const Layout &layout, const Ids &ids) {
  const Layout l = normalize(layout);
  Layout o = l;
  o.cells = {}, o.whole = {};
  for (const std::string &id : l.whole) if (in(ids, id)) o.whole.push_back(id);
  for (const auto &[id, c] : l.cells) if (in(ids, id)) o.cells[id] = c;
  for (const std::string &id : sorted(ids)) {
    if (o.cells.has(id) || o.cells.size() >= kMaxCells) continue;
    double row = 0, x = 0;
    if (std::none_of(o.cells.begin(), o.cells.end(), [](const auto &c) { return c.second.y == 0; }) && !o.cells.empty()) {
      row = o.cells.begin()->second.y;
      for (const auto &c : o.cells) row = std::min(row, c.second.y);
    }
    bool any = false;
    for (const auto &c : o.cells) if (c.second.y == row) x = any ? std::max(x, c.second.x + 1) : c.second.x + 1, any = true;
    if (x > kLimit) continue;
    o.cells[id] = {x, row};
  }
  o.cells = pack(o.cells);
  return o;
}

Edit place(const Layout &layout, const std::string &id, double x, double y, const std::string &by) {
  const Layout l = normalize(layout);
  if (id.empty() || !isCoord(x) || !isCoord(y)) return refused(l);
  Layout o = edited(l, by);
  const Cell *old = l.cells.find(id);
  std::string other;
  for (const auto &[k, c] : l.cells) if (k != id && c.x == x && c.y == y) other = k;
  if (!other.empty()) {
    double nx = x + 1;
    while (!old && !freeCell(l.cells, nx, y)) nx++;
    o.cells[other] = old ? *old : Cell{nx, y};
  } else if (!old && l.cells.size() >= kMaxCells) return refused(l);
  else if (!(old && old->x == x && old->y == y) && l.cells.size() > (old ? 1u : 0u)) {
    const auto to = targets(l, id);
    if (std::none_of(to.begin(), to.end(), [&](const Cell &c) { return c.x == x && c.y == y; })) return refused(l);
  }
  o.cells[id] = {x, y};
  o.cells = pack(o.cells, id);
  return done(std::move(o));
}

Edit arrange(const Layout &layout, const world::World &w, const std::string &by) {
  const Layout l = normalize(layout);
  Layout o = edited(l, by);
  o.world = {};
  for (const auto &[id, p] : world::normalize(w)) if (l.cells.has(id)) o.world[id] = p;
  if (o.world.empty()) return refused(l);
  return done(std::move(o));
}

Layout remove(const Layout &layout, const std::string &id, const std::string &by) {
  const Layout l = normalize(layout);
  if (!l.cells.has(id)) return l;
  Layout o = edited(l, by);
  o.cells.erase(id), o.world.erase(id);
  o.cells = pack(o.cells);
  return o;
}

Layout fromEdges(const std::string &self, const Json &edges) {
  Layout o;
  o.rev = 1, o.by = self;
  o.cells[self] = {0, 0};
  const Cell at[] = {{-1, 0}, {1, 0}, {0, -1}, {0, 1}};
  for (const Side s : kEach) {
    const std::string &id = edges[kSides[s]].s();
    if (!id.empty() && !o.cells.has(id)) o.cells[id] = at[s];
  }
  return o;
}

Grid grid(const Layout &layout) {
  const Layout l = normalize(layout);
  Grid g;
  bool any = false;
  for (const auto &x : l.cells) {
    const Cell &c = x.second;
    g = any ? Grid{std::min(g.minX, c.x), std::max(g.maxX, c.x), std::min(g.minY, c.y), std::max(g.maxY, c.y)} : Grid{c.x, c.x, c.y, c.y};
    any = true;
  }
  return {g.minX - 1, g.maxX + 1, g.minY - 1, g.maxY + 1};
}

Layout keepUnknown(const Layout &edit, const Layout &stored, const Ids &known) {
  Layout o = normalize(edit);
  const Layout s = normalize(stored);
  const bool arranged = !o.world.empty();
  for (const std::string &id : sorted(s.cells.keys())) {
    if (in(known, id) || o.cells.has(id) || o.cells.size() >= kMaxCells) continue;
    const Cell c = s.cells.at(id);
    if (!freeCell(o.cells, c.x, c.y)) continue;
    o.cells[id] = c;
    if (arranged && s.world.has(id) && !o.world.has(id)) o.world[id] = s.world.at(id);
  }
  return o;
}

ById<std::string> reach(const Layout &layout, const std::string &self, const IdIs &canDrive, const IdIs &endsChain) {
  const Layout l = normalize(layout);
  ById<std::string> o;
  if (!l.cells.has(self)) return o;
  for (const auto &x : l.cells) o[x.first] = "behind";
  o[self] = "self";
  Ids queue{self};
  for (size_t k = 0; k < queue.size(); k++) {
    const std::string id = queue[k];
    if (id != self && endsChain(id)) continue;
    const Edges n = neighbors(l, id);
    for (const std::string &to : n.side) {
      if (to.empty() || o.at(to) != "behind") continue;
      const bool can = canDrive(to);
      o[to] = can ? "reached" : "blocked";
      if (can) queue.push_back(to);
    }
  }
  return o;
}

Edit setCells(const Layout &layout, const Json &cells, const std::string &by) {
  const Layout l = normalize(layout);
  if (cells.kind() != Json::Object) return refused(l, "cells");
  Layout o = edited(l, by);
  for (const auto &[id, c] : cells.map()) {
    if (!validId(id) || !o.cells.has(id) || !isCoord(c["x"]) || !isCoord(c["y"])) return refused(l, "cell");
    o.cells[id] = {c["x"].num(), c["y"].num()};
  }
  o.cells = pack(o.cells);
  if (!joined(o)) return refused(l, "disconnected");
  return done(std::move(o));
}

} // namespace layout
} // namespace td
