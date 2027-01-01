// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Names in web addresses, as JavaScript has them.
#pragma once
#include "crypto.h"
#include "js.h"
#include <map>

namespace td {
namespace uri {

inline std::string encode(const std::string &s) { // encodeURIComponent
  std::string o;
  for (const char c : s) {
    if ((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c && strchr("-_.!~*'()", c))) o += c;
    else o += '%', o += "0123456789ABCDEF"[uint8_t(c) >> 4], o += "0123456789ABCDEF"[uint8_t(c) & 15];
  }
  return o;
}
inline std::string decode(const std::string &s) { // decodeURIComponent; "": it can't be
  std::string o;
  for (size_t k = 0; k < s.size(); k++) {
    if (s[k] != '%') {
      o += s[k];
      continue;
    }
    const std::string b = k + 3 <= s.size() ? unhex(s.substr(k + 1, 2)) : "";
    if (b.empty()) return "";
    o += b, k += 2;
  }
  return js::utf8(o) == o ? o : "";
}
inline std::map<std::string, std::string> query(const std::string &s) { // a=1&b=2; the first of a name counts
  std::map<std::string, std::string> o;
  for (size_t at = 0; at < s.size();) {
    const size_t e = std::min(s.find('&', at), s.size());
    const std::string one = s.substr(at, e - at);
    const size_t eq = std::min(one.find('='), one.size());
    if (!one.empty()) o.emplace(decode(one.substr(0, eq)), eq < one.size() ? decode(one.substr(eq + 1)) : "");
    at = e + 1;
  }
  return o;
}
// Two secrets, compared without saying where they differ.
inline bool same(const std::string &a, const std::string &b) { return a.size() == b.size() && CRYPTO_memcmp(a.data(), b.data(), a.size()) == 0; }

} // namespace uri
} // namespace td
