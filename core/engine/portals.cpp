// TwinDesk — Copyright (C) 2026 pengusto, inukaasith. GPL-3.0, see LICENSE.
#include "portals.h"
#include <set>

#ifdef __clang__ // JavaScript rounds after every step: a multiplication and an addition in one (Apple's processors) end in another digit
#pragma STDC FP_CONTRACT OFF
#endif

namespace td {
namespace portals {
namespace {

bool finite(const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()); }
size_t units(const std::string &s) {
  size_t n = 0;
  for (const char c : s) n += (uint8_t(c) & 0xc0) != 0x80 ? uint8_t(c) >= 0xf0 ? 2 : 1 : 0;
  return n;
}
bool said(const Json &v, size_t longest) { return v.kind() == Json::String && !v.s().empty() && units(v.s()) <= longest; }
bool same(const Json &a, const Json &b) { return a.kind() == Json::String && b.kind() == Json::String && a.s() == b.s(); }
bool either(const std::string &s, std::initializer_list<const char *> l) {
  return std::any_of(l.begin(), l.end(), [&](const char *x) { return s == x; });
}
const Json *find(const Json &displays, const Json &id) {
  for (const Json &d : displays.list()) if (same(d["id"], id)) return &d;
  return nullptr;
}
double part(double v) { return std::max(0.0, std::min(1.0, v)); }
bool vertical(const Json &end) { return end["side"].is("left") || end["side"].is("right"); }
struct Box {
  double x, y, w, h;
};
std::optional<Box> box(const Json &d) {
  if (!finite(d["x"]) || !finite(d["y"]) || !finite(d["w"]) || !finite(d["h"])) return {};
  return Box{d["x"].num(), d["y"].num(), d["w"].num(), d["h"].num()};
}
bool key(const std::string &k) { // a DOM key code
  const auto digit = [](char c) { return c >= '0' && c <= '9'; };
  if (k.size() == 4 && k.compare(0, 3, "Key") == 0) return k[3] >= 'A' && k[3] <= 'Z';
  if (k.size() == 6 && k.compare(0, 5, "Digit") == 0) return digit(k[5]);
  if (k.size() == 2 && k[0] == 'F') return k[1] >= '1' && k[1] <= '9';
  if (k.size() == 3 && k[0] == 'F') return (k[1] == '1' && digit(k[2])) || (k[1] == '2' && k[2] == '0');
  return either(k, {"Space", "Tab", "Escape", "Enter", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown", "Backquote", "Minus", "Equal",
    "BracketLeft", "BracketRight", "Backslash", "Semicolon", "Quote", "Comma", "Period", "Slash", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"});
}
Json with(Json o, const char *k, Json v) { return o.set(k, std::move(v)), o; }

} // namespace

Json endpoint(const Json &v) {
  if (!said(v["display"], 200) || sideOf(v["side"]) == NoSide || !finite(v["from"]) || !finite(v["to"])) return {};
  if (v["from"].num() < 0 || v["to"].num() > 1 || v["from"].num() >= v["to"].num()) return {};
  if (v.has("name") && (v["name"].kind() != Json::String || units(v["name"].s()) > 200)) return {};
  Json o{{"display", v["display"]}, {"side", v["side"]}, {"from", v["from"]}, {"to", v["to"]}};
  if (v["name"]) o.set("name", v["name"]);
  return o;
}

bool overlaps(const Json &a, const Json &b) {
  return same(a["display"], b["display"]) && same(a["side"], b["side"]) && std::max(a["from"].num(), b["from"].num()) < std::min(a["to"].num(), b["to"].num());
}

Json normalize(const Json &v, bool local) {
  if (v.kind() != Json::Array || v.list().size() > 32) return {};
  Json o{Json::List{}};
  std::set<std::string> seen;
  for (const Json &rule : v.list()) {
    const Json &id = rule["id"], &mods = rule["modifiers"];
    if (id.kind() != Json::String || id.s().empty() || id.s().size() > 64 || seen.count(id.s())) return {};
    if (!std::all_of(id.s().begin(), id.s().end(), [](char c) { return uint8_t(c) < 128 && (isalnum(uint8_t(c)) || c == '_' || c == '-'); })) return {};
    const Json source = endpoint(rule["source"]), target = endpoint(rule["target"]), k = rule.has("key") ? rule["key"] : Json("");
    if (!source || !target || (local && same(source["display"], target["display"])) || k.kind() != Json::String || (k && !key(k.s()))) return {};
    if (mods.kind() != Json::Array) return {};
    std::set<std::string> held;
    for (const Json &m : mods.list()) if (!either(m.s(), {"Command", "Control", "Alt", "Shift"}) || !held.insert(m.s()).second) return {};
    Json l{Json::List{}};
    for (const std::string &m : held) l.push(m);
    seen.insert(id.s());
    o.push({{"id", id}, {"source", source}, {"target", target}, {"modifiers", std::move(l)}, {"key", k}});
  }
  for (size_t i = 0; i < o.list().size(); i++) for (size_t j = i + 1; j < o.list().size(); j++) if (overlaps(o.at(i)["source"], o.at(j)["source"])) return {};
  return o;
}

namespace {
template <class F> Json ends(const Json &mine, const Json &theirs, const Json &rules, F fn) {
  Json o{Json::List{}};
  for (const Json &r : rules.list()) o.push(with(with(r, "source", fn(mine, r["source"])), "target", fn(theirs, r["target"])));
  return o;
}
} // namespace

// The id a display has can change when monitors are plugged in again: it's kept while it still has that name, else the one
// display with the name; none or two, and it leads nowhere rather than to another monitor.
Json resolve(const Json &mine, const Json &theirs, const Json &rules) {
  return ends(mine, theirs, rules, [](const Json &displays, const Json &e) {
    if (!e["name"] || displays.kind() != Json::Array) return e;
    if (const Json *d = find(displays, e["display"]); d && same((*d)["name"], e["name"])) return e;
    const Json *one = nullptr;
    int n = 0;
    for (const Json &d : displays.list()) if (same(d["name"], e["name"]) && ++n == 1) one = &d;
    return n == 1 ? with(e, "display", (*one)["id"]) : with(e, "unmatched", true);
  });
}
Json named(const Json &mine, const Json &theirs, const Json &rules) {
  return ends(mine, theirs, rules, [](const Json &displays, const Json &e) {
    const Json *d = e["name"] ? nullptr : find(displays, e["display"]);
    return d && said((*d)["name"], 200) ? with(e, "name", (*d)["name"]) : e;
  });
}
Json withNames(const Json &mine, const Json &theirs, const Json &rules) {
  if (rules.kind() != Json::Array || std::all_of(rules.list().begin(), rules.list().end(), [](const Json &r) { return r["source"]["name"] && r["target"]["name"]; })) return {};
  Json o = named(mine, theirs, rules);
  return o.text() == rules.text() ? Json() : o;
}

std::optional<double> mapOffset(const Json &rule, double offset) {
  if (!std::isfinite(offset)) return {};
  const Json &s = rule["source"], &t = rule["target"];
  return t["from"].num() + part((offset - s["from"].num()) / (s["to"].num() - s["from"].num())) * (t["to"].num() - t["from"].num());
}

std::optional<double> desktopOffset(const Json &displays, const Json &end, double offset) {
  const Json *d = find(displays, end["display"]);
  if (!d || !std::isfinite(offset)) return {};
  const char *start = vertical(end) ? "y" : "x", *length = vertical(end) ? "h" : "w";
  double lo = std::numeric_limits<double>::infinity(), hi = -lo;
  for (const Json &x : displays.list()) {
    if (!finite(x[start]) || !finite(x[length]) || x[length].num() <= 0) return {};
    lo = std::min(lo, x[start].num()), hi = std::max(hi, x[start].num() + x[length].num());
  }
  return ((*d)[start].num() + part(offset) * (*d)[length].num() - lo) / (hi - lo);
}

std::optional<std::pair<double, double>> entryPoint(const Json &displays, const Json &target, double offset) {
  if (js::truthy(target["unmatched"]) || sideOf(target["side"]) == NoSide || !std::isfinite(offset)) return {};
  const Json *f = find(displays, target["display"]);
  const auto d = f ? box(*f) : std::nullopt;
  if (!d || d->w < 4 || d->h < 4) return {};
  const double t = part(offset);
  const double x = std::max(d->x + 2, std::min(d->x + d->w - 2, d->x + t * d->w)), y = std::max(d->y + 2, std::min(d->y + d->h - 2, d->y + t * d->h));
  switch (sideOf(target["side"])) {
  case Top: return std::make_pair(x, d->y + 2);
  case Bottom: return std::make_pair(x, d->y + d->h - 2);
  case Left: return std::make_pair(d->x + 2, y);
  default: return std::make_pair(d->x + d->w - 2, y);
  }
}

bool exposed(const Json &displays, const Json &e) {
  if (!endpoint(e)) return false;
  const Json *f = find(displays, e["display"]);
  const auto d = f ? box(*f) : std::nullopt;
  if (!d || d->w < 4 || d->h < 4) return false;
  const bool v = vertical(e);
  const double start = v ? d->y : d->x, len = v ? d->h : d->w, lo = start + e["from"].num() * len, hi = start + e["to"].num() * len;
  const Side side = sideOf(e["side"]);
  return std::none_of(displays.list().begin(), displays.list().end(), [&](const Json &other) {
    const auto o = &other == f ? std::nullopt : box(other);
    if (!o) return false;
    const double gap = side == Left ? o->x + o->w - d->x : side == Right ? o->x - (d->x + d->w) : side == Top ? o->y + o->h - d->y : o->y - (d->y + d->h);
    const double a = v ? o->y : o->x, b = a + (v ? o->h : o->w);
    return std::fabs(gap) < 1 && std::max(lo, a) < std::min(hi, b);
  });
}
bool usableSource(const Json &displays, const Json &rule) {
  const Json &s = rule["source"];
  if (!endpoint(s) || !entryPoint(displays, s, s["from"].num())) return false;
  return exposed(displays, s) || !rule["modifiers"].list().empty() || js::truthy(rule["key"]);
}
bool usableTarget(const Json &displays, const Json &t) { return endpoint(t) && entryPoint(displays, t, t["from"].num()); }
bool usableLocal(const Json &displays, const Json &rule) {
  if (!endpoint(rule["source"]) || !endpoint(rule["target"]) || same(rule["source"]["display"], rule["target"]["display"])) return false;
  return usableSource(displays, rule) && usableTarget(displays, rule["target"]);
}

Json helperEnd(const Json &displays, const Json &e) {
  const Json *f = find(displays, e["display"]);
  const auto d = f ? box(*f) : std::nullopt;
  if (!d) return {};
  double x0 = d->x, y0 = d->y, x1 = d->x + d->w, y1 = d->y + d->h;
  for (const Json &x : displays.list()) {
    const auto b = box(x);
    if (!b) return {};
    x0 = std::min(x0, b->x), y0 = std::min(y0, b->y), x1 = std::max(x1, b->x + b->w), y1 = std::max(y1, b->y + b->h);
  }
  if (!(x1 > x0) || !(y1 > y0)) return {};
  const auto r = [](double v) {
    const double n = v * 1e6, f = std::floor(n);
    return (n - f >= 0.5 ? f + 1 : f) / 1e6;
  };
  return with(with(e, "cx", r((d->x + d->w / 2 - x0) / (x1 - x0))), "cy", r((d->y + d->h / 2 - y0) / (y1 - y0)));
}
Json helperRules(const Json &displays, const Json &rules) {
  Json o{Json::List{}};
  for (const Json &r : rules.list()) if (Json s = helperEnd(displays, r["source"])) o.push(with(r, "source", std::move(s)));
  return o;
}
std::string helperList(const Json &rules) { // id,side,from,to,cx,cy,modifiers,key;…
  std::string o;
  for (const Json &r : rules.list()) {
    const Json &s = r["source"];
    if (!finite(s["cx"])) continue;
    int bits = 0;
    for (const Json &m : r["modifiers"].list()) bits |= m.is("Command") ? 1 : m.is("Control") ? 2 : m.is("Alt") ? 4 : m.is("Shift") ? 8 : 0;
    o += (o.empty() ? "" : ";") + js::str(r["id"]) + "," + js::str(s["side"]);
    for (const char *k : {"from", "to", "cx", "cy"}) o += "," + js::str(s[k]);
    o += "," + std::to_string(bits) + "," + (js::truthy(r["key"]) ? js::str(r["key"]) : "");
  }
  return o;
}

Json landing(const Json &theirs, const Json &to) {
  if (to.kind() != Json::Object) return {};
  const Json target = endpoint({{"display", js::truthy(to["display"]) ? js::str(to["display"]) : ""}, {"side", to["side"]}, {"from", 0}, {"to", 1}});
  if (!target || !usableTarget(theirs, target)) return {};
  const double offset = finite(to["offset"]) ? part(to["offset"].num()) : 0.5;
  return {{"portal", {{"target", target}, {"offset", offset}}}, {"side", target["side"]}, {"offset", desktopOffset(theirs, target, offset).value_or(0.5)}};
}

} // namespace portals
} // namespace td
