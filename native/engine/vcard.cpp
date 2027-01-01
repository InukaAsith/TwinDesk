// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "jstext.h"
#include "phonebackup.h"

namespace td::vcard {

namespace {
bool digit(char c) { return c >= '0' && c <= '9'; }

std::string s(const Json &v) {
  std::string o;
  const std::string &t = v.s();
  for (size_t k = 0; k < t.size(); k++) {
    const uint8_t c = uint8_t(t[k]);
    if (c == '\r') {
      if (k + 1 == t.size() || t[k + 1] != '\n') o += '\n';
    } else if (c == '\n') o += '\n';
    else if (c < 32 || c == 127) o += ' ';
    else if (c == 0xed && k + 2 < t.size() && uint8_t(t[k + 1]) >= 0xa0) o += "\xef\xbf\xbd", k += 2; // half a pair
    else o += char(c);
  }
  return js::trim(o);
}
std::string escaped(const std::string &t) { // \ , ; and line ends
  std::string o;
  for (const char c : t) {
    if (c == '\n') o += "\\n";
    else {
      if (c == '\\' || c == ';' || c == ',') o += '\\';
      o += c;
    }
  }
  return o;
}
std::string esc(const Json &v) { return escaped(s(v)); }

// At most 75 bytes without its end, the next one after a space; no letter is cut.
void fold(std::string &o, const std::string &line) {
  size_t used = 0;
  for (size_t k = 0; k < line.size();) {
    size_t n = 1;
    while (k + n < line.size() && (uint8_t(line[k + n]) & 0xc0) == 0x80) n++;
    if (used + n > 75) o += "\r\n ", used = 1;
    o.append(line, k, n), used += n, k += n;
  }
  o += "\r\n";
}
std::vector<const Json *> list(const Json &v) {
  std::vector<const Json *> o;
  for (const auto &x : v.list()) if (x.kind() == Json::Object || x.kind() == Json::Array) o.push_back(&x);
  return o;
}
std::string types(const Json &x, std::string more = "") {
  for (const auto &t : x["types"].list()) {
    for (const char *k : {"home", "work", "cell", "fax", "pager", "car", "isdn"}) {
      if (!t.is(k)) continue;
      if (!more.empty()) more += ',';
      for (const char *c = k; *c; c++) more += char(*c - 32);
    }
  }
  return more.empty() ? "" : ";TYPE=" + more;
}
bool real(int year, int month, int day) {
  if (!year || month < 1 || month > 12 || day < 1) return false;
  static const int days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  return day <= days[month - 1] + (month == 2 && year % 4 == 0 && (year % 100 != 0 || year % 400 == 0));
}
// 1990-04-12, --04-12 (no year), or "": what an app wrote isn't a day there is, and goes into the note.
std::string birthday(const std::string &t) {
  size_t k = 0;
  const auto take = [&](int n) {
    std::string d;
    for (; n; n--, k++) {
      if (k >= t.size() || !digit(t[k])) return std::string();
      d += t[k];
    }
    return d;
  };
  const auto dash = [&] { if (k < t.size() && t[k] == '-') k++; };
  if (t.compare(0, 2, "--") == 0) {
    k = 2;
    const std::string m = take(2);
    dash();
    const std::string d = take(2);
    return !m.empty() && !d.empty() && k == t.size() && real(2000, stoi(m), stoi(d)) ? "--" + m + "-" + d : "";
  }
  const std::string y = take(4);
  if (y.empty()) return "";
  dash();
  const std::string m = take(2);
  if (m.empty()) return "";
  dash();
  const std::string d = take(2);
  if (d.empty()) return "";
  if (k < t.size()) {
    if (t[k] != 'T' && t[k] != ' ') return "";
    if (t.find('\n', k) != t.npos || t.find("\xe2\x80\xa8", k) != t.npos || t.find("\xe2\x80\xa9", k) != t.npos) return "";
  }
  return real(stoi(y), stoi(m), stoi(d)) ? y + "-" + m + "-" + d : "";
}
bool base64(const std::string &t) {
  size_t n = t.size();
  for (int k = 0; k < 2 && n && t[n - 1] == '='; k++) n--;
  return n && std::all_of(t.begin(), t.begin() + ptrdiff_t(n), [](char c) { return digit(c) || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '+' || c == '/'; });
}
} // namespace

std::string card(const Json &c) {
  std::string o = "BEGIN:VCARD\r\nVERSION:3.0\r\n";
  const auto line = [&](const std::string &l) { fold(o, l); };
  const Json &n = c["n"], &org = c["org"];
  const std::string family = s(n["family"]), given = s(n["given"]), middle = s(n["middle"]), prefix = s(n["prefix"]), suffix = s(n["suffix"]), nick = s(c["nick"]), company = s(org["company"]), dept = s(org["dept"]);
  const auto some = [](const Json &v) {
    auto l = list(v);
    l.erase(std::remove_if(l.begin(), l.end(), [](const Json *x) { return s((*x)["v"]).empty(); }), l.end());
    return l;
  };
  const auto nums = some(c["nums"]), emails = some(c["emails"]);

  std::string parts;
  for (const auto *p : {&prefix, &given, &middle, &family, &suffix}) if (!p->empty()) parts += (parts.empty() ? "" : " ") + *p;
  std::string full = s(c["name"]);
  for (const std::string &x : {parts, company, nick, nums.empty() ? "" : s((*nums[0])["v"]), emails.empty() ? "" : s((*emails[0])["v"]), std::string("Unknown")}) if (full.empty()) full = x;
  line(parts.empty() ? "N:;" + escaped(full) + ";;;" : "N:" + escaped(family) + ";" + escaped(given) + ";" + escaped(middle) + ";" + escaped(prefix) + ";" + escaped(suffix));
  line("FN:" + escaped(full));
  if (!nick.empty()) line("NICKNAME:" + escaped(nick));

  int item = 0;
  // With a label of its own: grouped with X-ABLabel, which iPhones, Macs and Google read.
  const auto add = [&](const std::string &l, const Json &x) {
    const std::string label = esc(x["label"]);
    if (label.empty()) return line(l);
    const std::string at = "item" + std::to_string(++item) + ".";
    line(at + l), line(at + "X-ABLabel:" + label);
  };
  for (const Json *x : nums) add("TEL" + types(*x) + ":" + esc((*x)["v"]), *x);
  for (const Json *x : emails) add("EMAIL" + types(*x, "INTERNET") + ":" + esc((*x)["v"]), *x);
  for (const Json *x : list(c["addrs"])) {
    std::string l;
    bool any = false;
    for (const char *k : {"pobox", "ext", "street", "city", "region", "zip", "country"}) {
      const std::string v = esc((*x)[k]);
      any = any || !v.empty();
      l += (*k == 'p' ? "" : ";") + v;
    }
    if (!any) { // an app that kept it as one text
      const std::string v = esc((*x)["v"]);
      if (v.empty()) continue;
      l = ";;" + v + ";;;;";
    }
    add("ADR" + types(*x) + ":" + l, *x);
  }
  if (!company.empty() || !dept.empty()) line("ORG:" + escaped(company) + (dept.empty() ? "" : ";" + escaped(dept)));
  if (const std::string t = esc(org["title"]); !t.empty()) line("TITLE:" + t);
  const std::string born = s(c["bday"]), day = birthday(born);
  if (!day.empty()) line("BDAY:" + day);
  std::string note = s(c["note"]);
  if (day.empty() && !born.empty()) note += (note.empty() ? "" : "\n") + ("Birthday: " + born);
  if (!note.empty()) line("NOTE:" + escaped(note));
  for (const Json *x : list(c["urls"])) {
    const std::string v = s((*x)["v"]);
    std::string u;
    for (size_t k = 0, gap = 0; k < v.size();) {
      const size_t at = k;
      if (v[k] == '\r' || v[k] == '\n') { k++; continue; } // a line break is dropped, other spaces are %20 (PR 998)
      if (js::space(js::letter(v, k))) u += gap ? "" : "%20", gap = 1;
      else u.append(v, at, k - at), gap = 0;
    }
    if (!u.empty()) line("URL:" + u);
  }
  if (base64(c["photo"].s())) line("PHOTO;ENCODING=b;TYPE=JPEG:" + c["photo"].s());
  return o + "END:VCARD\r\n";
}

int count(const std::string &t) {
  const std::string_view what = "BEGIN:VCARD";
  const auto end = [&](size_t k) { return k >= t.size() || t[k] == '\n' || t[k] == '\r'; };
  int n = 0;
  for (size_t k = 0; (k = t.find(what, k)) != t.npos; k += what.size()) n += (!k || end(k - 1)) && end(k + what.size());
  return n;
}

} // namespace td::vcard
