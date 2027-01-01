// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A window selection must never become a monitor selection, including after a resize or a failed pick.
#pragma once
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <string_view>
#include <utility>

namespace td::windowcapture {
inline uint64_t source(std::string_view s) {
  if (s.substr(0, 7) != "window:" || s.size() > 48) return 0;
  s.remove_prefix(7);
  const auto colon = s.find(':');
  if (colon == s.npos || !colon || colon + 1 == s.size() || s.find_first_not_of("0123456789", colon + 1) != s.npos) return 0;
  uint64_t n = 0;
  auto r = std::from_chars(s.data(), s.data() + colon, n);
  return r.ec == std::errc{} && r.ptr == s.data() + colon && n <= UINT32_MAX ? n : 0;
}

inline bool portal(std::string_view s) {
  return s.substr(0, 14) == "portal:window:" && s.size() > 14 && s.size() < 32 && s.find_first_not_of("0123456789", 14) == s.npos;
}

// Follow the source, within the sender's limits, as linux/share.cpp does.
inline std::pair<int,int> fit(double width, double height, int maxW, int maxH, bool hevc) {
  if (!(width > 0 && height > 0 && width <= 65536 && height <= 65536)) return {};
  const double by = std::min({1., maxW > 0 ? maxW / width : 1., maxH > 0 ? maxH / height : 1.});
  int w = std::max(2, int(std::lround(width * by)) & ~1), h = std::max(2, int(std::lround(height * by)) & ~1);
  while (hevc && (w < 160 || h < 160) && w < 4096 && h < 4096) w *= 2, h *= 2;
  return {w,h};
}
} // namespace td::windowcapture
