// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// JSON as JavaScript has it: an object keeps the order its keys came in, numbers print the same. A value owns what's in it.
#pragma once
#include <algorithm>
#include <cctype>
#include <charconv>
#include <cstring>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <initializer_list>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <unordered_map>
#include <vector>

// Before macOS 13.3 (to_chars) and 26 (from_chars) a Mac's C++ library has neither for doubles.
#ifdef __APPLE__
#define TD_NO_CHARCONV
#include <xlocale.h>
#endif
#ifdef TD_NO_CHARCONV
#include <clocale>
#endif

namespace td {

class Json {
public:
  enum Kind { Null, Bool, Number, String, Array, Object };
  using List = std::vector<Json>;
  using Map = std::vector<std::pair<std::string, Json>>;

  Json() = default;
  Json(bool b) : kind_(Bool), num_(b) {}
  Json(double d) : kind_(Number), num_(d) {}
  Json(int d) : kind_(Number), num_(d) {}
  // Whole numbers of every kind: size_t is another type than uint64_t on a Mac.
  template <class T, std::enable_if_t<std::is_integral_v<T> && !std::is_same_v<T, char>, int> = 0> Json(T d) : kind_(Number), num_(double(d)) {}
  Json(const char *s) : kind_(String), str_(s) {}
  Json(std::string s) : kind_(String), str_(std::move(s)) {}
  Json(List l) : kind_(Array), list_(std::move(l)) {}
  Json(std::initializer_list<std::pair<std::string, Json>> m) : kind_(Object), map_(m.begin(), m.end()) {}

  Kind kind() const { return kind_; }
  explicit operator bool() const { return kind_ == String ? !str_.empty() : kind_ == Bool || kind_ == Number ? num_ != 0 : kind_ != Null; }
  double num(double other = 0) const { return kind_ == Number || kind_ == Bool ? num_ : other; }
  int i(int other = 0) const {
    const double d = num(other);
    return std::isfinite(d) ? int(std::max(-2e9, std::min(2e9, std::round(d)))) : other;
  }
  const std::string &s() const { return str_; }
  const char *c() const { return str_.c_str(); }
  const List &list() const { return list_; }
  const Map &map() const { return map_; }
  const Json &operator[](std::string_view k) const {
    for (const auto &x : map_) if (x.first == k) return x.second;
    return none();
  }
  const Json &at(size_t n) const { return n < list_.size() ? list_[n] : none(); }
  bool has(std::string_view k) const { return std::any_of(map_.begin(), map_.end(), [&](const auto &x) { return x.first == k; }); }
  void set(std::string k, Json v) {
    kind_ = Object;
    for (auto &x : map_) if (x.first == k) return void(x.second = std::move(v));
    const bool number = index(k) >= 0;
    map_.emplace_back(std::move(k), std::move(v));
    if (number) numbersFirst(map_);
  }
  List &items() { return list_; }
  Json &ref(const std::string &k) { // to change what's under it; there from now on
    if (!has(k)) set(k, Json());
    for (auto &x : map_) if (x.first == k) return x.second;
    return map_.back().second; // never
  }
  void erase(std::string_view k) { map_.erase(std::remove_if(map_.begin(), map_.end(), [&](const auto &x) { return x.first == k; }), map_.end()); }
  bool is(std::string_view s) const { return kind_ == String && str_ == s; }
  bool is(int n) const { return kind_ == Number && num_ == n; }
  template <class T, std::enable_if_t<std::is_same_v<T, bool>, int> = 0> bool is(T b) const { return kind_ == Bool && yes() == b; } // only a real bool: a text would become one
  bool yes() const { return kind_ == Bool && num_ != 0; } // === true
  void push(Json v) { kind_ = Array, list_.push_back(std::move(v)); }

  // indent: as JSON.stringify(v, null, indent)
  std::string text(int indent = 0) const {
    std::string o;
    write(o, indent, 1);
    return o;
  }

  static std::string number(double d) { // String(d)
    if (!std::isfinite(d)) return std::isnan(d) ? "NaN" : d > 0 ? "Infinity" : "-Infinity";
    if (d == 0) return "0";
    char b[40]; // d.ddde±xx: the fewest digits that say it
    const std::string_view x(b, shortest(b, sizeof b, std::fabs(d)));
    const size_t e = x.find('e');
    const int ten = atoi(std::string(x.substr(e + 1)).c_str());
    std::string s(1, x[0]);
    if (e > 1) s.append(x.substr(2, e - 2));
    const int n = int(s.size());
    if (ten >= 21 || ten < -6) s = s.substr(0, 1) + (n > 1 ? "." + s.substr(1) : "") + (ten < 0 ? "e-" : "e+") + std::to_string(std::abs(ten));
    else if (ten < 0) s = "0." + std::string(size_t(-ten - 1), '0') + s;
    else if (ten >= n - 1) s.append(size_t(ten - n + 1), '0');
    else s.insert(size_t(ten) + 1, ".");
    return d < 0 ? "-" + s : s;
  }

