// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A received camera's pictures as the Camera tab and the virtual camera take them, turned and mirrored: shared/vcam-feed.js.
//   frame()    1280x720 NV12 (BT.601, limited range), the whole picture in it, black around it
//   preview()  a JPEG 480 wide
#pragma once
#include "screen.h"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <string>
#include <vector>

namespace td {
namespace camout {

constexpr int kWidth = 1280, kHeight = 720, kPreview = 480;

// Where along one side of a plane `n` long each of `count` places comes from, and how far to the next one (of 256).
struct Steps {
  std::vector<int> at, next, part;
  Steps(int count, int n, bool back) : at(size_t(count)), next(size_t(count)), part(size_t(count)) {
    for (int k = 0; k < count; k++) {
      double u = (k + 0.5) / count;
      if (back) u = 1 - u;
      const double x = std::max(0.0, std::min(u * n - 0.5, double(n - 1)));
      const int i = int(x);
      at[size_t(k)] = i, next[size_t(k)] = std::min(i + 1, n - 1), part[size_t(k)] = int((x - i) * 256 + 0.5);
    }
  }
};

// One plane of w×h, turned, into tw×th at `to`. step: bytes from one to the next, in each.
inline void plane(const uint8_t *from, int stride, int step, int w, int h, int quarter, bool mirror, uint8_t *to, int toStride, int toStep, int tw, int th) {
  const bool side = quarter & 1;
  // Along what comes out: across, then down. A quarter: across goes up the picture, down goes along it.
  const Steps across(tw, side ? h : w, mirror != (quarter == 1 || quarter == 2)), down(th, side ? w : h, quarter == 2 || quarter == 3);
  const int a = side ? stride : step, d = side ? step : stride;
  for (int y = 0; y < th; y++) {
    const uint8_t *r0 = from + ptrdiff_t(down.at[size_t(y)]) * d, *r1 = from + ptrdiff_t(down.next[size_t(y)]) * d;
    const int fy = down.part[size_t(y)];
    uint8_t *o = to + ptrdiff_t(y) * toStride;
    for (int x = 0; x < tw; x++, o += toStep) {
      const ptrdiff_t x0 = ptrdiff_t(across.at[size_t(x)]) * a, x1 = ptrdiff_t(across.next[size_t(x)]) * a;
      const int fx = across.part[size_t(x)];
      const int top = r0[x0] * (256 - fx) + r0[x1] * fx, low = r1[x0] * (256 - fx) + r1[x1] * fx;
      *o = uint8_t((top * (256 - fy) + low * fy + (1 << 15)) >> 16);
    }
  }
}

inline uint8_t byte(double v) { return uint8_t(std::max(0.0, std::min(255.0, std::round(v)))); }

// BT.709's numbers as BT.601 has them; two by two luma to one chroma. uv: u and v side by side.
inline void from709(uint8_t *y, int ys, uint8_t *uv, int cs, int w, int h) {
  for (int r = 0; r < h; r++)
    for (int x = 0; x < w; x++) {
      const uint8_t *c = uv + ptrdiff_t(r / 2) * cs + (x / 2) * 2;
      uint8_t &l = y[ptrdiff_t(r) * ys + x];
      l = byte(l + 0.101579 * (c[0] - 128) * 219 / 224 + 0.196076 * (c[1] - 128) * 219 / 224);
    }
  for (int r = 0; r < h / 2; r++)
    for (int x = 0; x < w / 2; x++) {
      uint8_t *c = uv + ptrdiff_t(r) * cs + x * 2;
      const double u = c[0] - 128, v = c[1] - 128;
      c[0] = byte(128 + 0.989854 * u - 0.110653 * v), c[1] = byte(128 - 0.072453 * u + 0.983398 * v);
    }
}

inline void frame(const Pixels &p, int rotate, bool mirror, uint8_t *out) {
  const int q = (rotate / 90) & 3;
  const int tw = q & 1 ? p.h : p.w, th = q & 1 ? p.w : p.h;
  const double k = std::min(double(kWidth) / tw, double(kHeight) / th);
  // On even places, as a chroma pixel covers two by two.
  const int w = std::max(2, int(tw * k + 0.5) & ~1), h = std::max(2, int(th * k + 0.5) & ~1), x = ((kWidth - w) / 2) & ~1, y = ((kHeight - h) / 2) & ~1;
  uint8_t *uv = out + kWidth * kHeight;
  if (w < kWidth || h < kHeight) memset(out, 16, size_t(kWidth) * kHeight), memset(uv, 128, size_t(kWidth) * kHeight / 2);
  plane(p.y, p.yStride, 1, p.w, p.h, q, mirror, out + y * kWidth + x, kWidth, 1, w, h);
  uint8_t *c = uv + y / 2 * kWidth + x;
  plane(p.u, p.cStride, p.cStep, p.w / 2, p.h / 2, q, mirror, c, kWidth, 2, w / 2, h / 2);
  plane(p.v, p.cStride, p.cStep, p.w / 2, p.h / 2, q, mirror, c + 1, kWidth, 2, w / 2, h / 2);
  if (p.bt709) from709(out + y * kWidth + x, kWidth, c, kWidth, w, h);
}

// A baseline JPEG of a picture in Y, U and V of the full range, chroma of half the size. Both sides even.
class Jpeg {
public:
  Jpeg(const std::vector<uint8_t> &y, const std::vector<uint8_t> &u, const std::vector<uint8_t> &v, int w, int h, int quality) {
    static const uint8_t luma[64] = {16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
      18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99};
    static const uint8_t chroma[64] = {17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
      99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99};
    const int scale = quality < 50 ? 5000 / quality : 200 - quality * 2;
    for (int k = 0; k < 64; k++) quant_[0][k] = std::max(1, std::min(255, (luma[k] * scale + 50) / 100)), quant_[1][k] = std::max(1, std::min(255, (chroma[k] * scale + 50) / 100));
    for (int f = 0; f < 8; f++)
      for (int x = 0; x < 8; x++) cos_[f][x] = float(std::cos((2 * x + 1) * f * 3.14159265358979323846 / 16) * (f ? 0.5 : 0.35355339059327376));

    put({0xff, 0xd8, 0xff, 0xe0, 0, 16, 'J', 'F', 'I', 'F', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0});
    for (int t = 0; t < 2; t++) {
      put({0xff, 0xdb, 0, 67, t});
      for (int k = 0; k < 64; k++) put({quant_[t][zigzag()[k]]});
    }
    put({0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1});
    table(0x00, dcCounts(0), dcValues()), table(0x10, acCounts(0), acValues(0)), table(0x01, dcCounts(1), dcValues()), table(0x11, acCounts(1), acValues(1));
    put({0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0});
    int last[3] = {0, 0, 0};
    for (int r = 0; r < h; r += 16)
      for (int c = 0; c < w; c += 16) {
        for (int k = 0; k < 4; k++) block(y, w, h, c + (k & 1) * 8, r + (k >> 1) * 8, 0, last[0]);
        block(u, w / 2, h / 2, c / 2, r / 2, 1, last[1]);
        block(v, w / 2, h / 2, c / 2, r / 2, 1, last[2]);
      }
    if (bits_) add(0x7f, 7);
    put({0xff, 0xd9});
  }
  std::string out;

private:
  static const uint8_t *zigzag() {
    static const uint8_t z[64] = {0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
      35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63};
    return z;
  }
  // The standard's own tables (T.81, annex K.3).
  static const uint8_t *dcCounts(int t) {
    static const uint8_t c[2][16] = {{0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0}, {0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0}};
    return c[t];
  }
  static const uint8_t *dcValues() {
    static const uint8_t v[12] = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11};
    return v;
  }
  static const uint8_t *acCounts(int t) {
    static const uint8_t c[2][16] = {{0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d}, {0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77}};
    return c[t];
  }
  static const uint8_t *acValues(int t) {
    static const uint8_t v[2][162] = {
      {0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
        0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
        0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
        0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
        0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
        0xf9, 0xfa},
      {0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
        0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
        0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
        0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
        0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
        0xf9, 0xfa}};
    return v[t];
  }

