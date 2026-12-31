// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the two WebDAV servers say in the same words: the phone's storage (phonemount.h) and ReZume's shared document (rzlive.h).
#pragma once
#include "crypto.h"
#include <algorithm>
#include <cmath>
#include <ctime>
#include <string>
#include <utility>

namespace td::dav {

inline std::string xml(const std::string &s) {
  std::string o;
  for (const char c : s) c == '<' ? o += "&lt;" : c == '>' ? o += "&gt;" : c == '&' ? o += "&amp;" : c == '"' ? o += "&quot;" : c == '\'' ? o += "&apos;" : o += c;
  return o;
}
inline std::string whole(double v) {
  char b[40];
  snprintf(b, sizeof b, "%.0f", v);
  return b;
}
inline std::string hex(double v) {
  char b[24];
  snprintf(b, sizeof b, "%llx", static_cast<unsigned long long>(std::min(std::max(v, 0.), 9e15)));
  return b;
}
inline tm utc(double ms) {
  const time_t t = time_t(std::floor(std::min(ms, 253402300799000.) / 1000)); // four digits for the year
  tm o{};
#ifdef _WIN32
  gmtime_s(&o, &t);
#else
  gmtime_r(&t, &o);
#endif
  return o;
}
inline std::string httpDate(double ms) { // toUTCString()
  static const char *const days[] = {"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}, *const months[] = {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
  const tm t = utc(ms);
  char b[96];
  snprintf(b, sizeof b, "%s, %02d %s %04d %02d:%02d:%02d GMT", days[t.tm_wday % 7], t.tm_mday, months[t.tm_mon % 12], t.tm_year + 1900, t.tm_hour, t.tm_min, t.tm_sec);
  return b;
}
inline std::string isoDate(double ms) {
  const tm t = utc(ms);
  char b[96];
  snprintf(b, sizeof b, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", t.tm_year + 1900, t.tm_mon + 1, t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec, int(ms - std::floor(ms / 1000) * 1000));
  return b;
}
// A lock, which nobody else asks for: its headers and body.
inline std::pair<std::string, std::string> lock() {
  std::string id = randomHex(16);
  id[12] = '4', id[16] = "89ab"[id[16] % 4];
  for (const size_t k : {20, 16, 12, 8}) id.insert(k, "-");
  const std::string token = "opaquelocktoken:" + id;
  return {"Content-Type: application/xml; charset=utf-8\r\nLock-Token: <" + token + ">\r\n",
    "<?xml version=\"1.0\" encoding=\"utf-8\"?><D:prop xmlns:D=\"DAV:\"><D:lockdiscovery><D:activelock><D:locktype><D:write/></D:locktype><D:lockscope><D:exclusive/></D:lockscope><D:depth>0</D:depth><D:timeout>Second-600</D:timeout><D:locktoken><D:href>" + token + "</D:href></D:locktoken></D:activelock></D:lockdiscovery></D:prop>"};
}

} // namespace td::dav