  static bool parse(std::string_view s, Json &out) {
    Reader r{s};
    if (!r.value(out, 0)) return false;
    r.space();
    return r.at == s.size();
  }

private:
  // JavaScript has names that are whole numbers first, by size: "0", "7", "12"; then the others as they came.
  static int64_t index(const std::string &k) {
    if (k.empty() || k.size() > 10 || (k[0] == '0' && k.size() > 1)) return -1;
    int64_t n = 0;
    for (const char c : k) {
      if (c < '0' || c > '9') return -1;
      n = n * 10 + (c - '0');
    }
    return n < 4294967295 ? n : -1;
  }
  static void numbersFirst(Map &m) {
    if (std::none_of(m.begin(), m.end(), [](const auto &x) { return index(x.first) >= 0; })) return;
    std::stable_sort(m.begin(), m.end(), [](const auto &a, const auto &b) {
      const int64_t x = index(a.first), y = index(b.first);
      return x >= 0 && (y < 0 || x < y);
    });
  }
#ifdef TD_NO_CHARCONV
  static locale_t plain() { // 1.5 whatever the computer's language is
    static const locale_t l = newlocale(LC_ALL_MASK, "C", nullptr);
    return l;
  }
  static size_t shortest(char *b, size_t n, double d) {
    const locale_t was = uselocale(plain());
    int k = 0;
    for (int digits = 0; digits < 17; digits++) {
      k = snprintf(b, n, "%.*e", digits, d);
      if (strtod_l(b, nullptr, plain()) == d) break;
      // A power of two has more room above it: the next number up may still be it, and is shorter.
      char *p = strchr(b, 'e');
      while (--p >= b && (*p == '9' || *p == '.')) if (*p == '9') *p = '0';
      if (p >= b && (++*p, strtod_l(b, nullptr, plain()) == d)) break;
    }
    uselocale(was);
    return size_t(k);
  }
#else
  static size_t shortest(char *b, size_t n, double d) { return size_t(std::to_chars(b, b + n, d, std::chars_format::scientific).ptr - b); }
#endif
  static const Json &none() {
    static const Json n;
    return n;
  }

  static void quote(std::string &o, const std::string &s) {
    o += '"';
    for (size_t at = 0; at < s.size(); at++) {
      const char c = s[at];
      if (uint8_t(c) == 0xed && at + 2 < s.size() && uint8_t(s[at + 1]) >= 0xa0) { // half a pair, as JSON.stringify says it
        char b[8];
        snprintf(b, sizeof b, "\\u%04x", 0xd000u | unsigned(uint8_t(s[at + 1]) & 63) << 6 | unsigned(uint8_t(s[at + 2]) & 63));
        o += b, at += 2;
      } else if (c == '"' || c == '\\') o += '\\', o += c;
      else if (const char *e = c == '\n' ? "\\n" : c == '\r' ? "\\r" : c == '\t' ? "\\t" : c == '\b' ? "\\b" : c == '\f' ? "\\f" : nullptr) o += e;
      else if (uint8_t(c) < 32) {
        char b[8];
        snprintf(b, sizeof b, "\\u%04x", c);
        o += b;
      } else o += c;
    }
    o += '"';
  }
  void write(std::string &o, int indent, int depth) const {
    const auto line = [&](int d) {
      if (indent) o += '\n', o.append(size_t(indent * d), ' ');
    };
    switch (kind_) {
    case Null: o += "null"; break;
    case Bool: o += num_ != 0 ? "true" : "false"; break;
    case Number: o += std::isfinite(num_) ? number(num_) : "null"; break;
    case String: quote(o, str_); break;
    case Array:
      o += '[';
      for (size_t n = 0; n < list_.size(); n++) o += n ? "," : "", line(depth), list_[n].write(o, indent, depth + 1);
      if (!list_.empty()) line(depth - 1);
      o += ']';
      break;
    case Object: {
      o += '{';
      bool first = true;
      for (const auto &[k, v] : map_) o += first ? "" : ",", first = false, line(depth), quote(o, k), o += indent ? ": " : ":", v.write(o, indent, depth + 1);
      if (!map_.empty()) line(depth - 1);
      o += '}';
    }
    }
  }

  struct Reader {
    std::string_view s;
    size_t at = 0;

