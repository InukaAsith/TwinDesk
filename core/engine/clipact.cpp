// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "clipact.h"
#include "jstext.h"
#include <cstring>

namespace td {
namespace clipact {
namespace {

bool digit(char c) { return c >= '0' && c <= '9'; }
bool plain(char c) { return digit(c) || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
std::string small(std::string s) {
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
bool starts(const std::string &low, const char *with) { return low.rfind(with, 0) == 0; }

// a-b.c.d: groups of letters, digits and -, with dots between. How many groups; 0: it isn't one.
size_t names(const std::string &s) {
  size_t n = 1, from = 0;
  for (size_t k = 0; k <= s.size(); k++) {
    if (k < s.size() && s[k] != '.') { if (!plain(s[k]) && s[k] != '-') return 0; continue; }
    if (k == from) return 0;
    if (k < s.size()) n++;
    from = k + 1;
  }
  return n;
}

// What new URL() takes of it, of the addresses that get here. A name in it, as in https://bank.com@evil.example: no.
Act link(const std::string &s) {
  const size_t from = std::min(s.find_first_not_of("/\\", s.find("//")), s.size()), end = std::min(s.find_first_of("/\\?#", from), s.size());
  std::string host = s.substr(from, end - from);
  if (host.find('@') != host.npos) return {};
  const bool six = !host.empty() && host[0] == '[';
  if (const size_t c = host.rfind(':'); c != host.npos && (!six || host.find(']') < c)) {
    const std::string port = host.substr(c + 1);
    if (port.find_first_not_of("0123456789") != port.npos || port.size() > 9 || (!port.empty() && std::stoi(port) > 65535)) return {};
    host.resize(c);
  }
  if (host.empty() || (!six && host.find_first_of("%:<>[]^|`{}\"") != host.npos && host.find('%') == host.npos)) return {};
  // Its last part a number: an address of four of them, or none at all.
  std::vector<std::string> g(1);
  for (const char c : host) {
    if (c == '.') g.emplace_back();
    else g.back() += c;
  }
  if (g.size() > 1 && g.back().empty()) g.pop_back();
  const auto number = [](const std::string &x) { return !x.empty() && std::all_of(x.begin(), x.end(), digit); };
  if (!six && number(g.back()) && (g.size() > 4 || !std::all_of(g.begin(), g.end(), [&](const std::string &x) { return number(x) && x.size() < 10 && (&x == &g.back() || std::stoi(x) < 256); }))) return {};
  return {"link", s};
}

// 7 to 15 digits, a + before them if it likes, and only the usual separators between.
Act call(const std::string &s) {
  const std::string t = starts(small(s.substr(0, 4)), "tel:") ? s.substr(4) : s;
  size_t k = !t.empty() && t[0] == '+';
  if (k == t.size()) return {};
  std::string digits;
  char was = 0; // the letter before, for what can't be: two dots, ()
  bool open = false, only = !k, spaces = false;
  for (size_t len; k < t.size(); k += len) {
    const uint32_t u = js::letter(t, k, len);
    const char c = u < 128 ? char(u) : 0;
    if (c && digit(c)) digits += c, open = false;
    else {
      only = false;
      if (js::space(u)) spaces = true;
      else if (!c || !strchr("().-", c)) return {};
      if ((c == '.' || c == '-') && (was == '.' || was == '-')) return {};
      if (c == ')' && open) return {};
      if (c == '(') open = true;
      else if (!js::space(u)) open = false;
    }
    was = c;
  }
  if (digits.size() < 7 || digits.size() > 15 || (only && t.size() < 9)) return {};
  // The groups of digits, where that's all there is with one sign between: a date, a decimal, an address.
  if (!spaces && digit(t[0]) && digit(t.back()) && t.find_first_of("()") == t.npos) {
    std::vector<std::string> g(1);
    std::string signs;
    for (const char c : t) {
      if (digit(c)) g.back() += c;
      else signs += c, g.emplace_back();
    }
    if (signs == "--" && g[0].size() == 4 && g[1].size() == 2 && g[2].size() == 2) return {};
    if (g.size() == 3 && g[0].size() <= 2 && g[1].size() <= 2 && g[2].size() >= 2 && g[2].size() <= 4) return {};
    if (signs == ".") return {};
  }
  const std::string p = js::trim(t);
  std::vector<std::string> g(1);
  for (const char c : p) {
    if (c == '.') g.emplace_back();
    else g.back() += c;
  }
  if (g.size() == 4 && std::all_of(g.begin(), g.end(), [](const std::string &x) { return !x.empty() && x.size() <= 3 && std::all_of(x.begin(), x.end(), digit) && std::stoi(x) <= 255; })) return {};
  return {"call", "tel:" + std::string(p[0] == '+' ? "+" : "") + digits};
}

} // namespace

Act of(const std::string &text) {
  if (js::length(text) > 2048) return {};
  const std::string s = js::trim(text);
  bool gap = s.empty();
  for (size_t k = 0; k < s.size();) gap |= js::space(js::letter(s, k));
  if (gap) return call(s); // a phone number may have spaces
  const std::string low = small(s);
  if (const size_t n = starts(low, "http://") ? 7 : starts(low, "https://") ? 8 : 0; n && s.size() > n && !strchr("/$.?#", s[n])) return link(s);
  if (starts(low, "www.")) {
    const size_t slash = std::min(s.find('/'), s.size());
    if (names(s.substr(4, slash - 4)) > 1) return link("https://" + s);
  }
  const std::string mail = starts(low, "mailto:") ? s.substr(7) : s;
  if (const size_t at = mail.find('@'); at && at != mail.npos && std::all_of(mail.begin(), mail.begin() + ptrdiff_t(at), [](char c) { return plain(c) || strchr("._%+-", c); })) {
    const std::string host = mail.substr(at + 1), last = host.substr(host.rfind('.') + 1);
    if (names(host) > 1 && last.size() > 1 && std::none_of(last.begin(), last.end(), [](char c) { return digit(c) || c == '-'; })) return {"mail", "mailto:" + mail};
  }
  return call(s);
}

} // namespace clipact
} // namespace td
