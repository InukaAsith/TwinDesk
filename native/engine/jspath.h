// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// path.resolve and path.relative, of whole paths.
#pragma once
#include <filesystem>
#include <string>

namespace td::jspath {

constexpr char kSlash = char(std::filesystem::path::preferred_separator);
inline std::string resolved(const std::string &p) {
  std::string s = std::filesystem::u8path(p).lexically_normal().u8string();
  while (s.size() > 1 && (s.back() == '/' || s.back() == '\\') && s[s.size() - 2] != ':') s.pop_back();
  return s;
}
inline std::string below(const std::string &root, const std::string &file) { // "": it isn't in there
  std::string r = resolved(root);
  const std::string f = resolved(file);
  if (r.empty()) return "";
  if (r.back() != kSlash) r += kSlash;
  return f.size() > r.size() && !f.compare(0, r.size(), r) ? f.substr(r.size()) : "";
}
inline bool exists(const std::string &p) { // of what a link points to
  std::error_code e;
  return !p.empty() && std::filesystem::exists(std::filesystem::u8path(p), e);
}

} // namespace td::jspath
