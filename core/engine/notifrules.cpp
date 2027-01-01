// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "notifrules.h"
#include "crypto.h"
#include "imgsize.h"
#include "jsregex.h"

namespace td::notif {

namespace {
using js::Regex;
Json object() { return Json{std::initializer_list<std::pair<std::string, Json>>{}}; }

int minutes(const Json &v) { // "HH:MM"; -1: not one
  const std::string &s = v.s();
  const auto digit = [&](size_t k) { return s[k] >= '0' && s[k] <= '9'; };
  if (s.size() != 5 || s[2] != ':' || !digit(0) || !digit(1) || !digit(3) || !digit(4)) return -1;
  const int h = (s[0] - '0') * 10 + s[1] - '0', m = (s[3] - '0') * 10 + s[4] - '0';
  return h < 24 && m < 60 ? h * 60 + m : -1;
}
void newest(Json &o, size_t n) { // the last n of its names
  while (o.map().size() > n) o.erase(std::string(o.map().front().first));
}
bool picture(const Json &v, size_t most, bool any) { // a data: URL of one; any: JPEG and WebP too
  const std::string &s = v.s();
  if (v.kind() != Json::String || s.size() > most) return false;
  size_t at = 0;
  for (const char *k : {"data:image/png;base64,", "data:image/jpeg;base64,", "data:image/webp;base64,"}) {
    if (s.rfind(k, 0) == 0) at = strlen(k);
    if (!any) break;
  }
  return at && s.size() > at && std::all_of(s.begin() + ptrdiff_t(at), s.end(), [](char c) { return (uint8_t(c) < 0x80 && isalnum(c)) || c == '+' || c == '/' || c == '='; });
}
} // namespace

// ---- a one-time code ----

// The expressions are otp.js's, as they are there; what each is for is told there.
#define TD_CODE_WORDS R"((?:\b(?:code|otp|one[- ]time|passcode|pass code|verification|verify|security|login|log-in|sign[- ]in|2fa|two[- ]factor|pin|token|authenticat\w*|confirm\w*)\b|кода?|код\b|コード|验证码|驗證碼|校验码|校驗碼|动态码|動態碼|动态密码|動態密碼|动态口令|一次性密码|一次性密碼|确认码|確認碼|登录码|登入碼|인증번호|認証|인증|รหัส|कोड|رمز|කේතය))"
#define TD_CODE_OTHER R"((?:zip|postal|area|country|promo|promotion(?:al)?|discount|coupon|voucher|gift|referral|invite|bar|qr|dress|source|error|status|fault|tracking|sort|swift|bic|ifsc|hs|colou?r|product|item|tax))"
std::string code(const std::string &text) {
  if (text.empty()) return "";
  static const Regex words(TD_CODE_WORDS, "i"), number(R"((?:^|[^\w.,:/+-]|[^\d\s]:)(?:G-)?(\d{3,4}[ -]\d{2,4}|\d{4,8})(?![\w%/]|[.,]\d|:\d))"),
    otherCode(R"(\b)" TD_CODE_OTHER R"([ -]codes?\b)", "i"), otherEnd(R"(\b)" TD_CODE_OTHER R"([ -]codes?\s*(?:is|was|:|#|no\.?)?\s*$)", "i"),
    joined(R"((\b(?:code|otp|passcode|pass code|verification|verify|security|login|log-in|sign[- ]in|2fa|two[- ]factor|pin|token|authenticat\w*|confirm\w*)|कोड|رمز|รหัส|කේතය)(\s*)[-–—](?=\d))", "i"),
    money(R"((?:[$€£¥₹₩₦₱]|\b(?:rs|inr|usd|eur|gbp|lkr|aud|cad)\.?)\s*$)", "i"),
    numberOf(R"((?:\b(?:ending(?: in)?|ends in|account|acct|a\/c|card|order|invoice|package|parcel|tracking|ref(?:erence)?|room|flight|seat)\s*(?:no\.?|number|#)?\s*[:#]?\s*|#\s*|\+\d{1,3}[ -]?)$)", "i"),
    after(R"(^["')\]]*[ \t]+(?:(?:is|was)\s+(?:(?:your|the|a)\s+)?(?:[\p{L}]+\s+){0,2})?)" TD_CODE_WORDS R"((?![^\d.,;!?\n]{0,24}\d{3}))", "iu"),
    year(R"(^(19|20)\d\d$)"), two(R"(\d[ -]\d)"), on(R"(^[ -/]\d{2,})"), before(R"(\d[ -]$)");
  const std::u16string raw = js::utf16(text);
  std::u16string t = raw;
  Regex::Match m;
  for (size_t k = 0; otherCode.find(t, m, k); k = m.to) std::fill(t.begin() + ptrdiff_t(m.from), t.begin() + ptrdiff_t(m.to), u' ');
  for (size_t k = 0; joined.find(t, m, k); k = m.to) { // the - between the word and its code: as a colon
    const size_t w = m.groups[0].second;
    std::copy_backward(t.begin() + ptrdiff_t(w), t.begin() + ptrdiff_t(m.to - 1), t.begin() + ptrdiff_t(m.to));
    t[w] = u':';
  }
  if (!words.test(t)) return "";
  std::string best;
  const std::u16string_view r = raw, v = t;
  for (size_t k = 0; number.find(t, m, k); k = m.to) {
    const auto [start, end] = m.groups[0];
    const std::u16string_view it = v.substr(start, end - start);
    std::string digits;
    for (const char16_t c : it) if (c >= '0' && c <= '9') digits += char(c);
    if (digits.size() < 4 || digits.size() > 8) continue;
    if (year.test(js::utf16(digits)) && !two.test(it)) continue;
    const size_t from = start > 24 ? start - 24 : 0;
    std::u16string_view lead = r.substr(from, start - from);
    if (lead.size() > 1 && lead.substr(lead.size() - 2) == u"G-") lead.remove_suffix(2);
    if (otherEnd.test(lead) || money.test(lead) || numberOf.test(lead)) continue;
    if (on.test(r.substr(end)) || before.test(lead)) continue; // a date, a phone number
    if (after.test(v.substr(end, 48))) return digits;
    best = digits;
    const size_t back = m.from > 40 ? m.from - 40 : 0;
    if (words.test(v.substr(back, m.from - back))) return digits; // the first after a word wins
  }
  return best;
}

Codes::~Codes() {
  for (const int t : timers_) clock_.cancel(t);
  *alive_ = false;
}
bool Codes::quiet(const std::string &text) {
  const int64_t now = clock_.now();
  for (auto i = until_.begin(); i != until_.end();) i = i->second < now ? until_.erase(i) : std::next(i);
  return !until_.empty() && until_.count(js::trim(text));
}
void Codes::copy(const std::string &code) {
  if (code.empty()) return;
  until_[code] = clock_.now() + 5 * 60000;
  h_.write(code);
  const auto id = std::make_shared<int>(0);
  *id = clock_.after(120000, [this, code, id] {
    timers_.erase(*id);
    h_.read([this, alive = alive_, code](const std::string &now) {
      if (*alive && now == code) h_.write("");
    });
  });
  timers_.insert(*id);
}

// ---- how one shows ----

Json clean(const Json &p, const Json &cur) {
  Json o = object();
  const auto one = [&](const char *k, std::initializer_list<const char *> l) {
    for (const char *x : l) if (p[k].is(x)) o.set(k, x);
  };
  one("style", {"twindesk", "system", "none", ""});
  one("look", {"card", "capsule"});
  one("at", {"left", "right", ""});
  for (const char *k : {"otpCopy", "followDnd", "takeAll"}) if (p[k].kind() == Json::Bool) o.set(k, p[k]);
  if (const Json &q = p["quiet"]; js::truthy(q) && (q.kind() == Json::Object || q.kind() == Json::Array)) {
    Json n = cur["quiet"].kind() == Json::Object ? cur["quiet"] : Json{{"on", false}, {"from", "22:00"}, {"to", "07:00"}};
    if (q["on"].kind() == Json::Bool) n.set("on", q["on"]);
    for (const char *k : {"from", "to"}) if (minutes(q[k]) >= 0) n.set(k, q[k]);
    o.set("quiet", n);
  }
  const Json &a = p["phoneApp"];
  if (const std::string app = cut(a["app"], 200); !app.empty()) {
    Json apps = cur["phoneApps"].kind() == Json::Object ? cur["phoneApps"] : object();
    if (a["mode"].is("quiet") || a["mode"].is("hide")) {
      const std::string name = cut(a["name"], 100), had = apps[app]["name"].s();
      apps.set(app, Json{{"mode", a["mode"]}, {"name", !name.empty() ? name : !had.empty() ? had : app}});
    } else apps.erase(app);
    newest(apps, 300);
    o.set("phoneApps", apps);
  }
  const Json &f = p["fromApp"];
  const std::string from = cut(f["from"], 64), app = cut(f["app"], 200);
  if (from.empty() || (!f["all"].yes() && app.empty())) return o;
  Json all = cur["fromApps"].kind() == Json::Object ? cur["fromApps"] : object();
  if (f["all"].yes()) all.erase(from);
  else {
    Json some = all[from].kind() == Json::Object ? all[from] : object();
    if (f["hide"].yes()) {
      const std::string name = cut(f["name"], 100);
      some.set(app, name.empty() ? app : name);
    } else some.erase(app);
    newest(some, 300);
    if (some.map().empty()) all.erase(from);
    else all.set(from, some);
    newest(all, 32);
  }
  o.set("fromApps", all);
  return o;
}

bool inQuiet(const Json &q, int64_t now) {
  if (!js::truthy(q["on"])) return false;
  const int a = minutes(q["from"]), b = minutes(q["to"]);
  if (a < 0 || b < 0 || a == b) return false;
  const int64_t day = 86400000, n = (((now + js::offset(now)) % day + day) % day) / 60000;
  return a < b ? n >= a && n < b : n >= a || n < b;
}
Mode mode(const Json &c, const Json &m, int64_t now, const std::string &origin) {
  const std::string app = cut(m["app"], 200);
  if (!app.empty() && !origin.empty() && !js::truthy(c["takeAll"]) && c["fromApps"][origin].has(app)) return Mode::Hide;
  const Json &own = app.empty() ? Json() : c["phoneApps"][app];
  if (own["mode"].is("hide")) return Mode::Hide;
  if (own["mode"].is("quiet") || c["style"].is("none") || inQuiet(c["quiet"], now)) return Mode::Quiet;
  return m["held"].yes() || (js::truthy(c["followDnd"]) && m["dnd"].yes()) ? Mode::Quiet : Mode::Show;
}

Json actions(const Json &m) {
  Json o = Json::List{};
  for (const Json &a : m["actions"].list()) if (o.list().size() < 3 && a.kind() == Json::String && !js::trim(a.s()).empty()) o.push(js::cut(a.s(), 40));
  return o;
}
void rich(Json &item, const Json &m) {
  if (picture(m["pic"], 399999, true)) item.set("pic", m["pic"]);
  if (picture(m["avatar"], 59999, true)) item.set("avatar", m["avatar"]);
  const Json &l = m["live"];
  if (l.kind() != Json::Object && l.kind() != Json::Array) return;
  const auto whole = [](const Json &v) { return std::floor(js::number(v) + 0.5); };
  const double max = std::max(0.0, whole(l["max"]));
  item.set("live", Json{{"v", std::max(0.0, std::min(max, whole(l["v"])))}, {"max", max}, {"ind", l["ind"].yes()}, {"done", l["done"].yes()}});
}

// ---- round and round ----

bool Guard::repeat(const char *way, const std::string &app, const Json &title, const Json &body) {
  constexpr int64_t kWindow = 15000;
  std::string all;
  for (const std::string &s : {std::string(way), app, title.kind() == Json::Null ? "" : js::str(title), body.kind() == Json::Null ? "" : js::str(body)}) all += std::to_string(s.size()) + ":" + s;
  const std::string key = sha256(all);
  const int64_t now = clock_.now();
  const auto had = std::find_if(last_.begin(), last_.end(), [&](const auto &x) { return x.first == key; });
  if (had != last_.end()) {
    if (now - had->second < kWindow) return true;
    return had->second = now, false;
  }
  last_.emplace_back(key, now);
  if (last_.size() > 300) last_.erase(std::remove_if(last_.begin(), last_.end(), [&](const auto &x) { return now - x.second >= kWindow; }), last_.end());
  if (last_.size() > 300) last_.erase(last_.begin());
  return false;
}
bool own(const std::string &app, const Json &name) {
  for (const std::string &s : {js::lower(app), js::lower(js::orNone(name))}) if (s.find("twindesk") != s.npos || s.find("macshare") != s.npos) return true;
  return false;
}

// ---- icons ----

namespace {
constexpr size_t kIconText = 48000;
}
Json IconsOut::take(const std::string &session, const std::string &app, const Json &icon) {
  if (session != session_) session_ = session, sent_.clear();
  if (!picture(icon, kIconText, false) || !sent_.insert(app).second) return {};
  return icon;
}
std::string IconsIn::of(const Json &m) {
  const std::string app = cut(m["app"], 300);
  const auto had = [&] { return std::find_if(by_.begin(), by_.end(), [&](const auto &x) { return x.first == app; }); };
  if (!app.empty() && picture(m["icon"], kIconText, false) && imgsize::urlFits(m["icon"].s(), imgsize::kIcon)) {
    if (const auto h = had(); h != by_.end()) by_.erase(h);
    by_.emplace_back(app, m["icon"].s());
    if (by_.size() > 200) by_.erase(by_.begin());
  }
  const auto h = had();
  return h == by_.end() ? "" : h->second;
}

} // namespace td::notif
