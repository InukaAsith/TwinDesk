// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What File Shelf (shelf.h) and plugins' drawings (drawing.h) are made of: boxes, colours, and an SVG path's text as lines and curves.
#pragma once
#include <algorithm>
#include <cctype>
#include <cmath>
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
struct ShelfPath { // M, L and C, then Z
  struct Step { char k; double p[6]; };
  std::vector<Step> steps;
};

namespace shelf {

// All of SVG's: M L H V C S Q T A Z, large and small. Text that isn't one ends it there.
inline ShelfPath parse(const char *s) {
  ShelfPath out;
  const auto more = [&s] { while (*s == ' ' || *s == ',' || *s == '\n' || *s == '\t' || *s == '\r') s++; return *s; };
  const auto digit = [](char c) { return c >= '0' && c <= '9'; };
  const auto num = [&] {
    more();
    double sign = 1, v = 0, f = 1;
    if (*s == '-' || *s == '+') sign = *s++ == '-' ? -1 : 1;
    for (; digit(*s); s++) v = v * 10 + (*s - '0');
    if (*s == '.') for (s++; digit(*s); s++) v += (*s - '0') * (f /= 10);
    if ((*s == 'e' || *s == 'E') && (digit(s[1]) || ((s[1] == '-' || s[1] == '+') && digit(s[2])))) {
      const double by = *++s == '-' ? -1 : 1;
      if (!digit(*s)) s++;
      int e = 0;
      for (; digit(*s); s++) e = std::min(99, e * 10 + (*s - '0'));
      v *= std::pow(10, by * e);
    }
    return std::isfinite(v) ? sign * std::min(v, 1e6) : 0;
  };
  const auto flag = [&] { return more() == '0' || *s == '1' ? *s++ == '1' : false; };
  double x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0; // c: the handle before this, for S and T
  char last = 0;
  const auto line = [&](double nx, double ny) { x = nx, y = ny, out.steps.push_back({'L', {x, y}}); };
  const auto curve = [&](double a, double b, double c, double d, double nx, double ny) { out.steps.push_back({'C', {a, b, c, d, nx, ny}}), x = nx, y = ny; };
  const auto quad = [&](double a, double b, double nx, double ny) { cx = a, cy = b, curve(x + (a - x) * 2 / 3, y + (b - y) * 2 / 3, nx + (a - nx) * 2 / 3, ny + (b - ny) * 2 / 3, nx, ny); };
  const auto arc = [&](double rx, double ry, double turn, bool large, bool sweep, double nx, double ny) {
    const double pi = 3.14159265358979323846;
    rx = std::fabs(rx), ry = std::fabs(ry);
    if (rx < 1e-9 || ry < 1e-9) return line(nx, ny);
    // Turned back and squeezed until it's round: there it's a circle's.
    const double ca = std::cos(turn * pi / 180), sa = std::sin(turn * pi / 180), ex = nx - x, ey = ny - y;
    const double tx = (ex * ca + ey * sa) / rx, ty = (ey * ca - ex * sa) / ry; // the end, seen from here
    const double dx = -tx / 2, dy = -ty / 2, d = dx * dx + dy * dy;
    if (d < 1e-12) return;
    const double r = std::max(1.0, std::sqrt(d)), k = (large == sweep ? -1 : 1) * std::sqrt(std::max(0.0, (r * r - d) / d)), mx = k * dy + tx / 2, my = -k * dx + ty / 2;
    const double from = std::atan2(-my, -mx);
    double by = std::atan2(ty - my, tx - mx) - from;
    if (sweep && by < 0) by += 2 * pi;
    if (!sweep && by > 0) by -= 2 * pi;
    const int n = std::max(1, int(std::ceil(std::fabs(by) / (pi / 2) - 1e-9)));
    const double t = by / n, h = 4.0 / 3 * std::tan(t / 4), ox = x, oy = y;
    const auto px = [&](double u, double v) { return ox + u * rx * ca - v * ry * sa; };
    const auto py = [&](double u, double v) { return oy + u * rx * sa + v * ry * ca; };
    for (int i = 0; i < n; i++) {
      const double a = from + i * t, b = a + t;
      const double u1 = mx + r * (std::cos(a) - h * std::sin(a)), v1 = my + r * (std::sin(a) + h * std::cos(a)), u2 = mx + r * (std::cos(b) + h * std::sin(b)), v2 = my + r * (std::sin(b) - h * std::cos(b)), u3 = mx + r * std::cos(b), v3 = my + r * std::sin(b);
      out.steps.push_back({'C', {px(u1, v1), py(u1, v1), px(u2, v2), py(u2, v2), px(u3, v3), py(u3, v3)}});
    }
    x = nx, y = ny;
  };
  for (char k = 0; more();) {
    const char *const was = s;
    if (isalpha(static_cast<unsigned char>(*s))) k = *s++;
    const bool rel = k >= 'a';
    const double ox = rel ? x : 0, oy = rel ? y : 0;
    const char what = rel ? char(k - 32) : k;
    switch (what) {
    case 'M': {
      x = ox + num(), y = oy + num(), sx = x, sy = y;
      out.steps.push_back({'M', {x, y}}), k = rel ? 'l' : 'L';
      break;
    }
    case 'L': { const double a = ox + num(), b = oy + num(); line(a, b); break; }
    case 'H': line(ox + num(), y); break;
    case 'V': line(x, oy + num()); break;
    case 'C':
    case 'S': {
      double p[6] = {last == 'C' ? 2 * x - cx : x, last == 'C' ? 2 * y - cy : y};
      for (int i = what == 'S' ? 2 : 0; i < 6; i++) p[i] = (i % 2 ? oy : ox) + num();
      cx = p[2], cy = p[3], curve(p[0], p[1], p[2], p[3], p[4], p[5]);
      break;
    }
    case 'Q': { const double a = ox + num(), b = oy + num(), c = ox + num(), d = oy + num(); quad(a, b, c, d); break; }
    case 'T': { const double a = ox + num(), b = oy + num(); quad(last == 'Q' ? 2 * x - cx : x, last == 'Q' ? 2 * y - cy : y, a, b); break; }
    case 'A': {
      const double rx = num(), ry = num(), turn = num();
      const bool large = flag(), sweep = flag();
      const double a = ox + num(), b = oy + num();
      arc(rx, ry, turn, large, sweep, a, b);
      break;
    }
    case 'Z': x = sx, y = sy, out.steps.push_back({'Z', {}}); break;
    default: return out;
    }
    last = what == 'S' ? 'C' : what == 'T' ? 'Q' : what;
    if (s == was || out.steps.size() > 20000) return out; // nothing that can be read
    if (what == 'Z' && *s && more() && !isalpha(static_cast<unsigned char>(*s))) return out;
  }
  return out;
}

} // namespace shelf
} // namespace td
