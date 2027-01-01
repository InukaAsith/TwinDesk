// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonemanage.h"
#include "jstext.h"
#include "phoneapps.h"
#include <algorithm>

namespace td {
namespace phonemanage {
namespace {
using S = std::string;
bool word(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_'; }
bool letter(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
bool has(const S &s, const char *x) { return s.find(x) != S::npos; }
std::vector<S> split(const S &s, const char *by) {
  std::vector<S> l;
  for (size_t at = 0;;) {
    const size_t e = s.find_first_of(by, at);
    l.push_back(s.substr(at, e - at));
    if (e == S::npos) return l;
    at = e + 1;
  }
}
S left(const S &s) { // its white space before it gone
  const S t = js::trim(s);
  return t.empty() ? "" : s.substr(s.find(t));
}
bool package(const S &p) { // phoneusers.js PKG: letters first, with a dot, no empty part
  if (p.empty() || !letter(p[0]) || p.back() == '.') return false;
  bool dot = false;
  for (size_t k = 1; k < p.size(); k++) {
    if (p[k] == '.') {
      if (p[k - 1] == '.') return false;
      dot = true;
    } else if (!word(p[k])) return false;
  }
  return dot;
}
S last(const std::optional<S> &out) {
  const S t = js::trim(out.value_or(""));
  return js::trim(t.substr(t.rfind('\n') + 1));
}
S component(const S &line) { // "com.a.b/.Main" → com.a.b
  const S s = left(line);
  if (s.empty() || !letter(s[0])) return "";
  size_t k = 1;
  while (k < s.size() && (word(s[k]) || s[k] == '.')) k++;
  return k + 1 < s.size() && s[k] == '/' && (word(s[k + 1]) || s[k + 1] == '.' || s[k + 1] == '$') ? s.substr(0, k) : "";
}
S flag(const S &of, const S &name) { // "… name=word …"
  for (size_t at = of.find(name + "="); at != S::npos; at = of.find(name + "=", at + 1)) {
    size_t from = at + name.size() + 1, to = from;
    while (to < of.size() && word(of[to])) to++;
    if (to > from && (!at || !word(of[at - 1]))) return of.substr(from, to - from);
  }
  return "";
}
} // namespace

adb::Args argsFor(const S &a, const S &pkg, int user, bool keep) {
  const S u = std::to_string(user);
  if (a == "stop") return {"am", "force-stop", "--user", u, pkg};
  if (a == "clear") return {"pm", "clear", "--user", u, pkg};
  if (a == "off") return {"pm", "disable-user", "--user", u, pkg};
  if (a == "on") return {"pm", "enable", "--user", u, pkg};
  if (a == "uninstall") return keep ? adb::Args{"pm", "uninstall", "-k", "--user", u, pkg} : adb::Args{"pm", "uninstall", "--user", u, pkg};
  return {"am", "start", "--user", u, "-a", "android.settings.APPLICATION_DETAILS_SETTINGS", "-d", "package:" + pkg};
}

// `dumpsys package <pkg>`: the app's version, whether it came with the phone, and its state for a user.
Json parsePackage(const S &out, const S &pkg, int user) {
  const size_t from = out.find("Package [" + pkg + "]");
  if (from == S::npos) return {};
  S part = out.substr(from);
  size_t end = S::npos; // the version it came with is below
  for (const char *x : {"\nHidden system packages:", "\nQueries:", "\nPackage Changes:", "\nShared users:"}) end = std::min(end, part.find(x));
  if (end != S::npos) part.resize(end);
  const S of = "User " + std::to_string(user) + ":";
  std::optional<S> u, version, flags;
  size_t at = 0;
  for (const S &line : split(part, "\n\r")) {
    const S s = left(line);
    if (!u && s.rfind(of, 0) == 0) u = s.substr(of.size());
    if (!version && s.rfind("versionName=", 0) == 0) version = s.substr(12);
    for (const char *x : {"pkgFlags=[", "flags=["}) if (!flags && s.rfind(x, 0) == 0) { // it may go on over lines
      const size_t a = at + line.size() - s.size() + S(x).size(), b = part.find(']', a);
      if (b != S::npos) flags = part.substr(a, b - a);
    }
    at += line.size() + 1;
  }
  bool system = false;
  const S f = flags.value_or("");
  for (size_t k = f.find("SYSTEM"); k != S::npos; k = f.find("SYSTEM", k + 1)) if ((!k || !word(f[k - 1])) && (k + 6 == f.size() || !word(f[k + 6]))) system = true;
  const auto is = [&u](const char *n) { return u ? flag(*u, n) : S(); };
  const double enabled = js::number(Json(is("enabled")));
  return Json{{"version", js::cut(js::trim(version.value_or("")), 60)}, {"system", system}, {"state", !u || is("installed") != "true" ? "removed" : enabled >= 2 ? "off" : "on"}, {"stopped", is("stopped") == "true"}};
}

// `dumpsys diskstats`: what Android counted last (once a day), without asking for each app.
Json parseSize(const S &out, const S &pkg) {
  const std::vector<S> lines = split(out, "\n\r");
  const auto list = [&lines](const char *name) {
    Json l;
    const S head = S(name) + ": [";
    for (const S &x : lines) {
      if (x.rfind(head, 0) != 0) continue;
      const S s = x.substr(head.size() - 1), t = js::trim(s);
      if (t.size() < 2 || t.back() != ']') continue;
      if (!Json::parse(t, l)) l = Json();
      break;
    }
    return l;
  };
  const Json names = list("Package Names");
  size_t i = 0;
  while (i < names.list().size() && !names.at(i).is(pkg.c_str())) i++;
  if (i == names.list().size()) return {};
  const auto at = [&](const char *name) { return js::number(list(name).at(i)); };
  return Json{{"app", at("App Sizes")}, {"data", at("App Data Sizes") + at("Cache Sizes")}};
}

// The packages the phone uses now as its home screen, keyboard, SMS and phone app and WebView.
std::optional<std::set<S>> parseRoles(const Roles &r, int user) {
  std::set<S> out;
  S h = component(last(r.home));
  if (h == "android") h.clear(); // no default picked: the chooser answers
  if (!h.empty()) out.insert(h);
  else for (const S &c : phoneapps::parseActivities(r.homes.value_or(""))) out.insert(c.substr(0, c.find('/')));
  if (out.empty()) return std::nullopt;
  const S k = last(r.keyboard), kb = component(k);
  if (!kb.empty()) out.insert(kb);
  else if (!user || (!k.empty() && k != "null")) return std::nullopt;
  bool said = false;
  for (const auto *one : {&r.sms, &r.dialer}) for (const auto &line : *one) {
    if (!line) continue;
    said = true;
    for (const S &x : split(*line, "\n,;")) if (const S p = js::trim(x); package(p)) out.insert(p);
  }
  if (!said) return std::nullopt;
  const S w = r.webview.value_or("");
  for (size_t at = w.find("Current WebView package"); at != S::npos; at = w.find("Current WebView package", at + 1)) {
    const size_t colon = w.find(':', at);
    if (colon == S::npos) break;
    const S s = left(w.substr(colon + 1));
    const size_t from = !s.empty() && s[0] == '(' ? 1 : 0;
    size_t to = from;
    while (to < s.size() && (word(s[to]) || s[to] == '.')) to++;
    if (to == from) continue;
    if (const S p = s.substr(from, to - from); package(p)) out.insert(p);
    break;
  }
  return out;
}

} // namespace phonemanage

using namespace phonemanage;

namespace {
constexpr double kRolesMs = 60000; // what the phone uses, as Manage… shows it; before a change it's always asked again
const char *const kNoAdb = "Turn on wireless debugging for the phone first";
const char *const kSilent = "The phone didn’t answer";
bool among(const S &x, std::initializer_list<const char *> l) { return std::any_of(l.begin(), l.end(), [&](const char *y) { return x == y; }); }
bool says(const S &text, std::initializer_list<const char *> l) { // in any case
  const S s = js::lower(text);
  return std::any_of(l.begin(), l.end(), [&](const char *y) { return has(s, y); });
}
bool failed(const Adb::Result &r) { return says(r.out + r.err, {"error", "exception"}); }
S why(const Adb::Result &r, const char *fallback) {
  const S text = js::trim(r.out + "\n" + r.err);
  if (says(text, {"securityexception", "does not have permission", "not allowed", "permission denial"})) return "The phone didn’t allow it";
  if (says(text, {"device_policy", "owner_blocked", "device admin"})) return "The phone keeps this app: it’s a device admin there, or whoever manages the phone blocks it";
  const S s = js::cut(last(text), 200);
  return s.empty() ? fallback : s;
}
Json no(const S &error) { return Json{{"ok", false}, {"error", error}}; }
// '' it may be changed | 'needed' | 'unknown': the phone couldn't say what it uses.
const char *needed(const S &pkg, const std::optional<std::set<S>> &roles) { return SysApps::kept(pkg) || (roles && roles->count(pkg)) ? "needed" : roles ? "" : "unknown"; }
} // namespace

bool PhoneManage::key(const S &s) {
  const size_t at = s.find('@');
  const S p = s.substr(0, at);
  if (p.empty() || p.size() > 200 || !std::all_of(p.begin(), p.end(), [](char c) { return word(c) || c == '.'; })) return false;
  if (at == S::npos) return true;
  const S u = s.substr(at + 1);
  return !u.empty() && u.size() <= 5 && std::all_of(u.begin(), u.end(), [](char c) { return c >= '0' && c <= '9'; });
}

void PhoneManage::run(const Phone &c, adb::Args args, Adb::Done done) {
  args.insert(args.begin(), {"-s", c.serial, "shell"});
  h_.run(std::move(args), 20000, [w = std::weak_ptr<bool>(alive_), done = std::move(done)](const Adb::Result &r) { if (!w.expired()) done(r); });
}

bool PhoneManage::managed(const S &dev) const {
  const Json l = h_.manages();
  return !dev.empty() && std::any_of(l.list().begin(), l.list().end(), [&](const Json &x) { return x.is(dev.c_str()); });
}

void PhoneManage::act(const Json &o, Done done) {
  if (o.kind() != Json::Object && o.kind() != Json::Array) return done(no(""));
  const auto c = h_.phone();
  if (!c || c->dev.empty()) return done(no("No phone is connected"));
  if (o.has("dev") && !o["dev"].is(c->dev.c_str())) return done(no("Another phone is shown now"));
  const S &a = o["a"].s();
  if (a == "manage") {
    const bool on = o["on"].is(true);
    std::vector<Json> l;
    const Json was = h_.manages();
    for (const Json &x : was.list()) if (!x.is(c->dev.c_str())) l.push_back(x);
    if (on) l.push_back(c->dev);
    Json now = Json::List{};
    for (size_t k = on && l.size() > 32 ? l.size() - 32 : 0; k < l.size(); k++) now.push(l[k]);
    h_.save(now);
    return done(Json{{"ok", true}, {"on", on}});
  }
  if (a == "pin") {
    const S id = js::truthy(o["id"]) ? js::str(o["id"]) : "";
    if (!key(id) || !h_.pin) return done(no(""));
    h_.pin(id, js::cut(js::truthy(o["name"]) ? js::str(o["name"]) : id, 100));
    return done(Json{{"ok", true}});
  }
  if (c->serial.empty()) return done(no(kNoAdb));
  if (kept_.dev != c->dev || kept_.session != c->session) kept_ = {c->dev, c->session, Json(), nullptr, {}};
  if (a == "users") {
    if (js::truthy(kept_.users) && !o["fresh"].is(true)) return done(kept_.users);
    return users(*c, [this, done = std::move(done)](const Json &r) {
      if (r["ok"]) kept_.users = r;
      done(r);
    });
  }
  if (a == "list") return list(*c, std::move(done));
  const auto k = o["id"].kind() == Json::String ? phoneapps::parseKey(o["id"].s()) : std::nullopt;
  if (!k) return done(no("Not a package name"));
  if (a == "info") return info(*c, k->pkg, k->user, std::move(done));
  if (a == "appInfo")
    return run(*c, argsFor(a, k->pkg, k->user), [done = std::move(done)](const Adb::Result &r) { done(!r.code && !failed(r) ? Json{{"ok", true}} : no(why(r, kSilent))); });
  if (among(a, {"stop", "on", "restore", "clear", "off", "uninstall", "remove"})) return change(*c, k->pkg, k->user, o, std::move(done));
  done(no(""));
}

struct PhoneManage::Walk {
  Phone c;
  Done done;
  std::vector<Json> users;
  std::vector<Json> found; // {id, pkg, user, kind}
};

// The apps with an icon of every other user that's running.
void PhoneManage::users(const Phone &c, Done done) {
  run(c, {"pm", "list", "users"}, [this, c, done = std::move(done)](const Adb::Result &l) {
    if (!has(l.out, "UserInfo{")) return done(Json{{"ok", false}, {"error", why(l, kSilent)}, {"users", Json::List{}}, {"apps", Json::List{}}});
    auto w = std::make_shared<Walk>(Walk{c, done, {}, {}});
    bool more = false; // a phone with one user, as most are: that was all
    for (size_t at = l.out.find("UserInfo{"); at != S::npos; at = l.out.find("UserInfo{", at + 1)) if (at + 9 < l.out.size() && l.out[at + 9] >= '1' && l.out[at + 9] <= '9') more = true;
    if (!more) return h_.users(Json::List{}), walk(w, 0);
    run(c, {"dumpsys", "user"}, [this, w, list = l.out](const Adb::Result &d) {
      const Json u = phoneapps::parseUsers(list, d.out);
      w->users = u.list();
      h_.users(u), walk(w, 0);
    });
  });
}

void PhoneManage::walk(const std::shared_ptr<Walk> &w, size_t k) {
  while (k < w->users.size() && js::truthy(w->users[k]["state"])) k++;
  if (k == w->users.size()) {
    const auto end = [this, w] {
      Json apps = Json::List{}, all = Json::List{};
      for (const Json &x : w->found) {
        const Json a = h_.find(x["id"].s());
        apps.push(Json{{"id", x["id"]}, {"user", x["user"]}, {"kind", x["kind"]}, {"name", js::truthy(a) ? a["base"] : x["pkg"]}, {"icon", js::truthy(a) ? a["icon"] : Json("")}});
      }
      for (const Json &x : w->users) all.push(x);
      w->done(Json{{"ok", true}, {"users", all}, {"apps", apps}});
    };
    // Names and icons: the phone's own apps have a cloned one's; the rest are asked for, once.
    const bool ask = w->c.profiles && std::any_of(w->found.begin(), w->found.end(), [this](const Json &x) { return !js::truthy(h_.find(x["id"].s())); });
    if (!ask) return end();
    return h_.profiles([end, life = std::weak_ptr<bool>(alive_)] { if (!life.expired()) end(); });
  }
  const S user = js::str(w->users[k]["id"]);
  run(w->c, {"cmd", "package", "query-activities", "--brief", "--user", user, "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER"}, [this, w, k, user](const Adb::Result &r) {
    Json &u = w->users[k];
    if (says(r.out + r.err, {"securityexception", "does not have permission", "interact_across"})) return u.set("state", "refused"), walk(w, k + 1);
    std::vector<S> pkgs;
    for (const S &x : phoneapps::parseActivities(r.out)) pkgs.push_back(x.substr(0, x.find('/')));
    const auto add = [w, k](const std::vector<S> &l) {
      const Json &u = w->users[k];
      for (const S &p : l) {
        if (p == "com.twindesk.android" || p == "com.twindesk.android.full") continue;
        w->found.push_back(Json{{"id", p + "@" + js::str(u["id"])}, {"pkg", p}, {"user", u["id"]}, {"kind", u["kind"]}});
      }
    };
    if (!u["kind"].is("clone")) return add(pkgs), walk(w, k + 1);
    // The space holds the phone's own apps too: only what was cloned.
    run(w->c, {"pm", "list", "packages", "-3", "--user", user}, [this, w, k, add, pkgs](const Adb::Result &own) {
      std::set<S> mine;
      for (const S &x : split(own.out, "\n")) {
        const S t = js::trim(x);
        mine.insert(t.rfind("package:", 0) == 0 ? t.substr(8) : t);
      }
      std::vector<S> l;
      for (const S &p : pkgs) if (mine.count(p)) l.push_back(p);
      add(l), walk(w, k + 1);
    });
  });
}

// Every preinstalled app and every app that's turned off, with its state.
void PhoneManage::list(const Phone &c, Done done) {
  struct All {
    Adb::Result r[4];
    int left = 4;
    Done done;
  };
  auto a = std::make_shared<All>();
  a->done = std::move(done);
  const std::vector<adb::Args> ways{{"-s", "-u"}, {"-s"}, {"-s", "-d"}, {"-3", "-d"}};
  for (size_t k = 0; k < 4; k++) {
    adb::Args args{"pm", "list", "packages"};
    args.insert(args.end(), ways[k].begin(), ways[k].end());
    args.insert(args.end(), {"--user", "0"});
    run(c, std::move(args), [a, k](const Adb::Result &r) {
      a->r[k] = r;
      if (--a->left) return;
      const auto &[all, ins, dis, off] = a->r;
      if (all.code) return a->done(Json{{"ok", false}, {"error", why(all, kSilent)}, {"apps", Json::List{}}});
      Json apps = Json::List{};
      const Json own = SysApps::parseLists(all.out, ins.out, dis.out), more = SysApps::parseLists(off.out, off.out, off.out);
      for (Json x : own.list()) x.set("system", true), apps.push(std::move(x));
      for (Json x : more.list()) x.set("system", false), apps.push(std::move(x));
      a->done(Json{{"ok", true}, {"apps", apps}});
    });
  }
}

void PhoneManage::info(const Phone &c, const S &pkg, int user, Done done) {
  const bool manage = managed(c.dev);
  if (!user && !kept_.sizes) { // Android counts once a day
    kept_.sizes = std::make_shared<Later<S>>();
    run(c, {"dumpsys", "diskstats"}, [s = kept_.sizes](const Adb::Result &r) { s->set(r.out); });
  }
  auto at = kept_.roles.find(user);
  if (manage && !SysApps::kept(pkg) && (at == kept_.roles.end() || h_.now() - at->second.first > kRolesMs)) {
    const double now = h_.now();
    at = kept_.roles.insert_or_assign(user, std::make_pair(now, roles(c, user))).first;
  }
  struct All {
    Adb::Result d;
    S sizes;
    Kept roles = std::set<S>();
    int left = 3;
    std::function<void(All &)> end;
  };
  auto a = std::make_shared<All>();
  a->end = [pkg, user, manage, done = std::move(done)](All &x) {
    if (--x.left) return;
    Json p = parsePackage(x.d.out, pkg, user);
    if (!p) return done(no(why({-1, "", x.d.err}, "The phone doesn’t have this app")));
    Json o{{"ok", true}};
    for (const auto &[k, v] : p.map()) o.set(k.c_str(), v);
    o.set("pkg", pkg), o.set("user", user), o.set("size", parseSize(x.sizes, pkg)), o.set("keep", needed(pkg, x.roles)), o.set("manage", manage);
    done(o);
  };
  const RolesPtr r = manage && at != kept_.roles.end() ? at->second.second : nullptr;
  const auto sizes = user ? nullptr : kept_.sizes;
  run(c, {"dumpsys", "package", pkg}, [a](const Adb::Result &x) { a->d = x, a->end(*a); });
  sizes ? sizes->then([a](const S &x) { a->sizes = x, a->end(*a); }) : a->end(*a);
  r ? r->then([a](const Kept &x) { a->roles = x, a->end(*a); }) : a->end(*a);
}

PhoneManage::RolesPtr PhoneManage::roles(const Phone &c, int user) {
  const auto out = std::make_shared<Later<Kept>>();
  struct All {
    Roles r;
    int left = 5;
  };
  auto a = std::make_shared<All>();
  const S u = std::to_string(user);
  using Text = std::optional<S>;
  const auto end = [a, out, user] { if (!--a->left) out->set(parseRoles(a->r, user)); };
  const auto ask = [this, c](adb::Args args, std::function<void(const Text &)> then) {
    run(c, std::move(args), [then = std::move(then)](const Adb::Result &r) {
      const S all = r.out + r.err;
      bool bad = r.code || says(all, {"unknown command", "exception"});
      for (const S &l : split(all, "\n\r")) if (js::lower(l).rfind("error", 0) == 0) bad = true;
      then(bad ? Text() : Text(r.out));
    });
  };
  // The second way of asking only where the first one says nothing.
  const auto either = [ask, end](Text (&to)[2], adb::Args one, adb::Args two) {
    ask(std::move(one), [&to, two = std::move(two), ask, end](const Text &x) {
      to[0] = x, to[1] = std::nullopt;
      if (x && package(js::trim(*x))) return end();
      ask(two, [&to, end](const Text &y) { to[1] = y, end(); });
    });
  };
  ask({"cmd", "package", "resolve-activity", "--brief", "--user", u, "-a", "android.intent.action.MAIN", "-c", "android.intent.category.HOME"}, [a, ask, end, u](const Text &x) {
    a->r.home = x;
    bool good = false;
    if (x) {
      for (size_t k = x->find('/'); k != S::npos; k = x->find('/', k + 1)) if (k && k + 1 < x->size() && word((*x)[k - 1]) && (word((*x)[k + 1]) || (*x)[k + 1] == '.')) good = true;
      for (const S &l : split(*x, "\n\r")) if (l.rfind("android/", 0) == 0) good = false;
    }
    if (good) return a->r.homes = "", end();
    ask({"cmd", "package", "query-activities", "--brief", "--user", u, "-a", "android.intent.action.MAIN", "-c", "android.intent.category.HOME"}, [a, end](const Text &y) { a->r.homes = y, end(); });
  });
  ask({"settings", "get", "--user", u, "secure", "default_input_method"}, [a, end](const Text &x) { a->r.keyboard = x, end(); });
  either(a->r.sms, {"settings", "get", "--user", u, "secure", "sms_default_application"}, {"cmd", "role", "get-role-holders", "--user", u, "android.app.role.SMS"});
  either(a->r.dialer, {"settings", "get", "--user", u, "secure", "dialer_default_application"}, {"cmd", "role", "get-role-holders", "--user", u, "android.app.role.DIALER"});
  ask({"dumpsys", "webviewupdate"}, [a, end](const Text &x) { a->r.webview = x, end(); });
  return out;
}

void PhoneManage::change(const Phone &c, const S &pkg, int user, const Json &o, Done done) {
  const S a = o["a"].s();
  if (!managed(c.dev)) return done(Json{{"ok", false}, {"error", "Turn on “Manage this phone’s apps” first"}, {"needsSwitch", true}});
  if (among(a, {"clear", "off", "uninstall", "remove"}) && !o["sure"].is(true)) return done(no(""));
  if (SysApps::kept(pkg)) return done(no("The phone needs this one")); // before anything runs
  const bool keep = o["keepData"].is(true);
  if (a == "on" || a == "restore") return changed(c, a, pkg, user, keep, std::move(done));
  roles(c, user)->then([this, c, a, pkg, user, keep, done = std::move(done)](const Kept &r) {
    const S n = needed(pkg, r);
    if (!n.empty()) return done(no(n == "needed" ? "The phone needs this one" : "The phone didn’t say which apps it needs, so nothing was changed"));
    changed(c, a, pkg, user, keep, done);
  });
}

void PhoneManage::changed(const Phone &c, const S &a, const S &pkg, int user, bool keep, Done done) {
  if (a == "remove" || a == "restore") {
    const auto sys = std::make_shared<SysApps>(SysApps::Hooks{[s = c.serial] { return s; }, h_.run});
    const auto end = [sys, w = std::weak_ptr<bool>(alive_), done = std::move(done)](const Json &r) { if (!w.expired()) done(r); };
    return a == "remove" ? sys->remove(pkg, end, user) : sys->restore(pkg, end, user);
  }
  const auto go = [this, c, a, pkg, user, keep, done] {
    run(c, argsFor(a, pkg, user, keep), [this, a, user, done](const Adb::Result &r) {
      const S said = r.out + "\n" + r.err;
      if (user) kept_.users = Json(); // its list may have changed
      bool ok = a == "stop" ? !r.code && !failed(r) : a == "off" ? says(said, {"new state: disabled"}) : a == "on" ? says(said, {"new state: enabled", "new state: default"}) : false;
      if (a == "clear" || a == "uninstall") for (const S &l : split(said, "\n\r")) if (l.rfind("Success", 0) == 0) ok = true;
      done(ok ? Json{{"ok", true}} : no(why(r, kSilent)));
    });
  };
  if (a != "uninstall") return go();
  run(c, {"dumpsys", "package", pkg}, [pkg, user, go, done](const Adb::Result &r) { // a preinstalled app goes with Remove, which keeps the phone's copy
    const Json p = parsePackage(r.out, pkg, user);
    if (!p || p["system"].yes()) return done(no(p ? "It came with the phone: use Remove" : "The phone doesn’t have this app"));
    go();
  });
}

} // namespace td
