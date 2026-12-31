// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What JavaScript's \s, trim() and toLowerCase() do with letters beyond ASCII, for texts people see: titles, names.
#pragma once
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

} // namespace td::js
