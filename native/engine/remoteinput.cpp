// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "remoteinput.h"
#include <cmath>
#include <cstring>
#include <limits>
#include <optional>
#include <set>

namespace td {

namespace {

constexpr double kNo = std::numeric_limits<double>::quiet_NaN();

double number(const Json &v) { // Number(v): a missing one is none, null is 0; a text that's a number doesn't come from any version
  return v.kind() == Json::Number || v.kind() == Json::Bool ? v.num() : kNo;
}
double unit(double v) { return std::min(1.0, std::max(0.0, v)); }
bool whole(const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()) && v.num() == std::floor(v.num()); }

double in(const Json &v, double lo, double hi, double other = 0) { return v.kind() == Json::Number && std::isfinite(v.num()) ? std::min(hi, std::max(lo, v.num())) : other; }

Json penOf(const Json &v) { // P.penOf
  if (v.kind() != Json::Object && v.kind() != Json::Array) return {};
  const bool out = v["out"].yes(), c = v["c"].yes() && !out;
  return Json{{"p", c ? in(v["p"], 0, 1) : 0.0}, {"tx", in(v["tx"], -90, 90)}, {"ty", in(v["ty"], -90, 90)}, {"tw", std::fmod(std::fmod(in(v["tw"], -720, 720), 360) + 360, 360)},
    {"c", c}, {"er", v["er"].yes()}, {"bar", v["bar"].yes() && !out}, {"out", out}};
}
struct Sample {
  double x, y;
  Json pen;
};
std::vector<Sample> penPoints(const Json &v, const Json &pen) { // P.penPoints
  std::vector<Sample> l;
  if (v.kind() != Json::Array || !pen["c"].yes() || v.list().size() > 32) return l;
  for (const Json &a : v.list()) {
    const double x = in(a.at(0), 0, 1, kNo), y = in(a.at(1), 0, 1, kNo);
    if (a.kind() != Json::Array || std::isnan(x) || std::isnan(y)) return {};
    Json p = pen;
    p.set("p", in(a.at(2), 0, 1, pen["p"].num())), p.set("tx", in(a.at(3), -90, 90, pen["tx"].num())), p.set("ty", in(a.at(4), -90, 90, pen["ty"].num()));
    l.push_back({x, y, p});
  }
  return l;
}
std::optional<std::vector<Json>> touchesOf(const Json &v) { // P.touchesOf
  if (v.kind() != Json::Array || v.list().size() > 10) return {};
  std::vector<Json> l;
  std::set<int> seen;
  for (const Json &c : v.list()) {
    if (c.kind() != Json::Array || !whole(c.at(0)) || c.at(0).num() < 0 || c.at(0).num() > 9 || seen.count(c.at(0).i())) return {};
    const double x = number(c.at(1)), y = number(c.at(2));
    if (!std::isfinite(x) || !std::isfinite(y)) return {};
    seen.insert(c.at(0).i());
    l.push_back(Json::List{c.at(0), unit(x), unit(y)});
  }
  return l;
}
std::string swapped(const std::string &c) { // P.mapKeyFromOtherPlatform
  for (const auto &[a, b] : {std::pair{"ControlLeft", "MetaLeft"}, {"ControlRight", "MetaRight"}}) {
    if (c == a) return b;
    if (c == b) return a;
  }
  return c;
}
int modBit(std::string code) {
  for (const char *side : {"Left", "Right"}) if (const size_t n = strlen(side); code.size() > n && code.compare(code.size() - n, n, side) == 0) { code.resize(code.size() - n); break; }
  return code == "Shift" ? 1 : code == "Control" ? 2 : code == "Alt" ? 4 : code == "Meta" ? 8 : 0;
}

} // namespace