  void put(std::initializer_list<int> l) { for (int x : l) out += char(uint8_t(x)); }
  void table(int id, const uint8_t *counts, const uint8_t *values) {
    int n = 0, code = 0, k = 0;
    for (int i = 0; i < 16; i++) n += counts[i];
    put({0xff, 0xc4, (n + 19) >> 8, (n + 19) & 255, id});
    for (int i = 0; i < 16; i++) put({counts[i]});
    for (int i = 0; i < n; i++) put({values[i]});
    for (int len = 1; len <= 16; len++, code <<= 1)
      for (int i = 0; i < counts[len - 1]; i++, k++, code++) codes_[id >> 4][id & 1][values[k]] = {uint16_t(code), uint8_t(len)};
  }
  void add(uint32_t v, int n) {
    hold_ = hold_ << n | (v & ((1u << n) - 1)), bits_ += n;
    while (bits_ >= 8) {
      const uint8_t b = uint8_t(hold_ >> (bits_ - 8));
      out += char(b), bits_ -= 8;
      if (b == 0xff) out += '\0';
    }
  }
  void code(int kind, int t, int v) { add(codes_[kind][t][v].bits, codes_[kind][t][v].len); }
  static int size(int v) {
    int n = 0;
    for (v = std::abs(v); v; v >>= 1) n++;
    return n;
  }
  void value(int v, int n) { if (n) add(uint32_t(v < 0 ? v + (1 << n) - 1 : v), n); }
  void block(const std::vector<uint8_t> &p, int w, int h, int x, int y, int t, int &last) {
    float in[8][8], half[8][8];
    for (int r = 0; r < 8; r++) {
      const uint8_t *row = p.data() + size_t(std::min(y + r, h - 1)) * size_t(w);
      for (int c = 0; c < 8; c++) in[r][c] = float(row[std::min(x + c, w - 1)]) - 128;
    }
    for (int r = 0; r < 8; r++)
      for (int f = 0; f < 8; f++) {
        float s = 0;
        for (int c = 0; c < 8; c++) s += in[r][c] * cos_[f][c];
        half[r][f] = s;
      }
    int q[64];
    for (int g = 0; g < 8; g++)
      for (int f = 0; f < 8; f++) {
        float s = 0;
        for (int r = 0; r < 8; r++) s += half[r][f] * cos_[g][r];
        q[g * 8 + f] = int(std::lround(s / float(quant_[t][g * 8 + f])));
      }
    const int d = q[0] - last, n = size(d);
    last = q[0];
    code(0, t, n), value(d, n);
    int zeros = 0;
    for (int k = 1; k < 64; k++) {
      const int v = q[zigzag()[k]];
      if (!v) { zeros++; continue; }
      for (; zeros > 15; zeros -= 16) code(1, t, 0xf0);
      const int m = size(v);
      code(1, t, zeros << 4 | m), value(v, m), zeros = 0;
    }
    if (zeros) code(1, t, 0);
  }

