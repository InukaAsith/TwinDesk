// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What JavaScript does with text and values where the engine has to do the same.
#pragma once
#include "json.h"

namespace td {
namespace js {

inline std::string cut(const std::string &s, size_t units) { // slice(0, units), as JavaScript counts
  size_t k = 0;
  for (size_t n = 0; k < s.size(); n++) {
    const uint8_t c = uint8_t(s[k]);
    const size_t len = c < 0x80 ? 1 : c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4;
    if (len == 4 && ++n > units) break;
    if (n >= units) break;
    k += len;
  }
  return s.substr(0, k);
}
inline std::string str(const Json &v) { // String(v)
  if (v.kind() != Json::Array) return v.kind() == Json::String ? v.s() : v.kind() == Json::Object ? "[object Object]" : v.text();
  std::string o;
  for (size_t k = 0; k < v.list().size(); k++) o += (k ? "," : "") + (v.at(k).kind() == Json::Null ? "" : str(v.at(k)));
  return o;
}
// a < b for texts: by UTF-16 units, where the letters beyond the first 65,536 come before U+E000.
inline bool before(const std::string &a, const std::string &b) {
  const auto n = size_t(std::mismatch(a.begin(), a.begin() + ptrdiff_t(std::min(a.size(), b.size())), b.begin()).first - a.begin());
  if (n == a.size() || n == b.size()) return a.size() < b.size();
  const uint8_t x = uint8_t(a[n]), y = uint8_t(b[n]);
  const auto rank = [](uint8_t c) { return c >= 0xf0 ? 0xed00 + c : c << 8; };
  return rank(x) < rank(y);
}
inline bool truthy(const Json &v) { return v.kind() == Json::Array || v.kind() == Json::Object || bool(v); }

// buf.toString('utf8'): each broken part of a letter becomes U+FFFD.
inline std::string utf8(std::string_view s) {
  std::string o;
  for (size_t k = 0; k < s.size();) {
    const uint8_t c = uint8_t(s[k]);
    size_t need = c < 0x80 ? 0 : c >= 0xc2 && c <= 0xdf ? 1 : c >= 0xe0 && c <= 0xef ? 2 : c >= 0xf0 && c <= 0xf4 ? 3 : 9, len = 1;
    if (need != 9) {
      uint8_t low = c == 0xe0 ? 0xa0 : c == 0xf0 ? 0x90 : 0x80, high = c == 0xed ? 0x9f : c == 0xf4 ? 0x8f : 0xbf;
      for (; need && k + len < s.size() && uint8_t(s[k + len]) >= low && uint8_t(s[k + len]) <= high; need--) len++, low = 0x80, high = 0xbf;
    }
    if (need) o += "\xef\xbf\xbd";
    else o.append(s.substr(k, len));
    k += len;
  }
  return o;
}

// a.localeCompare(b) for names in a list: signs, digits, Latin letters, the rest by number; then accents, then small before big.
inline int compare(const std::string &a, const std::string &b) {
  static const std::string signs = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789";
  // À..ž: which letter each is, two for the ones that are two
  static const char *base[] = {"a","a","a","a","a","a","ae","c","e","e","e","e","i","i","i","i","d","n","o","o","o","o","o","\1","o","u","u","u","u","y","th","ss"};
  static const std::string ext = "aaaaaaccccccccddddeeeeeeeeeegggggggghhhhiiiiiiiiiiiijjkkkllllllllllnnnnnnnnnoooooooorrrrrrssssssssttttttuuuuuuuuuuuuwwyyyzzzzzz";
  struct Key {
    std::vector<uint32_t> letters, accents, big;
  };
  const auto key = [&](const std::string &s) {
    Key o;
    for (size_t k = 0; k < s.size();) {
      const uint8_t c = uint8_t(s[k]);
      const size_t len = c < 0x80 ? 1 : c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4;
      uint32_t u = len == 1 ? c : c & (0xff >> (len + 1));
      for (size_t n = 1; n < len; n++) u = u << 6 | (k + n < s.size() ? uint8_t(s[k + n]) & 63u : 0);
      k += len;
      const auto letter = [&](char l, uint32_t accent, bool big) { o.letters.push_back(0x10000000 + uint32_t(l)), o.accents.push_back(accent), o.big.push_back(big); };
      if (u < 32 || u == 127) continue;
      if (u == 0x2019 || u == 0x2018) u = '\'';
      if (u == 0xa0) u = ' ';
      if (u < 128 && isalpha(int(u))) letter(char(u | 32), 0, u < 'a');
      else if (u < 128) o.letters.push_back(uint32_t(signs.find(char(u)) + 1) << 21), o.accents.push_back(0), o.big.push_back(0);
      else if (u >= 0xc0 && u <= 0xff && u != 0xd7 && u != 0xf7) for (const char *l = u == 0xff ? "y" : base[u - (u >= 0xe0 ? 0xe0 : 0xc0)]; *l; l++) letter(*l, u | 32, u < 0xdf);
      else if (u >= 0x100 && u < 0x100 + ext.size()) letter(ext[u - 0x100], u & ~1u, !(u & 1));
      else if ((u >= 0x2000 && u < 0x2c00) || (u >= 0x1f000 && u < 0x20000)) o.letters.push_back((uint32_t(signs.find('~') + 1) << 21) + u), o.accents.push_back(0), o.big.push_back(0); // pictures, arrows
      else o.letters.push_back(0x20000000 + u), o.accents.push_back(0), o.big.push_back(0);
    }
    return o;
  };
  const Key x = key(a), y = key(b);
  if (x.letters != y.letters) return x.letters < y.letters ? -1 : 1;
  if (x.accents != y.accents) return x.accents < y.accents ? -1 : 1;
  return x.big == y.big ? 0 : x.big < y.big ? -1 : 1;
}

// How long JavaScript says a text is: in UTF-16 units.
inline size_t length(std::string_view s) {
  size_t n = 0;
  for (const char c : s) n += (uint8_t(c) & 0xc0) != 0x80, n += uint8_t(c) >= 0xf0;
  return n;
}

inline std::string base64(std::string_view b) {
  static const char l[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string o;
  o.reserve((b.size() + 2) / 3 * 4);
  for (size_t k = 0; k < b.size(); k += 3) {
    const size_t n = std::min<size_t>(3, b.size() - k);
    const uint32_t v = uint32_t(uint8_t(b[k])) << 16 | (n > 1 ? uint32_t(uint8_t(b[k + 1])) << 8 : 0) | (n > 2 ? uint8_t(b[k + 2]) : 0);
    o += l[v >> 18], o += l[v >> 12 & 63], o += n > 1 ? l[v >> 6 & 63] : '=', o += n > 2 ? l[v & 63] : '=';
  }
  return o;
}
// Buffer.from(s, 'base64'): what isn't a letter of it is passed over, = ends it, - and _ are taken too.
inline std::string unbase64(std::string_view s) {
  std::string o;
  o.reserve(s.size() / 4 * 3 + 2);
  uint32_t v = 0;
  int bits = 0;
  for (const char c : s) {
    int d;
    if (c >= 'A' && c <= 'Z') d = c - 'A';
    else if (c >= 'a' && c <= 'z') d = c - 'a' + 26;
    else if (c >= '0' && c <= '9') d = c - '0' + 52;
    else if (c == '+' || c == '-') d = 62;
    else if (c == '/' || c == '_') d = 63;
    else if (c == '=') break;
    else continue;
    v = v << 6 | uint32_t(d), bits += 6;
    if (bits >= 8) bits -= 8, o += char(v >> bits & 255);
  }
  return o;
}

} // namespace js
} // namespace td
