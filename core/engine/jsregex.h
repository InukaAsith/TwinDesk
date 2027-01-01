// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// JavaScript's regular expressions, for the ones that are taken over as they are: letters, [sets], . \w \d \s \b \p{L}, (groups), (?:…), (?=…),
// (?!…) | ^ $ ? * + {n,m}, with the flags i and u. A text is taken as JavaScript has it, in UTF-16 units. Patterns are ours, never from outside.
#pragma once
#include "jstext.h"
#include <memory>
#include <stdexcept>

namespace td {
namespace js {

inline std::u16string utf16(std::string_view s) {
  std::u16string o;
  o.reserve(s.size());
  for (size_t k = 0; k < s.size();) {
    const uint32_t u = letter(s, k);
    if (u < 0x10000) o += char16_t(u);
    else o += char16_t(0xd800 + ((u - 0x10000) >> 10 & 0x3ff)), o += char16_t(0xdc00 + (u & 0x3ff));
  }
  return o;
}
inline std::string plain(std::u16string_view s) { // back; half a pair becomes U+FFFD
  std::string o;
  for (size_t k = 0; k < s.size(); k++) {
    uint32_t u = s[k];
    if (u >= 0xd800 && u < 0xdc00 && k + 1 < s.size() && s[k + 1] >= 0xdc00 && s[k + 1] < 0xe000) u = 0x10000 + ((u - 0xd800) << 10) + (s[++k] - 0xdc00u);
    add(o, u >= 0xd800 && u < 0xe000 ? 0xfffd : u);
  }
  return o;
}

class Regex {
public:
  struct Match {
    static constexpr size_t kNone = size_t(-1);
    size_t from = 0, to = 0;
    std::vector<std::pair<size_t, size_t>> groups; // from 0: the first ( )
    std::u16string_view group(std::u16string_view s, size_t n) const { return groups[n].first == kNone ? std::u16string_view() : s.substr(groups[n].first, groups[n].second - groups[n].first); }
  };
  explicit Regex(std::string_view pattern, std::string_view flags = "") : fold_(flags.find('i') != flags.npos), wide_(flags.find('u') != flags.npos), p_(pattern) {
    all_ = choice();
    if (at_ != p_.size()) throw std::logic_error("a regular expression of ours is broken");
    p_ = {};
  }
  // The first from there on.
  bool find(std::u16string_view s, Match &m, size_t from = 0) const {
    for (size_t k = from; k <= s.size(); k++) {
      m.groups.assign(groups_, {Match::kNone, Match::kNone});
      Run r{*this, s, m};
      if (r.choice(*all_, k, [&](size_t end) { return m.from = k, m.to = end, true; })) return true;
    }
    return false;
  }
  bool test(std::u16string_view s) const {
    Match m;
    return find(s, m);
  }

private:
  struct Item;
  using Seq = std::vector<Item>;
  using Choice = std::vector<Seq>;
  struct Set {
    std::vector<letters::Range> in;
    bool letters = false, other = false; // \p{L}; [^
  };
  struct Item {
    enum Kind { One, Begin, End, Edge, Group, Ahead, Not } kind = One;
    Set set;
    std::shared_ptr<Choice> inside;
    int group = -1;
    size_t least = 1, most = 1;
  };

