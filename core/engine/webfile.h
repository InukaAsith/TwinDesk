// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Small things TwinDesk Web's server needs of addresses and files (webhub.js).
#pragma once
#include "crypto.h"
#include "js.h"
#include <map>

namespace td::web {

inline Json object() { return Json(std::initializer_list<std::pair<std::string, Json>>{}); } // {}

// What a percent-written text says; one that's broken stays as it is. plus: a + is a space, as in what's after the ?.
inline std::string plain(const std::string &s, bool plus) {
  std::string o;
  for (size_t k = 0; k < s.size(); k++) {
    const std::string b = s[k] == '%' && k + 3 <= s.size() ? unhex(s.substr(k + 1, 2)) : "";
    if (!b.empty()) o += b, k += 2;
    else o += plus && s[k] == '+' ? ' ' : s[k];
  }
  return js::utf8(o);
}
inline std::string query(const std::string &path) { // after the ?, without a #
  const std::string p = path.substr(0, path.find('#'));
  const size_t q = p.find('?');
  return q == std::string::npos ? "" : p.substr(q + 1);
}
inline std::string param(const std::string &path, const std::string &name) { // searchParams.get(name); "": none
  const std::string s = query(path);
  for (size_t at = 0; at < s.size();) {
    const size_t e = std::min(s.find('&', at), s.size());
    const std::string one = s.substr(at, e - at);
    const size_t eq = std::min(one.find('='), one.size());
    if (plain(one.substr(0, eq), true) == name) return eq < one.size() ? plain(one.substr(eq + 1), true) : "";
    at = e + 1;
  }
  return "";
}
// The path as a browser's URL has it: \ is /, and . and .. (also written %2e) are gone.
inline std::string straight(const std::string &path) {
  std::string o;
  for (size_t at = 0; at < path.size();) { // each with the / before it
    size_t e = at + 1;
    while (e < path.size() && path[e] != '/' && path[e] != '\\') e++;
    std::string dots;
    const std::string one = path.substr(at + 1, e - at - 1);
    for (size_t k = 0; k < one.size(); k++) {
      const bool dot = one[k] == '%' && k + 2 < one.size() && one[k + 1] == '2' && (one[k + 2] | 32) == 'e';
      dots += dot ? '.' : one[k], k += dot ? 2 : 0;
    }
    if (dots == "..") o.resize(o.rfind('/') == std::string::npos ? 0 : o.rfind('/'));
    else if (dots != ".") o += "/" + one;
    if (e >= path.size() && (dots == "." || dots == "..")) o += "/";
    at = e;
  }
  return o.empty() ? "/" : o;
}
inline std::string mime(const std::string &ext, bool plugin = false) { // ext: ".html", small letters
  static const std::map<std::string, const char *> all = {{".html", "text/html; charset=utf-8"}, {".js", "text/javascript; charset=utf-8"}, {".css", "text/css; charset=utf-8"}, {".json", "application/json"}, {".webmanifest", "application/manifest+json"},
    {".png", "image/png"}, {".svg", "image/svg+xml"}, {".ico", "image/x-icon"}, {".jpg", "image/jpeg"}, {".jpeg", "image/jpeg"}, {".gif", "image/gif"}, {".webp", "image/webp"}, {".heic", "image/heic"}, {".mp4", "video/mp4"}, {".mov", "video/quicktime"},
    {".mp3", "audio/mpeg"}, {".m4a", "audio/mp4"}, {".pdf", "application/pdf"}, {".txt", "text/plain; charset=utf-8"}, {".zip", "application/zip"}, {".shortcut", "application/octet-stream"}};
  static const std::map<std::string, const char *> more = {{".mjs", "text/javascript; charset=utf-8"}, {".woff2", "font/woff2"}, {".woff", "font/woff"}, {".ttf", "font/ttf"}, {".md", "text/plain; charset=utf-8"}, {".wasm", "application/wasm"}};
  if (const auto x = more.find(ext); plugin && x != more.end()) return x->second;
  const auto x = all.find(ext);
  return x == all.end() ? "application/octet-stream" : x->second;
}
inline std::string extOf(const std::string &type) { // of a file that came without a name's; "": not one we know
  static const std::map<std::string, const char *> all = {{"image/jpeg", ".jpg"}, {"image/png", ".png"}, {"image/heic", ".heic"}, {"image/gif", ".gif"}, {"image/webp", ".webp"}, {"video/quicktime", ".mov"}, {"video/mp4", ".mp4"},
    {"application/pdf", ".pdf"}, {"text/plain", ".txt"}, {"audio/mp4", ".m4a"}, {"application/zip", ".zip"}};
  const auto x = all.find(type);
  return x == all.end() ? "" : x->second;
}

} // namespace td::web