  struct Code { uint16_t bits = 0; uint8_t len = 0; };
  Code codes_[2][2][256];
  int quant_[2][64];
  float cos_[8][8];
  uint64_t hold_ = 0;
  int bits_ = 0;
};

inline std::string preview(const Pixels &p, int rotate, bool mirror) {
  const int q = (rotate / 90) & 3;
  const int tw = q & 1 ? p.h : p.w, th = q & 1 ? p.w : p.h;
  const int w = kPreview, h = std::max(2, int(double(kPreview) * th / tw / 2 + 0.5) * 2);
  std::vector<uint8_t> y(size_t(w) * h), uv(size_t(w) * h / 2), u(size_t(w) * h / 4), v(u.size());
  plane(p.y, p.yStride, 1, p.w, p.h, q, mirror, y.data(), w, 1, w, h);
  plane(p.u, p.cStride, p.cStep, p.w / 2, p.h / 2, q, mirror, uv.data(), w, 2, w / 2, h / 2);
  plane(p.v, p.cStride, p.cStep, p.w / 2, p.h / 2, q, mirror, uv.data() + 1, w, 2, w / 2, h / 2);
  if (p.bt709) from709(y.data(), w, uv.data(), w, w, h);
  uint8_t full[2][256]; // a JPEG has the full range
  for (int k = 0; k < 256; k++) full[0][k] = byte((k - 16) * 255.0 / 219), full[1][k] = byte((k - 128) * 255.0 / 224 + 128);
  for (auto &x : y) x = full[0][x];
  for (size_t k = 0; k < u.size(); k++) u[k] = full[1][uv[k * 2]], v[k] = full[1][uv[k * 2 + 1]];
  return Jpeg(y, u, v, w, h, 70).out;
}

} // namespace camout
} // namespace td