  // ---- reading one ----
  bool more() const { return at_ < p_.size(); }
  bool next(char c) { return more() && p_[at_] == c && ++at_; }
  std::shared_ptr<Choice> choice() {
    auto o = std::make_shared<Choice>(1);
    while (more() && p_[at_] != ')') {
      if (next('|')) { o->emplace_back(); continue; }
      o->back().push_back(item());
    }
    return o;
  }
  Item item() {
    Item i;
    if (next('^')) i.kind = Item::Begin;
    else if (next('$')) i.kind = Item::End;
    else if (next('(')) {
      i.kind = Item::Group;
      if (p_.substr(at_, 2) == "?!") at_ += 2, i.kind = Item::Not;
      else if (p_.substr(at_, 2) == "?=") at_ += 2, i.kind = Item::Ahead;
      else if (p_.substr(at_, 2) == "?:") at_ += 2;
      else i.group = groups_++;
      i.inside = choice();
      if (!next(')')) throw std::logic_error("( without )");
    } else if (p_.substr(at_, 2) == "\\b") at_ += 2, i.kind = Item::Edge;
    else if (next('[')) {
      i.set.other = next('^');
      while (!next(']')) one(i.set);
    } else if (next('.')) i.set.other = true, i.set.in = {{'\n', '\n'}, {'\r', '\r'}, {0x2028, 0x2029}};
    else one(i.set, false);
    if (next('?')) i.least = 0;
    else if (next('*')) i.least = 0, i.most = Match::kNone;
    else if (next('+')) i.most = Match::kNone;
    else if (next('{')) {
      i.least = i.most = number();
      if (next(',')) i.most = more() && p_[at_] != '}' ? number() : Match::kNone;
      if (!next('}')) throw std::logic_error("{ without }");
    }
    return i;
  }
  size_t number() {
    size_t n = 0;
    while (more() && isdigit(uint8_t(p_[at_]))) n = n * 10 + size_t(p_[at_++] - '0');
    return n;
  }
  void one(Set &s, bool range = true) { // one letter of a set, a range of them, or \w and such
    uint32_t from;
    if (!part(s, from)) return;
    uint32_t to = from;
    if (range && at_ + 1 < p_.size() && p_[at_] == '-' && p_[at_ + 1] != ']') {
      at_++;
      if (!part(s, to)) throw std::logic_error("a range to a set");
    }
    s.in.push_back({from, to});
    if (fold_ && from == to) s.in.push_back({canon(from), canon(from)});
  }
  bool part(Set &s, uint32_t &u) { // false: it was a whole set
    if (!more()) throw std::logic_error("cut short");
    const bool escaped = next('\\');
    size_t k = at_;
    u = letter(p_, k);
    at_ = k;
    if (!escaped) return true;
    const auto put = [&](std::initializer_list<letters::Range> l) { s.in.insert(s.in.end(), l); };
    switch (u) {
    case 'n': return u = '\n', true;
    case 'r': return u = '\r', true;
    case 't': return u = '\t', true;
    case 'd': return put({{'0', '9'}}), false;
    case 's': return put({{9, 13}, {32, 32}, {0xa0, 0xa0}, {0x1680, 0x1680}, {0x2000, 0x200a}, {0x2028, 0x2029}, {0x202f, 0x202f}, {0x205f, 0x205f}, {0x3000, 0x3000}, {0xfeff, 0xfeff}}), false;
    case 'w': return put({{'0', '9'}, {'A', 'Z'}, {'_', '_'}, {'a', 'z'}}), wide_ && fold_ ? put({{0x17f, 0x17f}, {0x212a, 0x212a}}) : void(), false;
    case 'p':
      if (p_.substr(at_, 3) != "{L}") break;
      return at_ += 3, s.letters = true, false;
    default: if (!isalnum(int(u & 127))) return true;
    }
    throw std::logic_error("a regular expression with more than is here");
  }

  // ---- letters ----
  uint32_t canon(uint32_t u) const { // big and small are the same
    if (u < 0x80) return u >= 'a' && u <= 'z' ? u - 32 : u;
    if (std::any_of(std::begin(letters::kUpperWhole), std::end(letters::kUpperWhole), [&](const auto &x) { return x.from == u; })) return u;
    uint32_t o = u;
    for (const auto &r : letters::kUpper) if (u >= r.from && u <= r.to && (u - r.from) % r.step == 0) o = uint32_t(int64_t(u) + r.by);
    if (wide_) return u == 0x212a ? 'K' : u == 0x131 ? u : o; // the two that Unicode counts as an s and a k; ı isn't an i
    return o < 0x80 ? u : o;
  }
  static bool in(const std::vector<letters::Range> &l, uint32_t u) {
    return std::any_of(l.begin(), l.end(), [&](const letters::Range &r) { return u >= r.from && u <= r.to; });
  }
  bool has(const Set &s, uint32_t u) const {
    bool yes = in(s.in, u) || (s.letters && std::any_of(std::begin(letters::kAlone), std::end(letters::kAlone), [&](const letters::Range &r) { return u >= r.from && u <= r.to; }));
    if (!yes && fold_) {
      const uint32_t c = canon(u);
      yes = in(s.in, c) || (c >= 'A' && c <= 'Z' && in(s.in, c + 32));
    }
    return yes != s.other;
  }
  bool word(uint32_t u) const { return u == '_' || (u < 0x80 && isalnum(int(u))) || (wide_ && fold_ && (u == 0x17f || u == 0x212a)); }

