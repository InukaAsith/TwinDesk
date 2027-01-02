// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A picture seen through a thick piece of glass, for what plugins draw (drawing.h): clear in the middle, and bent towards the rim, round as
// a lens, a little more for blue than for red; frosted, tinted, and lit along its edge from the upper left. By the processor, the same everywhere.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace td::lens {

struct Pixels { // blue, green, red, and one that says nothing
  int w = 0, h = 0;
  std::vector<uint8_t> px;
  explicit operator bool() const { return w > 1 && h > 1 && px.size() >= size_t(w) * size_t(h) * 4; }
};
struct Box { double x = 0, y = 0, w = 0, h = 0; };
struct Glass {
  double round = 0;
  bool flat[4] = {false, false, false, false}; // left, top, right, bottom: it goes on there, at the edge of a screen
  double tint[4] = {0, 0, 0, 0};               // r g b a
  double frost = 0, light = 0;
  int melts = -1;                              // from black, at its top, bottom, left or right (0-3)…
  double from = 0, to = 0;                     // …to clear, these parts of the way
  double rich = 1;                             // its colours, a little brighter
};

// What was drawn in the picture itself at b goes: what's beside it, from both ends to the middle.
inline void mend(Pixels &p, const Box &b) {
  const int l = std::clamp(int(std::floor(b.x)), 0, p.w), t = std::clamp(int(std::floor(b.y)), 0, p.h), r = std::clamp(int(std::ceil(b.x + b.w)), 0, p.w), e = std::clamp(int(std::ceil(b.y + b.h)), 0, p.h);
  if (r - l < 1 || e - t < 1) return;
  const bool side = r - l < e - t; // a tall one: from above and below
  const int from = side ? t : l, to = side ? e : r, most = side ? p.h : p.w;
  const auto at = [&](int a, int c) { return p.px.data() + (side ? size_t(a) * size_t(p.w) + size_t(c) : size_t(c) * size_t(p.w) + size_t(a)) * 4; };
  const int a0 = std::max(0, from - 5), a1 = std::max(a0 + 1, from - 1), z0 = std::min(most - 1, to + 1), z1 = std::min(most, z0 + 4);
  for (int c = side ? l : t; c < (side ? r : e); c++) for (int k = 0; k < 3; k++) {
    double a = 0, z = 0;
    for (int i = a0; i < a1; i++) a += at(i, c)[k];
    for (int i = z0; i < z1; i++) z += at(i, c)[k];
    a /= a1 - a0, z /= z1 - z0;
    for (int i = from; i < to; i++) at(i, c)[k] = uint8_t(std::lround(a + (z - a) * (i - from + 0.5) / (to - from)));
  }
}

// Blurred: three times the mean of what's round each pixel is as good as a bell's curve. by: that curve's own measure, in pixels.
inline Pixels blurred(const Pixels &p, double by) {
  Pixels o = p;
  const int r = int(std::lround((std::sqrt(4 * by * by + 1) - 1) / 2));
  if (r < 1) return o;
  std::vector<uint8_t> row;
  const auto run = [&](uint8_t *at, int n, size_t step) {
    row.resize(size_t(n) * 3);
    for (int i = 0; i < n; i++) for (int k = 0; k < 3; k++) row[size_t(i) * 3 + size_t(k)] = at[size_t(i) * step + size_t(k)];
    const int all = 2 * r + 1;
    for (int k = 0; k < 3; k++) {
      const auto v = [&](int i) { return int(row[size_t(std::clamp(i, 0, n - 1)) * 3 + size_t(k)]); };
      int sum = 0;
      for (int i = -r; i <= r; i++) sum += v(i);
      for (int i = 0; i < n; i++) at[size_t(i) * step + size_t(k)] = uint8_t((sum + all / 2) / all), sum += v(i + r + 1) - v(i - r);
    }
  };
  for (int n = 0; n < 3; n++) {
    for (int y = 0; y < o.h; y++) run(o.px.data() + size_t(y) * size_t(o.w) * 4, o.w, 4);
    for (int x = 0; x < o.w; x++) run(o.px.data() + size_t(x) * 4, o.h, size_t(o.w) * 4);
  }
  return o;
}