    void space() {
      while (at < s.size() && (s[at] == ' ' || s[at] == '\n' || s[at] == '\t' || s[at] == '\r')) at++;
    }
    bool word(std::string_view w) {
      if (s.substr(at, w.size()) != w) return false;
      return at += w.size(), true;
    }
    bool value(Json &o, int depth) {
      space();
      if (at >= s.size() || depth > 100) return false;
      const char c = s[at];
      if (c == '"') return o.kind_ = String, string(o.str_);
      if (c == 't') return o = Json(true), word("true");
      if (c == 'f') return o = Json(false), word("false");
      if (c == 'n') return o = Json(), word("null");
      if (c == '[') {
        o.kind_ = Array, at++, space();
        if (at < s.size() && s[at] == ']') return at++, true;
        for (;;) {
          o.list_.emplace_back();
          if (!value(o.list_.back(), depth + 1)) return false;
          space();
          if (at >= s.size()) return false;
          if (s[at] == ']') return at++, true;
          if (s[at++] != ',') return false;
        }
      }
      if (c == '{') {
        o.kind_ = Object, at++, space();
        if (at < s.size() && s[at] == '}') return at++, true;
        for (;;) {
          std::string k;
          space();
          if (at >= s.size() || s[at] != '"' || !string(k)) return false;
          space();
          if (at >= s.size() || s[at++] != ':') return false;
          Json v;
          if (!value(v, depth + 1)) return false;
          o.map_.emplace_back(std::move(k), std::move(v));
          space();
          if (at >= s.size()) return false;
          if (s[at] == '}') return at++, once(o.map_), numbersFirst(o.map_), true;
          if (s[at++] != ',') return false;
        }
      }
      return number(o);
    }
    // A name twice: the last one counts, where the first one was.
    static void once(Map &m) {
      if (m.size() < 2) return;
      std::unordered_map<std::string_view, size_t> at;
      std::vector<char> gone(m.size());
      bool any = false;
      for (size_t k = 0; k < m.size(); k++) {
        const auto [x, fresh] = at.emplace(m[k].first, k);
        if (!fresh) m[x->second].second = std::move(m[k].second), gone[k] = 1, any = true;
      }
      if (!any) return;
      Map o;
      for (size_t k = 0; k < m.size(); k++) if (!gone[k]) o.push_back(std::move(m[k]));
      m = std::move(o);
    }
    bool number(Json &o) { // -?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?
      size_t e = at;
      const auto is = [&](const char *l) { return e < s.size() && s[e] && strchr(l, s[e]); };
      const auto digits = [&] {
        const size_t was = e;
        while (e < s.size() && s[e] >= '0' && s[e] <= '9') e++;
        return e > was;
      };
      if (is("-")) e++;
      if (is("0")) e++;
      else if (!digits()) return false;
      if (is(".") && (e++, !digits())) return false;
      if (is("eE")) {
        e++;
        if (is("+-")) e++;
        if (!digits()) return false;
      }
      double d = 0;
#ifdef TD_NO_CHARCONV
      d = strtod_l(std::string(s.substr(at, e - at)).c_str(), nullptr, plain());
#else
      const auto r = std::from_chars(s.data() + at, s.data() + e, d); // not strtod: that reads 1,5 where people write it so
      if (r.ec == std::errc::result_out_of_range) d = strtod(std::string(s.substr(at, e - at)).c_str(), nullptr);
#endif
      return at = e, o = Json(d), true;
    }
    bool hex(unsigned &v) {
      if (at + 4 > s.size()) return false;
      v = 0;
      for (int k = 0; k < 4; k++) {
        const char c = s[at++];
        const int d = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
        if (d < 0) return false;
        v = v * 16 + unsigned(d);
      }
      return true;
    }
    bool string(std::string &o) {
      at++;
      while (at < s.size()) {
        size_t end = at;
        while (end < s.size() && s[end] != '"' && s[end] != '\\' && uint8_t(s[end]) >= 32) end++;
        o.append(s.substr(at, end - at)), at = end;
        if (at >= s.size()) return false;
        if (s[at++] == '"') return true;
        if (s[at - 1] != '\\' || at >= s.size()) return false;
        const char c = s[at++];
        switch (c) {
        case 'n': o += '\n'; break;
        case 't': o += '\t'; break;
        case 'r': o += '\r'; break;
        case 'b': o += '\b'; break;
        case 'f': o += '\f'; break;
        case 'u': {
          unsigned v, low;
          if (!hex(v)) return false;
          if (v >= 0xd800 && v < 0xdc00 && s.substr(at, 2) == "\\u") {
            const size_t was = at;
            at += 2;
            if (!hex(low)) return false;
            if (low >= 0xdc00 && low < 0xe000) v = 0x10000 + ((v - 0xd800) << 10) + (low - 0xdc00);
            else at = was;
          }
          if (v < 0x80) o += char(v);
          else if (v < 0x800) o += char(0xc0 | v >> 6), o += char(0x80 | (v & 63));
          else if (v < 0x10000) o += char(0xe0 | v >> 12), o += char(0x80 | (v >> 6 & 63)), o += char(0x80 | (v & 63));
          else o += char(0xf0 | v >> 18), o += char(0x80 | (v >> 12 & 63)), o += char(0x80 | (v >> 6 & 63)), o += char(0x80 | (v & 63));
          break;
        }
        case '"': case '\\': case '/': o += c; break;
        default: return false;
        }
      }
      return false;
    }
  };

  Kind kind_ = Null;
  double num_ = 0;
  std::string str_;
  List list_;
  Map map_;
};

} // namespace td