  // ---- looking ----
  struct Run {
    const Regex &re;
    std::u16string_view s;
    Match &m;

    bool one(const Set &set, size_t &k) const {
      if (k >= s.size()) return false;
      uint32_t u = s[k];
      size_t n = 1;
      if (re.wide_ && u >= 0xd800 && u < 0xdc00 && k + 1 < s.size() && s[k + 1] >= 0xdc00 && s[k + 1] < 0xe000) u = 0x10000 + ((u - 0xd800) << 10) + (s[k + 1] - 0xdc00u), n = 2;
      if (!re.has(set, u)) return false;
      return k += n, true;
    }
    using Then = std::function<bool(size_t)>;
    bool choice(const Choice &c, size_t k, const Then &then) {
      return std::any_of(c.begin(), c.end(), [&](const Seq &q) { return seq(q, 0, k, then); });
    }
    bool seq(const Seq &q, size_t n, size_t k, const Then &then) {
      for (; n < q.size(); n++) {
        const Item &i = q[n];
        if (i.kind == Item::One) {
          if (i.least == 1 && i.most == 1) {
            if (!one(i.set, k)) return false;
            continue;
          }
          std::vector<size_t> ends{k};
          while (ends.size() - 1 < i.most && one(i.set, k)) ends.push_back(k);
          for (size_t have = ends.size(); have-- > i.least;) if (seq(q, n + 1, ends[have], then)) return true;
          return false;
        }
        if (i.kind == Item::Group) return times(q, n, 0, k, then);
        const auto at = [&](size_t x) { return x < s.size() && re.word(s[x]); };
        bool ok = false;
        if (i.kind == Item::Begin) ok = !k;
        else if (i.kind == Item::End) ok = k == s.size();
        else if (i.kind == Item::Edge) ok = (k && at(k - 1)) != at(k);
        else {
          const auto was = m.groups;
          ok = choice(*i.inside, k, [](size_t) { return true; }) == (i.kind == Item::Ahead);
          m.groups = was; // none of ours has a ( ) in there
        }
        if (!ok) return false;
      }
      return then(k);
    }
    bool times(const Seq &q, size_t n, size_t had, size_t k, const Then &then) { // a group, once more or on
      const Item &i = q[n];
      if (had < i.most) {
        const auto was = i.group >= 0 ? m.groups[size_t(i.group)] : std::pair<size_t, size_t>();
        if (choice(*i.inside, k, [&](size_t end) {
              if (end == k && had >= i.least) return false; // nothing: it would go on for ever
              const auto before = i.group >= 0 ? m.groups[size_t(i.group)] : std::pair<size_t, size_t>();
              if (i.group >= 0) m.groups[size_t(i.group)] = {k, end};
              if (times(q, n, had + 1, end, then)) return true;
              if (i.group >= 0) m.groups[size_t(i.group)] = before;
              return false;
            })) return true;
        if (i.group >= 0) m.groups[size_t(i.group)] = was;
      }
      return had >= i.least && seq(q, n + 1, k, then);
    }
  };

  const bool fold_, wide_;
  std::string_view p_;
  size_t at_ = 0;
  int groups_ = 0;
  std::shared_ptr<Choice> all_;
};

} // namespace js
} // namespace td