void RemoteInput::handle(const Json &m, const Where &w, bool force) {
  if (!force && !on_.allowed()) return;
  if (force) forced_ = true;
  const std::string &t = m["t"].s();
  if (t == "in.tc") {
    const auto l = w.touch ? touchesOf(m["p"]) : std::nullopt;
    if (!l) return;
    if (!l->empty() && !touching_ && w.before) w.before();
    touching_ = !l->empty();
    w.touch(*l);
    held_ = true;
    return;
  }
  const bool down = t == "in.md";
  if (t == "in.mm" || down || t == "in.mu") {
    const double x = number(m["x"]), y = number(m["y"]);
    if (const Json pen = w.pen ? penOf(m["pen"]) : Json(); pen) {
      if (!std::isfinite(x) || !std::isfinite(y)) return;
      if (down && w.before) w.before();
      if (t == "in.mm") for (const Sample &q : penPoints(m["pts"], pen)) w.pen(q.x, q.y, q.pen); // the stroke's samples before this one
      w.pen(unit(x), unit(y), pen);
      if (down) held_ = true;
      return;
    }
    if (std::isfinite(x) && std::isfinite(y)) {
      if (down && w.before) w.before();
      w.move(unit(x), unit(y));
    }
    if (t != "in.mm" && whole(m["b"]) && m["b"].num() >= 0 && m["b"].num() <= 4) {
      inject({{"t", down ? "k.md" : "k.mu"}, {"b", m["b"]}});
      held_ = true;
    }
  } else if (t == "in.wh") {
    const double dx = number(m["dx"]), dy = number(m["dy"]);
    if (std::isinf(dx) || std::isinf(dy)) return;
    inject({{"t", "k.wh"}, {"dx", std::isnan(dx) ? 0 : dx}, {"dy", std::isnan(dy) ? 0 : dy}, {"mode", "pixel"}});
  } else if ((t == "in.kd" || t == "in.ku") && m["code"].kind() == Json::String) {
    const bool kd = t == "in.kd";
    const std::string &there = m["code"].s();
    if (kd && w.before) w.before();
    if (kd && whole(m["mods"])) settle(m["mods"].i(), there);
    const bool swap = on_.swap && on_.swap();
    const auto was = std::find_if(keys_.begin(), keys_.end(), [&](const auto &k) { return k.first == there; });
    const std::string code = was != keys_.end() ? was->second : swap ? swapped(there) : there;
    if (kd && was == keys_.end()) {
      if (keys_.size() < 256) keys_.emplace_back(there, code);
    } else if (!kd && was != keys_.end()) keys_.erase(was);
    Json e{{"t", kd ? "k.kd" : "k.ku"}, {"code", code}};
    // The helper lets go of a modifier Windows still holds that isn't down there, one this never pressed as well.
    if (kd && whole(m["mods"]) && m["mods"].num() >= 0) {
      const int mods = m["mods"].i() & 15;
      e.set("mods", swap ? (mods & 5) | (mods & 2) << 2 | (mods & 8) >> 2 : mods);
    }
    inject(std::move(e));
    held_ = true;
  }
}

// A modifier held here that isn't down there lost its key-up on the way: let go.
void RemoteInput::settle(int mods, const std::string &pressing) {
  for (const auto &[there, code] : std::vector<std::pair<std::string, std::string>>(keys_)) {
    const int bit = modBit(there);
    if (!bit || there == pressing || (mods & bit)) continue;
    keys_.erase(std::find_if(keys_.begin(), keys_.end(), [&, &there = there](const auto &k) { return k.first == there; }));
    inject({{"t", "k.ku"}, {"code", code}});
  }
}

void RemoteInput::release() {
  keys_.clear();
  if (!held_) return;
  held_ = false;
  if (on_.allowed() || forced_) on_.helper("releaseAll", Json());
  forced_ = false;
}

RemoteInput::Where RemoteInput::screen(double x, double y, double w, double h) const { // pcscreen.js _input
  const auto at = [=](double u, double v) { return std::pair(std::floor(x + u * (w - 1) + 0.5), std::floor(y + v * (h - 1) + 0.5)); }; // Math.round
  const auto helper = on_.helper;
  const auto multi = on_.multi;
  Where o;
  o.move = [=](double u, double v) {
    const auto [a, b] = at(u, v);
    helper("moveTo", Json{{"x", a}, {"y", b}});
  };
  o.pen = [=](double u, double v, const Json &pen) {
    const auto [a, b] = at(u, v);
    helper("pen", Json{{"x", a}, {"y", b}, {"pen", pen}});
  };
  o.touch = [=](const std::vector<Json> &l) { // touchCmd: the helper's JSON reader takes no lists
    std::string p;
    for (const Json &c : l) {
      const auto [a, b] = at(c.at(1).num(), c.at(2).num());
      p += (p.empty() ? "" : ";") + std::to_string(c.at(0).i()) + "," + Json::number(a) + "," + Json::number(b);
    }
    Json m;
    if (multi && multi()) m.set("multi", true);
    m.set("p", p), helper("touch", m);
  };
  return o;
}

} // namespace td
