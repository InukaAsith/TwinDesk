// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "ancspeople.h"
#include "jstext.h"

namespace td {
namespace {
std::string upper(std::string s) {
  for (char &c : s) if (c >= 'a' && c <= 'z') c = char(c - 32);
  return s;
}
bool word(char c) { return (isalnum(uint8_t(c)) && uint8_t(c) < 0x80) || c == '_' || c == '-'; }
int64_t time(std::string_view v) {
  int64_t at = 0;
  return js::stamp(js::trim(v), true, at) ? at : 0;
}

// ---- vCards ----

std::string plain(std::string_view v) { // \n is a space, \, a comma
  std::string a, o;
  for (size_t k = 0; k < v.size(); k++) {
    if (v[k] == '\\' && k + 1 < v.size() && (v[k + 1] == 'n' || v[k + 1] == 'N')) a += ' ', k++;
    else a += v[k];
  }
  for (size_t k = 0; k < a.size(); k++) {
    if (a[k] == '\\' && k + 1 < a.size() && strchr(",;:\\", a[k + 1]) && a[k + 1]) k++;
    o += a[k];
  }
  return js::trim(o);
}
const char *first(const std::string &in, std::initializer_list<const char *> l) { // whichever stands first
  size_t at = std::string::npos;
  const char *best = "";
  for (const char *x : l) if (const size_t k = in.find(x); k < at) at = k, best = x;
  return best;
}
struct Card {
  std::string name, type;
  Json numbers = Json::List{};
  int64_t at = 0;
};
std::vector<Card> cards(const std::string &text) {
  constexpr size_t kMost = 20000;
  std::string s; // a line that begins with a space goes on from the one before
  s.reserve(text.size());
  for (size_t k = 0; k < text.size();) {
    const size_t nl = text[k] == '\r' && k + 1 < text.size() && text[k + 1] == '\n' ? 2 : text[k] == '\n' ? 1 : 0;
    if (nl && k + nl < text.size() && (text[k + nl] == ' ' || text[k + nl] == '\t')) k += nl + 1;
    else s += text[k++];
  }
  const std::string big = upper(s), begin = "BEGIN:VCARD";
  std::vector<Card> out;
  for (size_t at = big.find(begin); at != std::string::npos && out.size() < kMost;) {
    const size_t from = at + begin.size();
    at = big.find(begin, from);
    const std::string_view card = std::string_view(s).substr(from, at == std::string::npos ? at : at - from);
    Card c;
    std::string other;
    for (size_t k = 0; k <= card.size();) {
      const size_t nl = std::min(card.find('\n', k), card.size());
      std::string_view line = card.substr(k, nl - k);
      if (nl < card.size() && !line.empty() && line.back() == '\r') line.remove_suffix(1);
      k = nl + 1;
      // group.KEY;PARAMS:value
      size_t e = 0, b = 0;
      while (e < line.size() && word(line[e])) e++;
      if (e && e < line.size() && line[e] == '.') for (b = ++e; e < line.size() && word(line[e]);) e++;
      if (e == b || e == line.size() || (line[e] != ';' && line[e] != ':')) continue;
      const size_t colon = line.find(':', e);
      if (colon == std::string_view::npos) continue;
      const std::string_view v = line.substr(colon + 1);
      if (v.find('\r') != std::string_view::npos || v.find("\xe2\x80\xa8") != std::string_view::npos || v.find("\xe2\x80\xa9") != std::string_view::npos) continue; // not one line
      const std::string key = upper(std::string(line.substr(b, e - b))), par = upper(std::string(line.substr(e, colon - e)));
      if (key == "FN") c.name = js::cut(plain(v), 200);
      else if (key == "N") { // last;first;middle
        std::string part[3];
        for (size_t n = 0, p = 0; n < 3 && p <= v.size(); n++) {
          size_t q = p;
          while (q < v.size() && !(v[q] == ';' && (!q || v[q - 1] != '\\'))) q++;
          part[n] = plain(v.substr(p, q - p)), p = q + 1;
        }
        other.clear();
        for (const std::string *x : {&part[1], &part[2], &part[0]}) if (!x->empty()) other += (other.empty() ? "" : " ") + *x;
        other = js::cut(other, 200);
      } else if (key == "TEL") {
        if (js::digits(v).empty() || c.numbers.list().size() >= 20) continue;
        const std::string l = first(par, {"IPHONE", "CELL", "HOME", "WORK", "MAIN"});
        c.numbers.push(Json{{"n", js::cut(plain(v), 40)}, {"label", l == "CELL" ? "mobile" : l == "IPHONE" ? "iPhone" : l == "HOME" ? "home" : l == "WORK" ? "work" : l == "MAIN" ? "main" : ""}});
      } else if (key == "X-IRMC-CALL-DATETIME") {
        const std::string t = first(par, {"MISSED", "RECEIVED", "DIALED"});
        c.at = time(v), c.type = t == "MISSED" ? "missed" : t == "RECEIVED" ? "in" : t == "DIALED" ? "out" : "";
      }
    }
    if (c.name.empty()) c.name = other;
    out.push_back(std::move(c));
  }
  return out;
}
} // namespace

std::shared_ptr<AncsBook::Book> AncsBook::book(const std::string &text) {
  auto b = std::make_shared<Book>();
  for (Card &c : cards(text)) {
    if (c.numbers.list().empty()) continue;
    const std::string name = c.name.empty() ? c.numbers.at(0)["n"].s() : c.name;
    for (const Json &x : c.numbers.list()) if (const std::string d = js::digits(x["n"].s()); d.size() >= 6) b->byEnd[js::last(d, 9)].push_back({d, name});
    b->contacts.push(Json{{"name", name}, {"numbers", std::move(c.numbers)}});
  }
  return b;
}
Json AncsBook::past(const std::string &text) {
  Json l = Json::List{};
  for (const Card &c : cards(text)) if (c.at && !c.type.empty()) l.push(Json{{"type", c.type}, {"name", c.name}, {"number", c.numbers.at(0)["n"].s()}, {"at", c.at}, {"dur", 0}, {"app", ""}});
  return l;
}

void AncsBook::pull(bool force) {
  if (state_ == "reading" || (!force && state_ == "ok" && clock_.now() - at_ < 3600000)) return;
  state_ = "reading", turn_++;
  parts_ = {{"pb", ""}, {"cch", ""}}, left_ = 2;
  for (const char *what : {"pb", "cch"}) h_.helper("pbapPull", Json{{"name", h_.name()}, {"addr", h_.addr()}, {"what", what}});
  h_.change();
}
void AncsBook::exit() {
  if (state_ == "reading") state_ = "failed", turn_++, h_.change();
}
void AncsBook::event(const std::string &name, const Json &m) {
  const auto part = m["what"].kind() == Json::String ? parts_.find(m["what"].s()) : parts_.end();
  if (state_ != "reading" || part == parts_.end()) return;
  const std::string what = part->first;
  if (name == "pbap.data") part->second += js::orNone(m["text"]);
  else if (name == "pbap.failed") {
    if (what == "pb") why_ = js::orNone(m["why"]);
    over(what);
  } else if (name == "pbap.done") { // thousands of cards take a moment: read on another thread
    const auto text = std::make_shared<std::string>(std::move(part->second));
    parts_.erase(part);
    const auto book = std::make_shared<std::shared_ptr<Book>>();
    const auto calls = std::make_shared<Json>();
    h_.work([text, book, calls, pb = what == "pb"] { pb ? void(*book = AncsBook::book(*text)) : void(*calls = past(*text)); }, [this, alive = std::weak_ptr<bool>(alive_), turn = turn_, what, book, calls] {
      if (alive.expired() || turn != turn_) return;
      if (what == "pb") book_ = *book;
      else calls_ = std::move(*calls);
      over(what);
    });
  }
}
void AncsBook::over(const std::string &what) {
  parts_.erase(what);
  if (--left_) return;
  const bool ok = !contacts().list().empty() || !calls_.list().empty();
  state_ = ok ? "ok" : why_ == "refused" ? "refused" : "failed", why_.clear();
  if (ok) {
    at_ = clock_.now();
    if (!h_.allowed()) h_.allow();
  }
  stamp_++;
  h_.change();
}

// Whose number: by its last nine digits, so 077 1234567 is +94 77 1234567. Two can share those and still be different people, so the longest
// ending in common wins, and a tie between different names is nobody rather than the wrong one.
std::string AncsBook::nameOf(const std::string &number) const {
  const std::string d = js::digits(number);
  const auto l = d.size() < 6 ? book_->byEnd.end() : book_->byEnd.find(js::last(d, 9));
  if (l == book_->byEnd.end()) return "";
  size_t best = 0;
  std::set<std::string> names;
  for (const Number &c : l->second) {
    const size_t n = size_t(std::mismatch(d.rbegin(), d.rbegin() + ptrdiff_t(std::min(d.size(), c.digits.size())), c.digits.rbegin()).first - d.rbegin());
    if (n > best) best = n, names.clear();
    if (n == best) names.insert(c.name);
  }
  return names.size() == 1 ? *names.begin() : "";
}

// A call in both lists once, as it was seen here: that one has its length.
Json AncsBook::merge(const Json &calls) const {
  const auto sameNumber = [](const Json &a, const Json &b) {
    const std::string x = js::digits(a.s()), y = js::digits(b.s());
    return js::last(x, 9) == js::last(y, 9) && (x.size() != y.size() || x == y); // of one length and different before those nine: two people
  };
  Json::List all;
  for (const Json &c : calls.list()) {
    all.push_back(c);
    if (!c["name"]) all.back().set("name", nameOf(c["number"].s()));
  }
  for (const Json &c : calls_.list()) {
    if (std::none_of(calls.list().begin(), calls.list().end(), [&](const Json &x) {
          return !x["app"] && std::fabs(x["at"].num() - c["at"].num()) < 90000 && (sameNumber(x["number"], c["number"]) || x["name"].s() == c["name"].s() || !x["number"] || !c["number"]);
        })) all.push_back(c);
  }
  std::stable_sort(all.begin(), all.end(), [](const Json &a, const Json &b) { return a["at"].num() > b["at"].num(); });
  if (all.size() > 200) all.resize(200);
  return all;
}

// ---- answering a text ----

namespace {
// A phone number or an Apple Account's email, as it goes into the message; "" for anything else (a bank's name, a short code nobody
// answers, something that would break out of its line).
std::string address(const std::string &v) {
  const std::string s = js::trim(v);
  std::string number;
  size_t n = 0, k = 0;
  bool good = true;
  for (const bool plus = !s.empty() && s[0] == '+'; k < s.size() && good;) {
    const uint32_t u = js::letter(s, k);
    if (plus && k == 1) { number += '+'; continue; }
    n++;
    if (u >= '0' && u <= '9') number += char(u);
    else good = js::space(u) || (u < 0x80 && u && strchr("().-", int(u)));
  }
  if (good && n >= 7 && n <= 40 && js::digits(s).size() >= 7) return number;
  const size_t at = s.find('@');
  if (js::length(s) > 254 || at == std::string::npos || !at) return "";
  for (size_t i = 0, was = 0; i < s.size(); was = i) if (const uint32_t u = js::letter(s, i); js::space(u) || u < 0x20 || u == 0x7f || (u < 0x80 && strchr(";:,\\", int(u))) || (u == '@' && was != at)) return "";
  const std::string host = s.substr(at + 1);
  return host.size() > 2 && host.substr(1, host.size() - 2).find('.') != std::string::npos ? js::lower(s) : "";
}
bool mail(const std::string &a) { return a.find('@') != std::string::npos; }

// The message's form follows Tether's, tried on iPhones (MIT, THIRD_PARTY_NOTICES).
std::string bmessage(const std::string &to, const std::string &text) {
  std::string msg = "BEGIN:MSG\r\n";
  for (size_t k = 0; k <= text.size();) {
    const size_t end = std::min(text.find_first_of("\r\n", k), text.size());
    const std::string line = text.substr(k, end - k), big = upper(line.substr(std::min(line.find_first_not_of(' '), line.size())).substr(0, 6));
    msg += (big == "BEGIN:" || big.substr(0, 4) == "END:" ? " " : "") + line + "\r\n"; // like the form's own: marked, as MAP says
    k = end + (text.compare(end, 2, "\r\n") ? 1 : 2);
  }
  msg += "END:MSG\r\n";
  return "BEGIN:BMSG\r\nVERSION:1.0\r\nSTATUS:UNREAD\r\nTYPE:SMS_GSM\r\nFOLDER:telecom/msg/outbox\r\nBEGIN:VCARD\r\nVERSION:2.1\r\nN:;;;;\r\nTEL:\r\nEND:VCARD\r\n"
         "BEGIN:BENV\r\nBEGIN:VCARD\r\nVERSION:2.1\r\nN:;;;;\r\n" + (mail(to) ? "EMAIL:7:" + to : "TEL:" + to) + // iOS drops an email's first two characters: its own mark there
         "\r\nEND:VCARD\r\nBEGIN:BBODY\r\nCHARSET:UTF-8\r\nLENGTH:" + std::to_string(msg.size()) + "\r\n" + msg + "END:BBODY\r\nEND:BENV\r\nEND:BMSG\r\n";
}

// Who sent the message being answered: the one address the inbox has for it, "" when there's none or more than one.
std::string sender(const Json &items, const std::string &name, const AncsLog::Text &last) {
  const std::string text = js::flat(last.text), who = js::lower(js::flat(name));
  using L = std::vector<const Json *>;
  // One person, however their number is written; two of one length that share only their last nine digits are two.
  const auto one = [](const L &l) -> std::string {
    std::map<std::string, std::string> all;
    for (const Json *x : l) {
      const std::string a = address(js::orNone((*x)["from"]));
      if (a.empty()) continue;
      std::string &had = all[mail(a) ? a : js::last(js::digits(a), 9)];
      if (!had.empty() && !mail(a) && js::digits(had).size() == js::digits(a).size() && js::digits(had) != js::digits(a)) return "";
      had = a;
    }
    return all.size() == 1 ? all.begin()->second : "";
  };
  const auto some = [](const L &l, const std::function<bool(const Json &)> &fn) {
    L o;
    for (const Json *x : l) if (fn(*x)) o.push_back(x);
    return o;
  };
  const auto near = [&](const Json &x) { return std::llabs(time(js::orNone(x["at"])) - last.at) < 180000; }; // the inbox's time of it and its notification's
  L all;
  for (const Json &x : items.list()) all.push_back(&x);
  const L fits = some(all, [&](const Json &x) {
    const std::string t = js::flat(js::orNone(x["text"]));
    if (t.empty() || t == text) return !t.empty();
    if (js::length(t) <= 60) return false; // cut at 255 bytes there
    const auto ends = [&](std::string_view e) { return t.size() >= e.size() && !t.compare(t.size() - e.size(), e.size(), e); };
    const size_t n = t.size() - (ends("...") || ends("…") ? 3 : 0);
    return !text.compare(0, n, t, 0, n);
  });
  const L named = some(fits, [&](const Json &x) { return js::truthy(x["who"]) && js::lower(js::flat(js::str(x["who"]))) == who; });
  if (const std::string a = one(named); !a.empty()) return a;
  if (!named.empty()) return one(some(named, near));
  return one(some(some(fits, [](const Json &x) { return !js::truthy(x["who"]); }), near));
}
// The message a reply is to: the last one that came. In a group it has the group under its sender's name.
const AncsLog::Text *last(const AncsLog::Thread &t) {
  for (size_t k = t.items.size(); k--;) if (!t.items[k].mine) return &t.items[k];
  return nullptr;
}
Json why(const char *s) { return Json{{"why", s}}; }
} // namespace

AncsText::~AncsText() {
  if (wait_) clock_.cancel(wait_->timer);
}
void AncsText::ask(const char *cmd, Json args, bool sending, Done done) {
  const int n = ++n_;
  // The iPhone may ask its person first.
  wait_ = std::make_unique<Wait>(Wait{n, clock_.after(75000, [this, sending] { answer(Json{{"why", "away"}, {"maybe", sending}}); }), sending, std::move(done)});
  Json m{{"n", n}, {"name", h_.name()}, {"addr", h_.addr()}};
  for (const auto &[k, v] : args.map()) m.set(k, v);
  h_.helper(cmd, m);
}
void AncsText::answer(const Json &r) {
  if (!wait_) return;
  const auto w = std::move(wait_);
  clock_.cancel(w->timer);
  w->done(r);
}
void AncsText::exit() {
  if (wait_) answer(Json{{"why", "helper"}, {"maybe", wait_->sending}});
}
void AncsText::event(const std::string &name, const Json &m) {
  if (!wait_ || !m["n"].is(wait_->n)) return;
  if (name == "map.list") answer(Json{{"items", m["items"].kind() == Json::Array ? m["items"] : Json(Json::List{})}});
  else if (name == "map.sent") answer(Json{{"ok", true}});
  else if (name == "map.failed") answer(Json{{"why", js::cut(js::truthy(m["why"]) ? js::str(m["why"]) : "failed", 200)}, {"maybe", m["maybe"].yes()}});
}

void AncsText::find(const std::shared_ptr<AncsLog::Thread> &t, std::function<void(const std::string &, const Json &)> done) {
  if (const auto k = known_.find(t->key); k != known_.end()) return done(k->second, Json());
  const auto found = [this, t, done](std::string to) {
    if (to.empty()) {
      const std::string who = js::lower(js::flat(t->name));
      const Json all = h_.contacts();
      std::vector<const Json *> people;
      for (const Json &c : all.list()) if (js::lower(js::flat(c["name"].s())) == who) people.push_back(&c);
      if (people.size() == 1 && (*people[0])["numbers"].list().size() == 1) to = address((*people[0])["numbers"].at(0)["n"].s());
    }
    if (to.empty()) return done("", "who");
    done(known_[t->key] = to, Json());
  };
  const std::string number = address(t->name); // nobody in the iPhone's contacts: the number itself
  if (!number.empty()) return found(number);
  ask("mapList", Json(), false, [t, done, found](const Json &r) {
    const Json &w = r["why"];
    if (w.is("refused") || w.is("none") || w.is("away") || w.is("helper")) return done("", w);
    const auto *to = last(*t);
    found(to ? sender(r["items"], t->name, *to) : "");
  });
}

void AncsText::reply(const std::string &key, std::string text, std::function<void(const Json &)> done) {
  const auto t = log_.thread(key);
  text = js::cut(text, 2000);
  if (!t || !t->sms || js::trim(text).empty()) return done(why("failed"));
  const auto *to = last(*t);
  if (!to || !to->from.empty()) return done(why("group")); // iOS tells nobody who's in one
  if (busy_) return done(why("busy"));
  busy_ = true;
  const auto over = [this, done](const Json &r) { busy_ = false, done(r); };
  find(t, [this, t, key, text, over](const std::string &to, const Json &no) {
    if (to.empty()) return over(Json{{"why", no}});
    const auto *now = last(*t);
    if (!now || !now->from.empty()) return over(why("group")); // one came meanwhile
    ask("mapSend", Json{{"msg", js::base64(bmessage(to, text))}}, true, [this, key, text, over](const Json &r) {
      if (r["ok"] || r["maybe"]) log_.mine(key, text, !r["ok"]); // maybe: it went out and no answer came. Never sent again by itself
      over(r["ok"] ? Json{{"ok", true}} : Json{{"why", r["why"]}, {"maybe", r["maybe"]}});
    });
  });
}

} // namespace td
