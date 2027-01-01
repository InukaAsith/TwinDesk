// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "png.h"
#include "cliprules.h"
#include "crypto.h"
#include "js.h"
#include <cmath>
#include <vector>
#ifndef _WIN32 // there: windows/png_win.cpp opens and writes
#include <png.h>
#endif

namespace td::png {

// Down to its end mark: libpng and WIC are content without it, Electron isn't.
bool whole(const std::string &s) {
  for (size_t at = 8; at + 8 <= s.size();) {
    if (!s.compare(at + 4, 4, "IEND")) return true;
    const auto b = [&](size_t k) { return size_t(uint8_t(s[at + k])); };
    const size_t n = b(0) << 24 | b(1) << 16 | b(2) << 8 | b(3);
    if (s.size() - at < 12 || s.size() - at - 12 < n) return false;
    at += n + 12;
  }
  return false;
}

#ifndef _WIN32
Ptr open(const std::string &file) {
  if (!clip::fits(file) || !whole(file)) return nullptr;
  png_image i = {};
  i.version = PNG_IMAGE_VERSION;
  if (!png_image_begin_read_from_memory(&i, file.data(), file.size())) return nullptr;
  i.format = PNG_FORMAT_BGRA;
  const auto b = std::make_shared<Bitmap>(Bitmap{i.width, i.height, std::string(size_t(i.width) * i.height * 4, 0)});
  if (!png_image_finish_read(&i, nullptr, b->px.data(), 0, nullptr) || PNG_IMAGE_FAILED(i)) return png_image_free(&i), nullptr;
  return b;
}

std::string write(const Bitmap &b, bool quick) {
  png_image i = {};
  i.version = PNG_IMAGE_VERSION, i.width = b.w, i.height = b.h, i.format = PNG_FORMAT_BGRA;
  if (quick) i.flags = PNG_IMAGE_FLAG_FAST;
  std::string o(PNG_IMAGE_PNG_SIZE_MAX(i), 0);
  png_alloc_size_t n = o.size();
  if (!png_image_write_to_memory(&i, o.data(), &n, 0, b.px.data(), 0, nullptr)) return "";
  o.resize(n), o.shrink_to_fit();
  return o;
}
#endif

Ptr sized(const Bitmap &b, unsigned w, unsigned h) { // each new pixel: what it covers of the old, by how much
  struct Part {
    unsigned at;
    float much;
  };
  const auto parts = [](unsigned from, unsigned to) {
    std::vector<std::vector<Part>> l(to);
    const double k = double(from) / to;
    for (unsigned n = 0; n < to; n++) {
      const double a = n * k, z = std::min<double>(from, (n + 1) * k);
      for (unsigned x = unsigned(a); x < from && x < z; x++) l[n].push_back({x, float((std::min<double>(x + 1, z) - std::max<double>(x, a)) / k)});
    }
    return l;
  };
  const auto xs = parts(b.w, w), ys = parts(b.h, h);
  const auto o = std::make_shared<Bitmap>(Bitmap{w, h, std::string(size_t(w) * h * 4, 0)});
  std::vector<float> row(size_t(w) * 4);
  for (unsigned y = 0; y < h; y++) {
    std::fill(row.begin(), row.end(), 0.f);
    for (const Part &v : ys[y]) {
      const auto *const from = reinterpret_cast<const uint8_t *>(b.px.data()) + size_t(v.at) * b.w * 4;
      for (unsigned x = 0; x < w; x++) for (const Part &u : xs[x]) {
        const uint8_t *const p = from + size_t(u.at) * 4;
        const float a = float(p[3]) * u.much * v.much; // a clear pixel's colour doesn't count
        row[x * 4] += p[0] * a, row[x * 4 + 1] += p[1] * a, row[x * 4 + 2] += p[2] * a, row[x * 4 + 3] += a;
      }
    }
    char *to = o->px.data() + size_t(y) * w * 4;
    for (unsigned x = 0; x < w; x++, to += 4) {
      const float a = row[x * 4 + 3];
      for (int c = 0; c < 3; c++) to[c] = char(uint8_t(a > 0 ? std::min(255.f, std::round(row[x * 4 + size_t(c)] / a)) : 0.f));
      to[3] = char(uint8_t(std::min(255.f, std::round(a))));
    }
  }
  return o;
}

std::string look(const Bitmap &b) { // sigOf
  std::string q = sized(b, 16, 16)->px;
  for (char &c : q) c = char(uint8_t(c) >> 4);
  return std::to_string(b.w) + "x" + std::to_string(b.h) + ":" + sha256Hex(q).substr(0, 16);
}

std::string thumb(const Bitmap &b) {
  return "data:image/png;base64," + js::base64(write(*sized(b, unsigned(std::max(1.0, std::floor(40.0 * b.w / b.h))), 40)));
}

} // namespace td::png
