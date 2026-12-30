// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// JSON, as the shell and the engine (node/wire.js) say things to each other. A value owns what's in it.
#pragma once
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <initializer_list>
#include <map>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace td {

class Json {
public:
  enum Kind { Null, Bool, Number, String, Array, Object };
  using List = std::vector<Json>;
  using Map = std::map<std::string, Json, std::less<>>;

  Json() = default;
  Json(bool b) : kind_(Bool), num_(b) {}
  Json(double d) : kind_(Number), num_(d) {}
  Json(int d) : kind_(Number), num_(d) {}
  Json(int64_t d) : kind_(Number), num_(double(d)) {}
  Json(uint64_t d) : kind_(Number), num_(double(d)) {}
  Json(const char *s) : kind_(String), str_(s) {}
  Json(std::string s) : kind_(String), str_(std::move(s)) {}
  Json(List l) : kind_(Array), list_(std::move(l)) {}
  Json(std::initializer_list<std::pair<const std::string, Json>> m) : kind_(Object), map_(m.begin(), m.end()) {}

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
    const auto x = map_.find(k);
    return x == map_.end() ? none() : x->second;
  }
  const Json &at(size_t n) const { return n < list_.size() ? list_[n] : none(); }
  void set(const std::string &k, Json v) { kind_ = Object, map_[k] = std::move(v); }
  void push(Json v) { kind_ = Array, list_.push_back(std::move(v)); }

  std::string text() const {
    std::string o;
    write(o);
    return o;
  }

  static bool parse(std::string_view s, Json &out) {
    Reader r{s};
    if (!r.value(out, 0)) return false;
    r.space();
    return r.at == s.size();
  }

private:
  static const Json &none() {
    static const Json n;
    return n;
  }

  static void quote(std::string &o, const std::string &s) {
    o += '"';
    for (const char c : s) {
      if (c == '"' || c == '\\') o += '\\', o += c;
      else if (uint8_t(c) < 32) {
        char b[8];
        snprintf(b, sizeof b, "\\u%04x", c);
        o += b;
      } else o += c;
    }
    o += '"';
  }
  void write(std::string &o) const {
    switch (kind_) {
    case Null: o += "null"; break;
    case Bool: o += num_ != 0 ? "true" : "false"; break;
    case Number: {
      char b[32];
      if (!std::isfinite(num_)) o += "null";
      else snprintf(b, sizeof b, num_ == std::floor(num_) && std::fabs(num_) < 1e15 ? "%.0f" : "%.17g", num_), o += b;
      break;
    }
    case String: quote(o, str_); break;
    case Array: {
      o += '[';
      for (size_t n = 0; n < list_.size(); n++) o += n ? "," : "", list_[n].write(o);
      o += ']';
      break;
    }
    case Object: {
      o += '{';
      bool first = true;
      for (const auto &[k, v] : map_) o += first ? "" : ",", first = false, quote(o, k), o += ':', v.write(o);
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
          o.map_[std::move(k)] = std::move(v);
          space();
          if (at >= s.size()) return false;
          if (s[at] == '}') return at++, true;
          if (s[at++] != ',') return false;
        }
      }
      size_t end = at;
      while (end < s.size() && (isdigit(uint8_t(s[end])) || s[end] == '-' || s[end] == '+' || s[end] == '.' || s[end] == 'e' || s[end] == 'E')) end++;
      if (end == at || end - at > 40) return false;
      const std::string n(s.substr(at, end - at));
      char *stop;
      const double d = strtod(n.c_str(), &stop);
      if (*stop) return false;
      return at = end, o = Json(d), true;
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
        while (end < s.size() && s[end] != '"' && s[end] != '\\') end++;
        o.append(s.substr(at, end - at)), at = end;
        if (at >= s.size()) return false;
        if (s[at++] == '"') return true;
        if (at >= s.size()) return false;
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
          if (v >= 0xd800 && v < 0xe000) v = 0xfffd; // half a pair
          if (v < 0x80) o += char(v);
          else if (v < 0x800) o += char(0xc0 | v >> 6), o += char(0x80 | (v & 63));
          else if (v < 0x10000) o += char(0xe0 | v >> 12), o += char(0x80 | (v >> 6 & 63)), o += char(0x80 | (v & 63));
          else o += char(0xf0 | v >> 18), o += char(0x80 | (v >> 12 & 63)), o += char(0x80 | (v >> 6 & 63)), o += char(0x80 | (v & 63));
          break;
        }
        default: o += c;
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
