// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "kvmmap.h"
#include "kvmparts.h"

namespace td {
namespace {

constexpr double kMinTouch = 40, kSnap = 24, kStep = 8;
struct Mon {
  double x, y, w, h;
  std::string id;
};
using Mons = std::vector<Mon>;
struct Range {
  double from, to;
  double len() const { return to - from; }
};
struct Touch {
  const Mon *mine, *theirs;
  Range here, there; // along the side, each in its own computer's points
};

Mons mons(const Json &l) {
  Mons o;
  for (const Json &d : l.list()) o.push_back({d["x"].num(), d["y"].num(), d["w"].num(), d["h"].num(), d["id"].s()});
  return o;
}
bool vertical(Side s) { return s == Left || s == Right; }
Range along(const Mon &d, Side s) { return vertical(s) ? Range{d.y, d.y + d.h} : Range{d.x, d.x + d.w}; }
Range across(const Mon &d, Side s) { return vertical(s) ? Range{d.x, d.x + d.w} : Range{d.y, d.y + d.h}; }
Mon box(const Mons &l) {
  Mon b{INFINITY, INFINITY, 0, 0, ""};
  double x = -INFINITY, y = -INFINITY;
  for (const Mon &d : l) b.x = std::min(b.x, d.x), b.y = std::min(b.y, d.y), x = std::max(x, d.x + d.w), y = std::max(y, d.y + d.h);
  b.w = x - b.x, b.h = y - b.y;
  return b;
}
Range span(const Mons &l, Side s) { return along(box(l), s); }
double unit(double v) { return std::min(1.0, std::max(0.0, v)); }
double rounded(double v) { return std::floor(v + 0.5); }

std::vector<Touch> contact(const Mons &mine, const Mons &theirs, const KvmMap::Arrange &a) {
  std::vector<Touch> o;
  if (mine.empty() || theirs.empty()) return o;
  const Side s = a.side;
  const bool out = s == Right || s == Bottom;
  const Mon mb = box(mine), tb = box(theirs);
  const double sa = along(mb, s).from + a.along - along(tb, s).from;
  std::optional<double> sx; // across the side: as close as it gets without covering one of ours
  for (const Mon &m : mine) for (const Mon &t : theirs) {
    const Range ma = along(m, s), ta = along(t, s);
    if (std::min(ma.to, ta.to + sa) - std::max(ma.from, ta.from + sa) <= 0) continue;
    const double x = out ? across(m, s).to - across(t, s).from : across(m, s).from - across(t, s).to;
    if (!sx || (out ? x > *sx : x < *sx)) sx = x;
  }
  if (!sx) sx = out ? across(mb, s).to - across(tb, s).from : across(mb, s).from - across(tb, s).to;
  for (const Mon &m : mine) for (const Mon &t : theirs) {
    const Range ma = along(m, s), ta = along(t, s);
    if (std::fabs(out ? across(t, s).from + *sx - across(m, s).to : across(t, s).to + *sx - across(m, s).from) >= 1) continue;
    const double lo = std::max(ma.from, ta.from + sa), hi = std::min(ma.to, ta.to + sa);
    if (hi - lo >= 1) o.push_back({&m, &t, {lo, hi}, {lo - sa, hi - sa}});
  }
  std::stable_sort(o.begin(), o.end(), [](const Touch &x, const Touch &y) { return x.here.from < y.here.from; });
  return o;
}
std::vector<Range> zonesOf(const Mons &mine, const Mons &theirs, const KvmMap::Arrange &a) {
  std::vector<Range> o;
  if (mine.empty()) return o;
  const Range s = span(mine, a.side);
  const auto f = [&](double v) { return unit((v - s.from) / std::max(1.0, s.len())); };
  for (const Touch &c : contact(mine, theirs, a)) {
    const Range z{f(c.here.from), f(c.here.to)};
    if (!o.empty() && z.from <= o.back().to + 1e-6) o.back().to = std::max(o.back().to, z.to);
    else o.push_back(z);
  }
  return o;
}
double centred(const Mons &mine, const Mons &theirs, Side s) {
  return mine.empty() || theirs.empty() ? 0 : rounded((span(mine, s).len() - span(theirs, s).len()) / 2);
}
// The nearest place where they touch enough, pulled onto edges and middles that line up.
double snap(const Mons &mine, const Mons &theirs, Side s, double value) {
  const Range m = span(mine, s), t = span(theirs, s);
  double shortest = INFINITY;
  for (const Mons *l : {&mine, &theirs}) for (const Mon &d : *l) shortest = std::min(shortest, along(d, s).len());
  const double need = std::min(kMinTouch, shortest) - 1e-6;
  const auto ok = [&](double a) {
    double most = 0;
    for (const Touch &c : contact(mine, theirs, {s, a})) most = std::max(most, c.here.len());
    return most >= need;
  };
  double v = value;
  if (!ok(v)) {
    std::optional<double> found;
    for (double d = kStep, lim = m.len() + t.len(); d <= lim && !found; d += kStep) {
      if (ok(value - d)) found = value - d;
      else if (ok(value + d)) found = value + d;
    }
    if (!found) return rounded(value);
    double lo = *found, hi = *found > value ? *found - kStep : *found + kStep; // ok at lo, not at hi
    for (int i = 0; i < 12; i++) {
      const double mid = (lo + hi) / 2;
      (ok(mid) ? lo : hi) = mid;
    }
    v = lo;
  }
  std::vector<double> marks{0, m.len() - t.len(), (m.len() - t.len()) / 2};
  for (const Mon &x : mine) for (const Mon &y : theirs) {
    const Range a = along(x, s), b = along(y, s);
    marks.insert(marks.end(), {a.from - b.from - m.from + t.from, a.to - b.to - m.from + t.from, (a.from + a.to - b.from - b.to) / 2 - m.from + t.from});
  }
  std::optional<double> pull;
  for (const double k : marks) if (std::fabs(k - v) <= kSnap && ok(k) && (!pull || std::fabs(k - v) < std::fabs(*pull - v))) pull = k;
  return rounded(pull.value_or(v));
}

} // namespace

std::optional<KvmMap::Arrange> KvmMap::arrange(Side side, const Json &saved) const {
  if (side == NoSide) return {};
  const Mons m = mons(mine), t = mons(theirs);
  const double a = kvmpart::isNumber(saved) && std::isfinite(saved.num()) ? saved.num() : centred(m, t, side);
  return Arrange{side, m.empty() || t.empty() ? a : snap(m, t, side, a)};
}
Json KvmMap::zones(const std::optional<Arrange> &a) const {
  const Mons m = mons(mine), t = mons(theirs);
  if (!a || m.empty() || t.empty()) return Json();
  std::string o;
  for (const Range &z : zonesOf(m, t, *a)) o += (o.empty() ? "" : ",") + kvmpart::fixed(z.from, 4) + "-" + kvmpart::fixed(z.to, 4);
  return o.empty() ? "none" : o;
}
bool KvmMap::crosses(const std::optional<Arrange> &a, double offset) const {
  const Mons m = mons(mine), t = mons(theirs);
  if (!a || m.empty() || t.empty()) return true;
  const auto zones = zonesOf(m, t, *a);
  return std::any_of(zones.begin(), zones.end(), [&](const Range &z) { return offset >= z.from && offset <= z.to; });
}
double KvmMap::land(const std::optional<Arrange> &a, double offset) const {
  if (!a || !std::isfinite(offset)) return offset;
  const Mons m = mons(mine);
  const auto zones = zonesOf(m, mons(theirs), *a);
  if (zones.empty()) return offset;
  const double o = unit(offset), pad = 0.5 / std::max(1.0, span(m, a->side).len()); // half a point inside
  std::optional<double> best;
  for (const Range &z : zones) if (o >= z.from && o <= z.to) return o;
  for (const Range &z : zones) {
    const double v = std::min(z.to - pad, std::max(z.from + pad, o));
    if (!best || std::fabs(v - o) < std::fabs(*best - o)) best = v;
  }
  return *best;
}
double KvmMap::toPeer(const std::optional<Arrange> &a, double offset) const {
  if (!a) return offset;
  const Mons m = mons(mine), t = mons(theirs);
  const auto cs = contact(m, t, *a);
  if (cs.empty()) return offset;
  const Range ms = span(m, a->side), ts = span(t, a->side);
  const double at = ms.from + unit(offset) * ms.len();
  const auto off = [&](const Touch &c) { return at < c.here.from ? c.here.from - at : at > c.here.to ? at - c.here.to : 0; };
  const Touch *c = &cs[0];
  for (const Touch &x : cs) if (off(x) < off(*c)) c = &x;
  const double b = c->there.from + unit((at - c->here.from) / std::max(1e-9, c->here.len())) * c->there.len();
  return unit((b - ts.from) / std::max(1.0, ts.len()));
}
double KvmMap::move(Side side, double to) const {
  const Mons m = mons(mine), t = mons(theirs);
  return t.empty() ? rounded(to) : m.empty() ? to : snap(m, t, side, to);
}
Json KvmMap::view(const std::optional<Arrange> &a) const {
  Json touch = Json::List{};
  const Mons m = mons(mine), t = mons(theirs);
  const auto end = [](const Mon &d, const Range &r) { return Json{{"display", d.id}, {"from", r.from}, {"to", r.to}}; };
  if (a) for (const Touch &c : contact(m, t, *a)) touch.push(Json{{"mine", end(*c.mine, c.here)}, {"theirs", end(*c.theirs, c.there)}});
  return Json{{"mine", mine}, {"theirs", theirs}, {"along", a ? Json(a->along) : Json()}, {"contact", touch}};
}
std::string KvmMap::numbers() const { // left to right, then top to bottom; named in the system's order
  const Mons m = mons(mine);
  std::string o;
  for (const Mon &d : m) {
    int n = 1;
    for (const Mon &x : m) if (x.x < d.x || (x.x == d.x && (x.y < d.y || (x.y == d.y && &x < &d)))) n++;
    o += o.empty() ? "" : ";";
    for (const double v : {d.x, d.y, d.w, d.h}) o += Json::number(v) + ",";
    o += std::to_string(n);
  }
  return o;
}

} // namespace td