// The glass, S.w × S.h points and k pixels for each. of: where the picture is, from the glass's corner.
inline Pixels through(const Pixels &sharp, const Pixels &soft, const Box &of, double W, double H, double k, const Glass &g) {
  Pixels o;
  o.w = std::max(1, int(std::ceil(W * k))), o.h = std::max(1, int(std::ceil(H * k))), o.px.resize(size_t(o.w) * size_t(o.h) * 4);
  const double x0 = g.flat[0] ? -90 : 0, y0 = g.flat[1] ? -90 : 0, hx = (W + (g.flat[2] ? 90 : 0) - x0) / 2, hy = (H + (g.flat[3] ? 90 : 0) - y0) / 2;
  const double R = std::min({g.round, hx, hy}), B = std::max(1.0, std::min(34.0, std::min(W, H) * 0.55)), span = std::max(g.to - g.from, 0.001), kx = sharp.w / of.w, ky = sharp.h / of.h;
  const auto soften = [](double v) { return v = std::clamp(v, 0.0, 1.0), v * v * (3 - 2 * v); };
  struct Spot { size_t o; float a, b, c, d; };
  const auto spot = [&](double x, double y) { // between four pixels
    const double u = std::clamp((x - of.x) * kx - 0.5, 0.0, sharp.w - 1.001), v = std::clamp((y - of.y) * ky - 0.5, 0.0, sharp.h - 1.001);
    const int i = int(u), j = int(v);
    const float s = float(u - i), t = float(v - j);
    return Spot{(size_t(j) * size_t(sharp.w) + size_t(i)) * 4, (1 - s) * (1 - t), s * (1 - t), (1 - s) * t, s * t};
  };
  const size_t down = size_t(sharp.w) * 4;
  const uint8_t *const A = sharp.px.data(), *const Z = soft.px.data();
  const auto see = [&](const Spot &p, size_t c, float f) {
    const auto of1 = [&](const uint8_t *q) { return q += p.o + c, q[0] * p.a + q[4] * p.b + q[down] * p.c + q[down + 4] * p.d; };
    return f > 0.995f ? of1(Z) : of1(A) * (1 - f) + of1(Z) * f;
  };
  const float tint = float(g.tint[3]), rich = float(g.rich);
  for (int j = 0; j < o.h; j++) {
    const double y = (j + 0.5) / k, cy = y - y0 - hy, sy = cy < 0 ? -1 : 1, qy = std::fabs(cy) - hy + R;
    uint8_t *to = o.px.data() + size_t(j) * size_t(o.w) * 4;
    for (int i = 0; i < o.w; i++, to += 4) {
      const double x = (i + 0.5) / k;
      float dark = 1;
      if (g.melts >= 0) {
        const double part = g.melts == 0 ? y / H : g.melts == 1 ? 1 - y / H : g.melts == 2 ? x / W : 1 - x / W;
        dark = float(soften((part - g.from) / span));
        if (dark < 0.002f) { to[0] = to[1] = to[2] = 0, to[3] = 255; continue; }
      }
      const double cx = x - x0 - hx, sx = cx < 0 ? -1 : 1, qx = std::fabs(cx) - hx + R, ox = std::max(qx, 0.0), oy = std::max(qy, 0.0);
      const double d = R - std::sqrt(ox * ox + oy * oy) - std::min(std::max(qx, qy), 0.0), e = std::clamp(d / B, 0.0, 1.0); // how far in from the rim
      float v[3], lit = 0;
      if (e >= 1) {
        const Spot p = spot(x, y);
        for (size_t c = 0; c < 3; c++) v[c] = see(p, c, float(g.frost));
      } else { // the rim gathers what's further in, and lets go of it softly
        double nx = 0, ny = 0;
        if (qx > 0 && qy > 0) { const double l = std::max(1e-6, std::sqrt(ox * ox + oy * oy)); nx = sx * ox / l, ny = sy * oy / l; }
        else if (qx > qy) nx = sx;
        else ny = sy;
        const float f = float(g.frost * (0.35 + 0.65 * soften((e - 0.1) / 0.9)));
        double vx = nx + cx / hx * 0.55 * (1 - std::fabs(nx)), vy = ny + cy / hy * 0.55 * (1 - std::fabs(ny));
        const double l = std::max(1e-6, std::sqrt(vx * vx + vy * vy)), w = (1 - e * e * (3 - 2 * e)) * B * 1.55 / l, apart[3] = {1.07, 1, 0.93};
        vx *= w, vy *= w;
        for (size_t c = 0; c < 3; c++) v[c] = see(spot(x - vx * apart[c], y - vy * apart[c]), c, f);
        const double s = (-nx - 1.3 * ny) / 1.64, s2 = s * s, line = soften((1.6 - d) / 1.4);
        lit = float((line * (0.3 + 0.6 * s2) + std::exp(-std::max(0.0, d) / 3) * 0.2 + std::exp(-std::max(0.0, d) / 9) * 0.1 * s2) * g.light);
      }
      const float grey = v[2] * 0.3f + v[1] * 0.59f + v[0] * 0.11f;
      for (size_t c = 0; c < 3; c++) {
        float n = std::clamp((grey + (v[c] - grey) * 1.5f) * rich, 0.f, 255.f);
        n += (float(g.tint[2 - c]) * 255 - n) * tint, n += (255 - n) * lit;
        to[c] = uint8_t(std::clamp(n * dark + 0.5f, 0.f, 255.f));
      }
      to[3] = 255;
    }
  }
  return o;
}

} // namespace td::lens
