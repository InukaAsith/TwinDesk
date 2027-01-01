// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phoneapps.h"
#include "phonelock.h"
#include "js.h"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace td::phoneapps {

namespace {
bool digit(char c) { return c >= '0' && c <= '9'; }
bool letter(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
bool word(char c) { return letter(c) || digit(c) || c == '_'; }
bool space(char c) { return c == ' ' || (c >= '\t' && c <= '\r'); }
std::string lower(std::string s) {
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
bool has(const std::string &s, std::initializer_list<const char *> any) {
  const std::string l = lower(s);
  return std::any_of(any.begin(), any.end(), [&](const char *a) { return l.find(a) != std::string::npos; });
}
std::string trimmed(const std::string &s) {
  size_t a = 0, b = s.size();
  while (a < b && space(s[a])) a++;
  while (b > a && space(s[b - 1])) b--;
  return s.substr(a, b - a);
}
std::vector<std::string> lines(const std::string &s) {
  std::vector<std::string> l;
  for (size_t at = 0;;) {
    const size_t e = s.find('\n', at);
    l.push_back(s.substr(at, e == std::string::npos ? e : e - at));
    if (e == std::string::npos) return l;
    at = e + 1;
  }
}
// com.some.app. strict: no part begins with a digit (it goes into a command that has no other check)
bool package(const std::string &s, bool strict) {
  if (s.empty() || !letter(s[0])) return false;
  int dots = 0;
  for (size_t k = 1; k < s.size(); k++) {
    if (s[k] == '.') {
      dots++;
      if (k + 1 == s.size() || !word(s[k + 1]) || (strict && digit(s[k + 1]))) return false;
    } else if (!word(s[k])) return false;
  }
  return dots > 0;
}
// [\w.]+/[\w.$]+
bool component(const std::string &s, size_t *slash = nullptr) {
  const size_t at = s.find('/');
  if (at == std::string::npos || !at || at + 1 == s.size()) return false;
  for (size_t k = 0; k < s.size(); k++) if (k != at && !word(s[k]) && s[k] != '.' && !(k > at && s[k] == '$')) return false;
  if (slash) *slash = at;
  return true;
}
bool freeform(const std::string &maker) { return has(maker, {"xiaomi", "redmi", "poco"}); }

struct User {
  double id = 0;
  std::string name;
  unsigned flags = 0;
  bool running = false;
};
size_t number(const std::string &s, size_t at, double *v) { // past its digits; at: none
  const size_t from = at;
  while (at < s.size() && digit(s[at])) at++;
  *v = at > from ? std::strtod(s.substr(from, at - from).c_str(), nullptr) : 0;
  return at;
}
// UserInfo{10:Work profile:1030} running
bool user(const std::string &s, User *u, bool whole) {
  for (size_t at = s.find("UserInfo{"); at != std::string::npos; at = s.find("UserInfo{", at + 1)) {
    const size_t from = at + 9, colon = number(s, from, &u->id);
    if (colon == from || colon == s.size() || s[colon] != ':') continue;
    if (!whole) return true;
    for (size_t last = s.rfind(':'); last != std::string::npos && last > colon; last = s.rfind(':', last - 1)) {
      size_t e = last + 1;
      while (e < s.size() && std::isxdigit(uint8_t(s[e]))) e++;
      if (e == last + 1 || e == s.size() || s[e] != '}' || s.substr(colon, last - colon).find('\r') != std::string::npos) continue;
      u->name = js::cut(trimmed(s.substr(colon + 1, last - colon - 1)), 60);
      const std::string hex = s.substr(last + 1, e - last - 1);
      u->flags = unsigned(std::strtoul(hex.substr(hex.size() > 8 ? hex.size() - 8 : 0).c_str(), nullptr, 16));
      for (e++; e < s.size() && space(s[e]);) e++;
      u->running = s.compare(e, 7, "running") == 0;
      return true;
    }
  }
  return false;
}
std::string field(const std::string &line, const char *name) { // "  Type: x y" → "x"
  size_t at = 0;
  while (at < line.size() && space(line[at])) at++;
  const size_t n = std::strlen(name);
  if (line.compare(at, n, name)) return "";
  for (at += n; at < line.size() && space(line[at]);) at++;
  size_t e = at;
  while (e < line.size() && !space(line[e])) e++;
  return line.substr(at, e - at);
}
bool cloned(double id) { return id == 999 || id == 95; } // Xiaomi's XSpace; Samsung's Dual Messenger
bool cloneName(const std::string &name) {
  const std::string l = lower(name);
  for (size_t at = l.find("multi"); at != std::string::npos; at = l.find("multi", at + 1)) {
    size_t next = at + 5;
    if (!l.compare(next, 3, "app")) return true;
    if (next < l.size()) for (next++; next < l.size() && (uint8_t(l[next]) & 0xc0) == 0x80;) next++; // any one letter between
    if (!l.compare(std::min(next, l.size()), 3, "app")) return true;
  }
  return has(l, {"xspace", "dual", "clone", "parallel", "twin", "second space app"});
}
const char *kindName(const std::string &kind) { return kind == "work" ? "Work" : kind == "clone" ? "Clone" : kind == "secure" ? "Secure Folder" : "Private space"; }
} // namespace

std::optional<Key> parseKey(const std::string &key) {
  const size_t at = key.find('@');
  const std::string pkg = key.substr(0, at);
  if (pkg.size() > 200 || !package(pkg, false)) return std::nullopt;
  if (at == std::string::npos) return Key{pkg, 0};
  const std::string u = key.substr(at + 1);
  if (u.empty() || u.size() > 5 || !std::all_of(u.begin(), u.end(), digit)) return std::nullopt;
  return Key{pkg, std::atoi(u.c_str())};
}

Json parseUsers(const std::string &list, const std::string &dump) {
  std::map<double, std::pair<std::string, std::string>> more; // type, state
  std::pair<std::string, std::string> *cur = nullptr;
  for (const std::string &line : lines(dump)) {
    User u;
    if (trimmed(line).compare(0, 9, "UserInfo{") == 0 && user(line, &u, false)) {
      cur = &(more[u.id] = {});
      continue;
    }
    if (!cur) continue;
    if (const std::string t = field(line, "Type:"); !t.empty()) cur->first = t;
    if (const std::string t = field(line, "State:"); !t.empty()) cur->second = t;
  }
  Json out = Json::List{};
  for (const std::string &line : lines(list)) {
    User u;
    if (!user(line, &u, true) || !u.id) continue;
    const auto [type, state] = more.count(u.id) ? more[u.id] : std::pair<std::string, std::string>();
    const auto is = [t = type](const char *what) { return t.find(what) != std::string::npos; };
    const bool secure = has(u.name, {"secure", "knox"});
    const char *kind = is("PRIVATE") ? "private"
        : cloned(u.id) || is("CLONE") || (cloneName(u.name) && !secure) ? "clone"
        : (u.id >= 150 && u.id < 160) || (secure && type.compare(0, 24, "android.os.usertype.full")) ? "secure"
        : is("MANAGED") || (u.flags & 0x20) ? "work" : nullptr;
    if (!kind) continue; // another person's user or a guest: its apps open only after switching to it on the phone
    const char *now = u.flags & 0x80 ? "paused" : state.find("RUNNING_LOCKED") != std::string::npos ? "locked" : u.running || state.find("RUNNING_UNLOCKED") != std::string::npos ? "" : "paused";
    out.push(Json{{"id", u.id}, {"name", u.name}, {"kind", kind}, {"state", now}});
  }
  return out;
}

std::vector<std::string> parseActivities(const std::string &out) {
  std::vector<std::string> l;
  std::set<std::string> seen;
  for (const std::string &line : lines(out)) {
    const std::string s = trimmed(line);
    size_t slash;
    if (component(s, &slash) && package(s.substr(0, slash), false) && seen.insert(s.substr(0, slash)).second) l.push_back(s);
  }
  return l;
}

Json cleanProfiles(const Json &list) {
  Json out = Json::List{};
  for (size_t k = 0; k < std::min<size_t>(8, list.list().size()); k++) {
    const Json &p = list.at(k);
    const double user = p["user"].kind() == Json::Number ? p["user"].num() : 0;
    if (user != std::floor(user) || user <= 0 || user >= 100000) continue;
    Json apps = Json::List{};
    for (size_t i = 0; i < std::min<size_t>(1000, p["apps"].list().size()); i++) {
      const Json &a = p["apps"].at(i);
      const std::string &id = a["id"].s(), &icon = a["icon"].s();
      if (id.size() > 200 || !package(id, false)) continue;
      apps.push(Json{{"id", id}, {"name", a["name"].s().empty() ? id : js::cut(a["name"].s(), 100)}, {"icon", icon.compare(0, 22, "data:image/png;base64,") == 0 && icon.size() < 60000 ? icon : ""}});
    }
    out.push(Json{{"user", user}, {"quiet", p["quiet"].yes()}, {"apps", std::move(apps)}});
  }
  return out;
}

Json find(const Json &apps, const Json &users, const Json &profiles, const std::string &key, const std::function<std::string(const std::string &)> &t) {
  const auto among = [](const Json &l, const char *name, const Json &v) -> const Json & {
    static const Json none;
    for (const Json &x : l.list()) if (x[name].kind() == v.kind() && x[name].text() == v.text()) return x;
    return none;
  };
  const std::optional<Key> k = parseKey(key);
  if (!k || !k->user) return among(apps, "id", key);
  const Json &known = among(users, "id", k->user), &own = among(among(profiles, "user", k->user)["apps"], "id", k->pkg), &first = among(apps, "id", k->pkg), &a = own ? own : first;
  if (!a) return Json();
  const std::string kind = known ? known["kind"].s() : cloned(k->user) ? "clone" : k->user >= 150 && k->user < 160 ? "secure" : "work";
  return Json{{"id", key}, {"name", a["name"].s() + " (" + t(kindName(kind)) + ")"}, {"base", a["name"]}, {"icon", a["icon"].s().empty() ? first["icon"].s() : a["icon"].s()}, {"user", k->user}, {"kind", kind}};
}

// ---- its window ----

std::pair<int, int> size(double w, double h) {
  static constexpr double least = 320, most = 22.0 / 9; // no flatter or taller: no app is made for a sliver
  w = std::max(least, w), h = std::max(least, h);
  if (h / w > most) h = w * most;
  if (w / h > most) w = h * most;
  const auto step = [](double n) { return int(std::max(least, std::floor(n / 16 + 0.5) * 16)); }; // what encoders and camera apps expect
  return {step(w), step(h)};
}

std::optional<Shape::Box> Shape::sized(double w, double h, bool rotates, const std::optional<Box> &window) {
  const bool land = w > h;
  if (!land_) land_ = land;
  turned_ = land != *land_;
  const auto [sw, sh] = stage_;
  if (!rotates || !window || (sw > sh) == land || sw == sh) return std::nullopt;
  const auto to = [](double v) { return int(std::max(200.0, std::floor(v + 0.5))); };
  return Box{window->x, window->y, to(window->w - sw + sh), to(window->h - sh + sw)};
}

std::pair<int, int> Shape::resized(const Json &m) {
  if (m["cw"].kind() == Json::Number && m["ch"].kind() == Json::Number && m["cw"].num() > 0 && m["ch"].num() > 0) stage_ = {m["cw"].num(), m["ch"].num()};
  auto s = size(m["w"].num(), m["h"].num());
  if (turned_) std::swap(s.first, s.second);
  land_ = s.first > s.second;
  return s;
}

// ---- starting it ----

std::optional<int> displayId(const std::string &said) { // New display: 1080x2400/440 (id=12)
  const size_t from = said.find("New display: ");
  if (from == std::string::npos) return std::nullopt;
  const std::string line = said.substr(0, said.find('\r', from));
  for (size_t at = line.rfind("(id="); at != std::string::npos && at >= from + 13; at = at ? line.rfind("(id=", at - 1) : std::string::npos) {
    double v;
    const size_t e = number(line, at + 4, &v);
    if (e > at + 4 && e < line.size() && line[e] == ')' && v < 1e9) return int(v);
  }
  return std::nullopt;
}

namespace {
std::string launcher(const std::string &out, const std::string &pkg) { // "pkg/.Main", or ""
  const auto l = lines(out);
  for (auto i = l.rbegin(); i != l.rend(); ++i) {
    const std::string s = trimmed(*i);
    if (s.compare(0, pkg.size() + 1, pkg + "/") == 0) return component(s) ? s : "";
  }
  return "";
}
bool wrong(const Adb::Result &r) { return has(r.out + "\n" + r.err, {"error", "exception", "not found"}); }
constexpr const char *kMain = " -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ";

// A profile's or a clone's: always through adb, as scrcpy would start user 0's.
void startUser(std::shared_ptr<Start> s) {
  constexpr const char *asleep = "Its profile is paused or locked. Turn it on and unlock it on the phone.", *refused = "The phone doesn’t let a computer open this profile’s apps.", *cant = "This app couldn’t be opened.";
  const std::optional<Key> k = parseKey(s->app);
  const auto say = [s](const char *text) { if (s->live()) s->fail(text); };
  if (!k || !s->display || !s->shell) return say(cant);
  const std::string user = std::to_string(k->user);
  s->shell("am get-started-user-state " + user, 5000, [=](const Adb::Result &r) {
    if (!s->live()) return;
    if (has(r.out, {"not started", "running_locked", "shutdown", "stopping"})) return say(asleep);
    s->shell("cmd package resolve-activity --brief --user " + user + kMain + k->pkg, 5000, [=](const Adb::Result &r) {
      const auto denied = [](const Adb::Result &x) { return has(x.out + "\n" + x.err, {"securityexception", "does not have permission", "interact_across"}); };
      if (!s->live()) return;
      if (denied(r)) return say(refused);
      const std::string comp = launcher(r.out, k->pkg);
      if (comp.empty()) return say("This app isn’t in that profile any more.");
      s->shell("am start --user " + user + " --display " + std::to_string(*s->display) + (freeform(s->maker) ? " --windowingMode 1" : "") + " -n " + comp, 8000, [=](const Adb::Result &r) {
        if (denied(r)) return say(refused);
        if (wrong(r)) say(has(r.out + r.err, {"quiet", "paused", "locked"}) ? asleep : cant);
      });
    });
  });
}
} // namespace

static void open(const std::shared_ptr<Start> &s);

void start(Start with) {
  struct Run : Start { // over when nothing of it is left
    explicit Run(Start s) : Start(std::move(s)) {}
    ~Run() { if (done) done(); }
  };
  const std::shared_ptr<Start> s = std::make_shared<Run>(std::move(with));
  if (!s->live()) return;
  if (!s->display || !s->shell || !s->wait) return open(s);
  // A lock screen without a PIN still keeps an app away from its own display: it's swiped away first (#894).
  const phonelock::Shell sh{s->shell, s->wait};
  phonelock::state(sh, [s, sh](std::optional<phonelock::State> is) {
    if (!s->live()) return;
    if (!is || !is->locked || is->secure) return open(s);
    phonelock::unlock(sh, "", [s](const std::string &) { if (s->live()) open(s); });
  });
}

static void open(const std::shared_ptr<Start> &s) {
  const size_t at = s->app.rfind('@');
  if (at != std::string::npos && at + 1 < s->app.size() && std::all_of(s->app.begin() + long(at) + 1, s->app.end(), digit)) return startUser(s);
  // HyperOS and MIUI open an app that scrcpy starts as a small floating window: there it's started full screen through adb.
  if (!s->display || !s->shell || !freeform(s->maker) || !package(s->app, true)) return s->scrcpy(s->app);
  s->shell("cmd package resolve-activity --brief" + std::string(kMain) + s->app, 5000, [s](const Adb::Result &r) {
    if (!s->live()) return;
    const std::string comp = launcher(r.out, s->app);
    if (comp.empty()) return s->scrcpy(s->app);
    s->shell("am start --display " + std::to_string(*s->display) + " --windowingMode 1 -n " + comp, 8000, [s](const Adb::Result &r) {
      if (s->live() && wrong(r)) s->scrcpy(s->app);
    });
  });
}

} // namespace td::phoneapps
