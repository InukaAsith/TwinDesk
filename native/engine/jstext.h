// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What JavaScript's \s, trim() and toLowerCase() do with letters beyond ASCII, for texts people see: titles, names.
#pragma once
#include "json.h"
#include <cstdint>
#include <functional>
#include <string>
#include <string_view>

namespace td::js {

// The letter at k, and how many bytes it has. The text is UTF-8 that JSON checked.
inline uint32_t letter(std::string_view s, size_t k, size_t &len) {
  const uint8_t c = uint8_t(s[k]);
  len = c < 0x80 ? 1 : c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4;
  if (k + len > s.size()) return len = 1, c;
  uint32_t v = len == 1 ? c : c & (0x7f >> len);
  for (size_t n = 1; n < len; n++) v = v << 6 | (uint8_t(s[k + n]) & 0x3f);
  return v;
}
inline bool space(uint32_t c) {
  return c == ' ' || (c >= 9 && c <= 13) || c == 0xa0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200a) || c == 0x2028 || c == 0x2029 || c == 0x202f || c == 0x205f || c == 0x3000 || c == 0xfeff;
}
inline std::string trim(std::string_view s) {
  size_t from = s.size(), to = 0, len;
  for (size_t k = 0; k < s.size(); k += len) if (!space(letter(s, k, len))) from = from == s.size() && !to ? k : from, to = k + len;
  return to ? std::string(s.substr(from, to - from)) : std::string();
}
// .replace(/\s+/g, ' ').trim(), after what `as` makes of each letter: 0 as it is, 1 left out, 2 a space.
inline std::string squeeze(std::string_view s, const std::function<int(uint32_t)> &as) {
  std::string o;
  bool gap = false;
  size_t len;
  for (size_t k = 0; k < s.size(); k += len) {
    const uint32_t c = letter(s, k, len);
    const int how = as(c);
    if (how == 1) continue;
    if (how == 2 || space(c)) { gap = !o.empty(); continue; }
    if (gap) o += ' ', gap = false;
    o += s.substr(k, len);
  }
  return o;
}

// Date.parse of what programs write (2026-01-02T03:04:05.678Z); 0: not one.
inline int64_t when(const Json &v) {
  if (v.kind() != Json::String) return 0;
  const std::string &s = v.s();
  size_t k = 0;
  const auto num = [&](size_t digits, int &o) {
    o = 0;
    for (size_t n = 0; n < digits; n++, k++) {
      if (k >= s.size() || s[k] < '0' || s[k] > '9') return false;
      o = o * 10 + (s[k] - '0');
    }
    return true;
  };
  const auto is = [&](char c) { return k < s.size() && s[k] == c && (k++, true); };
  int y, m, d, h = 0, min = 0, sec = 0, ms = 0, off = 0;
  if (!num(4, y) || !is('-') || !num(2, m) || !is('-') || !num(2, d) || !is('T') || !num(2, h) || !is(':') || !num(2, min)) return 0;
  if (is(':')) {
    if (!num(2, sec)) return 0;
    if (is('.')) {
      int n = 0, scale = 100;
      for (; k < s.size() && s[k] >= '0' && s[k] <= '9'; k++, n++) ms += (s[k] - '0') * scale, scale /= 10;
      if (!n) return 0;
    }
  }
  if (!is('Z')) {
    const bool minus = is('-');
    int oh, om;
    if ((!minus && !is('+')) || !num(2, oh) || !is(':') || !num(2, om) || oh > 23 || om > 59) return 0;
    off = (minus ? -1 : 1) * (oh * 60 + om);
  }
  if (k != s.size() || m < 1 || m > 12 || d < 1 || d > 31 || min > 59 || sec > 59 || h > 24 || (h == 24 && (min || sec || ms))) return 0;
  // Days since 1970 (Howard Hinnant's).
  const int yy = m <= 2 ? y - 1 : y, era = yy / 400, yoe = yy - era * 400, doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const int64_t day = int64_t(era) * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468;
  return ((day * 24 + h) * 60 + min - off) * 60000 + sec * 1000 + ms;
}

} // namespace td::js
