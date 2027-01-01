// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows' UTF-16 and ours, and a command line whose words the program gets back as they were.
#pragma once
#include "../net.h"
#include <string>
#include <string_view>

namespace td {

inline std::wstring wide(std::string_view s) {
  const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0);
  std::wstring o(size_t(n), 0);
  MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), o.data(), n);
  return o;
}
inline std::string narrow(std::wstring_view s) {
  const int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0, nullptr, nullptr);
  std::string o(size_t(n), 0);
  WideCharToMultiByte(CP_UTF8, 0, s.data(), int(s.size()), o.data(), n, nullptr, nullptr);
  return o;
}
inline void quote(std::wstring &line, const std::wstring &w) {
  if (!line.empty()) line += L' ';
  if (!w.empty() && w.find_first_of(L" \t\n\v\"") == std::wstring::npos) return void(line += w);
  line += L'"';
  size_t back = 0;
  for (const wchar_t c : w) {
    if (c == L'\\') { back++; continue; }
    line.append(c == L'"' ? back * 2 + 1 : back, L'\\'), back = 0;
    line += c;
  }
  line.append(back * 2, L'\\');
  line += L'"';
}

} // namespace td
