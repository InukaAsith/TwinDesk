// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/imgsize.js: a picture's width and height from its first bytes, before anything decodes it. A few KB from another device can
// decode to gigabytes. PNG, JPEG, GIF, WebP, BMP.
#pragma once
#include "js.h"
#include <optional>

namespace td::imgsize {

constexpr double kIcon = 1024 * 1024, kPhoto = 120e6;

struct Size {
  double w = 0, h = 0;
};
inline std::optional<Size> size(std::string_view b) {
  if (b.size() < 24) return {};
  const auto at = [&](size_t k) { return uint32_t(uint8_t(b[k])); };
  const auto le16 = [&](size_t k) { return at(k) | at(k + 1) << 8; };
  const auto le24 = [&](size_t k) { return le16(k) | at(k + 2) << 16; };
  const auto le32 = [&](size_t k) { return le24(k) | at(k + 3) << 24; };
  const auto be16 = [&](size_t k) { return at(k) << 8 | at(k + 1); };
  const auto be32 = [&](size_t k) { return be16(k) << 16 | be16(k + 2); };
  if (be32(0) == 0x89504e47 && be32(4) == 0x0d0a1a0a && b.substr(12, 4) == "IHDR") return Size{double(be32(16)), double(be32(20))};
  if (b.substr(0, 4) == "GIF8") return Size{double(le16(6)), double(le16(8))};
  if (b.substr(0, 2) == "BM" && b.size() >= 26) {
    if (le32(14) == 12) return Size{double(le16(18)), double(le16(20))};
    return Size{double(int32_t(le32(18))), std::fabs(double(int32_t(le32(22))))}; // a height below 0: from the top down
  }
  if (b.substr(0, 4) == "RIFF" && b.substr(8, 4) == "WEBP" && b.size() >= 30) {
    const auto kind = b.substr(12, 4);
    if (kind == "VP8 ") return Size{double(le16(26) & 0x3fff), double(le16(28) & 0x3fff)};
    if (kind == "VP8L") return Size{double((le32(21) & 0x3fff) + 1), double((le32(21) >> 14 & 0x3fff) + 1)};
    if (kind == "VP8X") return Size{double(le24(24) + 1), double(le24(27) + 1)};
    return {};
  }
  if (at(0) == 0xff && at(1) == 0xd8) { // the first frame's header
    for (size_t k = 2; k + 9 < b.size();) {
      const uint32_t m = at(k + 1);
      if (at(k) != 0xff || m == 0xff) { k++; continue; }
      if (m == 0xd8 || m == 1 || (m >= 0xd0 && m <= 0xd7)) { k += 2; continue; }
      const uint32_t len = be16(k + 2);
      if (m >= 0xc0 && m <= 0xcf && m != 0xc4 && m != 0xc8 && m != 0xcc) return Size{double(be16(k + 7)), double(be16(k + 5))};
      if (len < 2) return {};
      k += 2 + len;
    }
  }
  return {};
}
inline bool fits(std::string_view b, double pixels) {
  const auto s = size(b);
  return s && s->w > 0 && s->h > 0 && s->w * s->h <= pixels;
}
inline bool urlFits(const std::string &url, double pixels) { // of a small one: all of it is decoded
  const size_t at = url.find("base64,");
  return url.rfind("data:image/", 0) == 0 && at != url.npos && fits(js::unbase64(std::string_view(url).substr(at + 7)), pixels);
}

} // namespace td::imgsize
