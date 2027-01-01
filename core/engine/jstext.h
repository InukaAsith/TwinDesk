// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// More of what JavaScript does with text: its spaces, its numbers in text, small letters, times of day here.
#pragma once
#include "js.h"
#include "letters.h"
#include <algorithm>
#include <cstdint>
#include <ctime>
#include <functional>
#include <string>
#include <string_view>

namespace td {
namespace js {

inline uint32_t letter(std::string_view s, size_t &k) { // the one at k, and past it
  const uint8_t c = uint8_t(s[k]);
  const size_t len = c < 0x80 ? 1 : c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4;
  uint32_t u = len == 1 ? c : c & (0xffu >> (len + 1));
  for (size_t n = 1; n < len; n++) u = u << 6 | (k + n < s.size() ? uint8_t(s[k + n]) & 63u : 0);
  k = std::min(k + len, s.size());
  return u;
}
// The letter at k, and how many bytes it has. The text is UTF-8 that JSON checked.
inline uint32_t letter(std::string_view s, size_t k, size_t &len) {
  const uint8_t c = uint8_t(s[k]);
  len = c < 0x80 ? 1 : c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4;
  if (k + len > s.size()) return len = 1, c;
  uint32_t v = len == 1 ? c : c & (0x7f >> len);
  for (size_t n = 1; n < len; n++) v = v << 6 | (uint8_t(s[k + n]) & 0x3f);
  return v;
}
inline void add(std::string &o, uint32_t v) {
  if (v < 0x80) o += char(v);
  else if (v < 0x800) o += char(0xc0 | v >> 6), o += char(0x80 | (v & 63));
  else if (v < 0x10000) o += char(0xe0 | v >> 12), o += char(0x80 | (v >> 6 & 63)), o += char(0x80 | (v & 63));
  else o += char(0xf0 | v >> 18), o += char(0x80 | (v >> 12 & 63)), o += char(0x80 | (v >> 6 & 63)), o += char(0x80 | (v & 63));
}
inline bool space(uint32_t u) { // \s
  return (u >= 9 && u <= 13) || u == 32 || u == 0xa0 || u == 0x1680 || (u >= 0x2000 && u <= 0x200a) || u == 0x2028 || u == 0x2029 || u == 0x202f || u == 0x205f || u == 0x3000 || u == 0xfeff;
}
inline bool unseen(uint32_t u) { // \p{Cc}, \p{Cf}
  static const std::pair<uint32_t, uint32_t> r[] = {{0, 0x1f}, {0x7f, 0x9f}, {0xad, 0xad}, {0x600, 0x605}, {0x61c, 0x61c}, {0x6dd, 0x6dd}, {0x70f, 0x70f}, {0x890, 0x891}, {0x8e2, 0x8e2}, {0x180e, 0x180e}, {0x200b, 0x200f},
    {0x202a, 0x202e}, {0x2060, 0x2064}, {0x2066, 0x206f}, {0xfeff, 0xfeff}, {0xfff9, 0xfffb}, {0x110bd, 0x110bd}, {0x110cd, 0x110cd}, {0x13430, 0x1343f}, {0x1bca0, 0x1bca3}, {0x1d173, 0x1d17a}, {0xe0001, 0xe0001}, {0xe0020, 0xe007f}};
  return std::any_of(std::begin(r), std::end(r), [&](const auto &x) { return u >= x.first && u <= x.second; });
}
inline std::string trim(std::string_view s) {
  size_t from = std::string_view::npos, to = 0;
  for (size_t k = 0; k < s.size();) {
    const size_t at = k;
    if (!space(letter(s, k))) from = std::min(from, at), to = k;
  }
  return from == std::string_view::npos ? "" : std::string(s.substr(from, to - from));
}
inline std::string flat(std::string_view s) { // s.replace(/\s+/g, ' ').trim()
  std::string o;
  bool gap = false;
  for (size_t k = 0; k < s.size();) {
    const size_t at = k;
    if (space(letter(s, k))) { gap = true; continue; }
    if (gap && !o.empty()) o += ' ';
    gap = false, o.append(s.substr(at, k - at));
  }
  return o;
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

inline std::string lower(std::string_view s) { // toLowerCase()
  std::string o;
  o.reserve(s.size());
  for (size_t k = 0; k < s.size();) {
    if (const char c = s[k]; uint8_t(c) < 0x80) { o += c >= 'A' && c <= 'Z' ? char(c + 32) : c, k++; continue; }
    const uint32_t u = letter(s, k);
    const auto w = std::find_if(std::begin(letters::kLowerWhole), std::end(letters::kLowerWhole), [&](const letters::Whole &x) { return x.from == u; });
    if (w != std::end(letters::kLowerWhole)) { o += w->to; continue; }
    const auto x = std::find_if(std::begin(letters::kLower), std::end(letters::kLower), [&](const letters::Change &r) { return u >= r.from && u <= r.to && (u - r.from) % r.step == 0; });
    add(o, x == std::end(letters::kLower) ? u : uint32_t(int64_t(u) + x->by));
  }
  return o;
}
inline std::string digits(std::string_view s) { // replace(/\D/g, '')
  std::string o;
  for (const char c : s) if (c >= '0' && c <= '9') o += c;
  return o;
}
inline std::string last(const std::string &s, size_t n) { return s.size() > n ? s.substr(s.size() - n) : s; } // slice(-n), of plain letters
inline std::string orNone(const Json &v) { return truthy(v) ? str(v) : ""; } // String(v || '')

// The number a text begins with, as parseFloat reads it; used: how much of it that was. NAN: none.
inline double real(std::string_view s, size_t *used = nullptr) {
  size_t k = 0;
  for (size_t at = 0; at < s.size() && space(letter(s, at));) k = at;
  const bool minus = k < s.size() && s[k] == '-';
  if (k < s.size() && (s[k] == '-' || s[k] == '+')) k++;
  const auto run = [&] { const size_t at = k; while (k < s.size() && s[k] >= '0' && s[k] <= '9') k++; return s.substr(at, k - at); };
  double v = NAN;
  if (s.substr(k, 8) == "Infinity") k += 8, v = INFINITY;
  else {
    std::string_view whole = run(), part;
    if (k < s.size() && s[k] == '.' && (!whole.empty() || (k + 1 < s.size() && s[k + 1] >= '0' && s[k + 1] <= '9'))) k++, part = run();
    if (whole.empty() && part.empty()) return NAN;
    while (whole.size() > 1 && whole[0] == '0') whole.remove_prefix(1);
    std::string plain = (whole.empty() ? "0" : std::string(whole)) + (part.empty() ? "" : "." + std::string(part));
    if (const size_t was = k; k < s.size() && (s[k] == 'e' || s[k] == 'E')) {
      const size_t sign = ++k;
      if (k < s.size() && (s[k] == '-' || s[k] == '+')) k++;
      const std::string_view ten = run();
      if (ten.empty()) k = was;
      else plain += "e" + std::string(s.substr(sign, k - sign));
    }
    Json j;
    if (Json::parse(plain, j)) v = j.num();
  }
  if (used) *used = k;
  return minus ? -v : v;
}
inline double number(const Json &v) { // Number(v) || 0 (a list is the text it makes: [0.3] is 0.3)
  double d = 0;
  if (v.kind() == Json::Number || v.kind() == Json::Bool) d = v.num();
  else if (v.kind() == Json::String || v.kind() == Json::Array) {
    const std::string s = trim(v.kind() == Json::Array ? str(v) : v.s());
    size_t used = 0;
    d = real(s, &used);
    if (used != s.size()) d = 0;
  }
  return std::isnan(d) ? 0 : d;
}

// Date.UTC(y, m (from 0), …), and new Date(y, m, …).getTime(): this computer's own time. A year under 100 is one of the 1900s.
inline int64_t utc(int y, int m, int d, int h, int min, int s) {
  if (y >= 0 && y < 100) y += 1900;
  y -= m < 2; // days since 1970, by years that start in March
  const int64_t era = (y >= 0 ? y : y - 399) / 400, yoe = y - era * 400, doy = (153 * (m + (m > 1 ? -2 : 10)) + 2) / 5 + d - 1;
  const int64_t days = era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468;
  return ((days * 24 + h) * 60 + min) * 60000 + s * 1000;
}
inline int64_t offset(int64_t at) { // here, then: local time less UTC
  const std::time_t t = std::time_t((at - (at % 1000 + 1000) % 1000) / 1000);
  std::tm l{};
#ifdef _WIN32
  if (localtime_s(&l, &t)) return 0;
#else
  if (!localtime_r(&t, &l)) return 0;
#endif
  return utc(l.tm_year + 1900, l.tm_mon, l.tm_mday, l.tm_hour, l.tm_min, l.tm_sec) - int64_t(t) * 1000;
}
inline int64_t local(int y, int m, int d, int h, int min, int s) { // twice or never, as a clock is changed: as before that
  const int64_t t = utc(y, m, d, h, min, s), before = t - offset(t - 86400000), after = t - offset(t + 86400000);
  return offset(before) == t - before || offset(after) != t - after ? before : after;
}
// "20261227T161532": in the phone's own time, or with zoned a Z or an offset after it. false: not a real one (a month of 13 would
// otherwise roll over into another day).
inline bool stamp(std::string_view v, bool zoned, int64_t &at) {
  const auto two = [&](size_t k) { return (v[k] - '0') * 10 + v[k + 1] - '0'; };
  const auto all = [&](size_t k, size_t n) { return v.size() >= k + n && v.substr(k, n).find_first_not_of("0123456789") == std::string_view::npos; };
  if (v.size() < 15 || !all(0, 8) || v[8] != 'T' || !all(9, 6)) return false;
  const std::string_view zone = v.substr(15);
  const bool z = zone == "Z", away = zone.size() == 5 && (zone[0] == '+' || zone[0] == '-') && all(16, 4);
  if (!zone.empty() && (!zoned || (!z && !away))) return false;
  const int y = two(0) * 100 + two(2), m = two(4) - 1, d = two(6), h = two(9), min = two(11), s = two(13);
  const bool leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
  const int days[] = {31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (m < 0 || m > 11 || d < 1 || d > days[m] || h > 23 || min > 59 || s > 59 || (away && (two(16) > 14 || two(18) > 59))) return false;
  at = zone.empty() ? local(y, m, d, h, min, s) : utc(y, m, d, h, min, s) - (away ? (zone[0] == '-' ? -1 : 1) * (two(16) * 60 + two(18)) * 60000 : 0);
  return true;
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

} // namespace js
} // namespace td
