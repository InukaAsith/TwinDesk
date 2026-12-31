// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appwindows.h"
#include "kdemoves.h"
#include "js.h"
#include "jstext.h"
#include "places.h"
#include "presets.h"

namespace td::apps {
using places::lower;
namespace {
constexpr int kPoll = 250, kIcon = 128, kIdle = 2500, kWait = 700;
constexpr size_t kPopups = 6, kHidden = 500;
const Json kNothing(std::initializer_list<std::pair<std::string, Json>>{});

double round(double v) { return std::floor(v + 0.5); }
bool number(const Json &v) { return v.kind() == Json::Number; }
std::string low(const Json &v) { return lower(js::truthy(v) ? js::str(v) : ""); }
double n(const Json &w, const char *k) { return w[k].num(); }
Id wid(const Json &w) { return w["wid"].num(-1); }
void put(Json &o, const char *k, const Json &v) { if (v.kind() != Json::Null) o.set(k, v); }
void add(Json &o, const Json &more) { for (const auto &[k, v] : more.map()) o.set(k, v); }
bool inside(const Json &p, const Json &w) { return n(p, "x") >= n(w, "x") && n(p, "y") >= n(w, "y") && n(p, "x") < n(w, "x") + n(w, "w") && n(p, "y") < n(w, "y") + n(w, "h"); }
template <class L> void bySize(L &l) { std::stable_sort(l.begin(), l.end(), [](const Json *a, const Json *b) { return n(*a, "w") * n(*a, "h") > n(*b, "w") * n(*b, "h"); }); }
bool size(const Json &v) { return number(v) && std::trunc(v.num()) == v.num() && v.num() >= 50 && v.num() <= 16384; }
bool ends(const std::string &s, const char *e) { const size_t k = strlen(e); return s.size() >= k && !s.compare(s.size() - k, k, e); }
bool explorer(const std::string &exe) {
  const std::string x = lower(exe);
  return ends(x, "explorer.exe") && (x.size() == 12 || x[x.size() - 13] == '\\' || x[x.size() - 13] == '/');
}
bool explorer(const Json &w) { return explorer(w["exe"].s()); }
const Json *find(const Json &l, const std::function<bool(const Json &)> &is) {
  for (const Json &x : l.list()) if (is(x)) return &x;
  return nullptr;
}

// GTK's shadow around a window, cut off its picture: [left, right, top, bottom].
Json insetOf(const Json &w) {
  const auto &l = w["inset"].list();
  if (l.size() != 4) return {};
  Json o = Json::List{};
  bool any = false;
  for (const Json &v : l) {
    const double d = number(v) && !std::isnan(v.num()) ? std::max(0.0, v.num()) : 0;
    any = any || d, o.push(d);
  }
  return any ? o : Json();
}

bool folderId(const std::string &id) { return id == "microsoft.windows.computer" || id == "microsoft.windows.explorer"; }
// Explorer's process has every folder's window and starts all kinds of programs: its process says nothing.
bool matches(const Json &w, const std::string &id, const std::string &exe, const Followed *prev) {
  if (prev && prev->folder) return wid(w) == prev->folder->first && n(w, "pid") == prev->folder->second && explorer(w);
  if ((w["aumid"].kind() == Json::String && lower(w["aumid"].s()) == id) || (!exe.empty() && lower(js::str(w["exe"])) == exe)) return true;
  return prev && (prev->pids.count(n(w, "pid")) || (number(w["ppid"]) && prev->pids.count(n(w, "ppid")))) && !explorer(w);
}
std::vector<const Json *> folderWindows(Followed &a, const std::vector<const Json *> &free, const std::string &id, const Json &all) {
  if (!a.folder) {
    if (a.noSnapshot) return {};
    std::vector<const Json *> fresh, exact;
    for (const Json *w : free) if (!js::truthy((*w)["popup"]) && !js::truthy((*w)["owner"]) && !a.before.count(wid(*w)) && explorer(*w)) {
      fresh.push_back(w);
      if ((*w)["aumid"].kind() == Json::String && lower((*w)["aumid"].s()) == id) exact.push_back(w);
    }
    if (fresh.size() != 1 && exact.size() != 1) return {};
    const Json &to = exact.empty() ? *fresh[0] : *exact[0];
    a.folder = {wid(to), n(to, "pid")};
  }
  const Json *root = nullptr;
  for (const Json *w : free) if (!root && wid(*w) == a.folder->first && n(*w, "pid") == a.folder->second && !js::truthy((*w)["popup"]) && explorer(*w)) root = w;
  if (!root) return {};
  std::vector<const Json *> o;
  for (const Json *w : free) {
    if (n(*w, "pid") != n(*root, "pid")) continue;
    if (w == root || (number((*w)["owner"]) && n(*w, "owner") == wid(*root))) { o.push_back(w); continue; }
    if (!js::truthy((*w)["popup"]) || js::truthy((*w)["owner"])) continue;
    // A menu without an owner: of the first Explorer window where it is.
    if (find(all, [&](const Json &m) { return !js::truthy(m["popup"]) && n(m, "pid") == n(*root, "pid") && inside(*w, m); }) == root) o.push_back(w);
  }
  return o;
}
} // namespace

// ---- what's offered ----

std::vector<std::string> hiddenIds(const Json &v) {
  std::vector<std::string> o;
  for (const Json &x : v.list()) if (x.kind() == Json::String && !x.s().empty() && js::length(x.s()) <= 1024 && o.size() < kHidden && std::find(o.begin(), o.end(), x.s()) == o.end()) o.push_back(x.s());
  return o;
}
std::string Offer::key() const {
  Json ids = Json::List{};
  for (std::string &id : hiddenIds(on_.hidden())) ids.push(std::move(id));
  return Json(Json::List{on_.allowed(), ids}).text();
}
bool Offer::has(const std::string &id) const {
  const auto l = hiddenIds(on_.hidden());
  return std::find(l.begin(), l.end(), id) == l.end();
}
Json Offer::shown(const Json &apps) const {
  const auto l = hiddenIds(on_.hidden());
  Json o = Json::List{};
  for (const Json &a : apps.list()) if (std::find(l.begin(), l.end(), a["id"].s()) == l.end()) o.push(a);
  return o;
}
void Offer::changed() {
  if (!told_ || *told_ == key()) return;
  clock_.cancel(timer_);
  timer_ = clock_.after(kWait, [this] { timer_ = 0; if (told_ && *told_ != key() && on_.connected()) on_.list(); });
}
void Offer::reset() { told_.reset(), clock_.cancel(std::exchange(timer_, 0)); }

Json startApps(const Json &raw, const std::function<std::string(const std::string &)> &folder) {
  static const char *const skip[] = {"uninstall", "uninstaller", "readme", "read me", "help", "documentation", "manual", "website", "web site", "release notes", "license", "support"};
  const auto word = [](char c) { return c == '_' || (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); };
  const auto ascii = [](std::string s) { for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32); return s; };
  const auto skipped = [&](const std::string &name) {
    const std::string s = ascii(name);
    for (const char *w : skip) for (size_t at = s.find(w), end; at != std::string::npos; at = s.find(w, at + 1)) if (end = at + strlen(w), (at == 0 || !word(s[at - 1])) && (end == s.size() || !word(s[end]))) return true;
    return false;
  };
  const auto exeOf = [&](const std::string &id) {
    std::string p;
    if (id.size() > 39 && id[0] == '{' && id[37] == '}' && id[38] == '\\' && id.substr(1, 36).find_first_not_of("0123456789abcdefABCDEF-") == std::string::npos) {
      std::string up = id.substr(0, 38);
      for (char &c : up) if (c >= 'a' && c <= 'z') c = char(c - 32);
      if (const std::string f = folder(up); !f.empty()) p = f + (f.back() == '\\' ? "" : "\\") + id.substr(39);
    } else if (id.size() > 2 && ascii(id)[0] >= 'a' && ascii(id)[0] <= 'z' && id[1] == ':' && id[2] == '\\') p = id;
    return ends(ascii(p), ".exe") ? lower(p) : std::string();
  };
  Json::List l;
  std::set<std::string> seen;
  const Json one = Json::List{raw};
  for (const Json &a : (raw.kind() == Json::Array ? raw : one).list()) {
    if (a["Name"].kind() != Json::String || a["AppID"].kind() != Json::String || skipped(a["Name"].s())) continue;
    const std::string &id = a["AppID"].s(), small = ascii(id);
    const size_t dot = small.rfind('.'), len = dot == std::string::npos ? 0 : small.size() - dot - 1; // no .chm, .url, .txt…
    if (len >= 2 && len <= 4 && std::all_of(small.begin() + ptrdiff_t(dot) + 1, small.end(), [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z'); }) && !ends(small, ".exe")) continue;
    if (seen.insert(lower(id)).second) l.push_back(Json{{"id", id}, {"name", a["Name"]}, {"exe", exeOf(id)}});
  }
  std::stable_sort(l.begin(), l.end(), [](const Json &a, const Json &b) { return js::compare(a["name"].s(), b["name"].s()) < 0; });
  return l;
}

// ---- Windows and Linux ----

AppWindows::AppWindows(Clock &clock, System system, bool wayland, Hooks hooks)
    : clock_(clock), system_(system), wayland_(wayland && system == Linux), on_(std::move(hooks)),
      offer_(clock, {[this] { return setting("hidden"); }, [this] { return on_.allowed(); }, [this] { return on_.connected(); }, [this] { sendList(); }}) {}
AppWindows::~AppWindows() {
  if (on_.kde) on_.kde->gone(this);
  clock_.cancel(timer_);
  for (const M &m : moved_) clock_.cancel(m->timer);
}

std::function<void(const std::string &, const Json &)> AppWindows::safe(Done d) const {
  return [d = std::move(d), a = std::weak_ptr<char>(alive_)](const std::string &why, const Json &v) { if (!a.expired()) d(why, v); };
}
bool AppWindows::rezumes() const { return std::any_of(launched_.begin(), launched_.end(), [](const A &a) { return a->rz; }); }
bool AppWindows::current(int64_t g) const { return !windows() || (!stopped_ && (on_.allowed() || rezumes() || !moved_.empty()) && g == generation_ && on_.connected()); }
AppWindows::A AppWindows::followed(const std::string &id) const {
  for (const A &a : launched_) if (a->id == id) return a;
  return nullptr;
}
void AppWindows::follow(A a) {
  for (A &x : launched_) if (x->id == a->id) return void(x = std::move(a));
  launched_.push_back(std::move(a));
}
void AppWindows::drop(const std::string &id) { launched_.erase(std::remove_if(launched_.begin(), launched_.end(), [&](const A &a) { return a->id == id; }), launched_.end()); }
AppWindows::M AppWindows::movedOne(Id w) const {
  for (const M &m : moved_) if (m->wid == w) return m;
  return nullptr;
}
bool AppWindows::movedHere(Id w) const { return movedOne(w) || (on_.kde && !on_.kde->uuid(this, w).empty()); }
const Json *AppWindows::window(Id w) const { return find(windows_, [&](const Json &x) { return wid(x) == w; }); }
bool AppWindows::popup(Id w) const { return find(windows_, [&](const Json &x) { return wid(x) == w && js::truthy(x["popup"]); }); }

KdeMoves *AppWindows::kde() const { return on_.kde && on_.kde->active(on_.settings()["pcApps"]) ? on_.kde : nullptr; }
bool AppWindows::movable() const { return accepts_ && js::truthy(setting("moveWindows")) && on_.connected() && !on_.bluetooth(); }
size_t AppWindows::moved() const { return moved_.size() + (on_.kde ? on_.kde->moved(this) : 0); }
void AppWindows::geometry(Id w, const Json &info) {
  for (const auto &s : streams_) if (s.first == w) return on_.geometry(s.second, info);
}

void AppWindows::welcome() { offer_.reset(), generation_++, accepts_ = false, sent_.clear(); }
void AppWindows::closed() {
  offer_.reset(), generation_++;
  if (windows()) clock_.cancel(std::exchange(timer_, 0));
  accepts_ = false, launched_.clear();
  bringBack();
  sync(Json::List{});
}

bool AppWindows::message(const Json &m) {
  const std::string &t = m["t"].s();
  const bool mine = number(m["wid"]) && window(wid(m));
  if (t == "papp.policy") {
    accepts_ = m["accept"].yes();
    if (!accepts_ && kde()) bringBack();
    if (accepts_ && on_.allowed()) build({}); // the icons, before they're asked for
    sync(windows_);
    if (on_.changed) on_.changed();
  } else if (t == "papps.list") sendList();
  else if (t == "papp.launch") { if (m["id"].kind() == Json::String) launch(m["id"].s()); }
  else if (t == "papp.focus") { if (mine && !popup(wid(m))) raise(wid(m)); }
  // Closed over there: a moved one comes back, one ReZume sent stays open here.
  else if (t == "papp.close") {
    if (!mine || (kde() && popup(wid(m)))) return true;
    if (movedHere(wid(m))) bringBack(wid(m));
    else if (!unfollow(wid(m))) on_.helper("winClose", Json{{"wid", m["wid"]}});
  } else if (t == "papp.return") { if (number(m["wid"]) && movedHere(wid(m))) bringBack(wid(m), true); }
  else if (t == "papp.size") {
    if (!mine || popup(wid(m)) || !size(m["w"]) || !size(m["h"])) return true;
    if (KdeMoves *k = kde()) k->resize(this, wid(m), m["w"].num(), m["h"].num());
    else on_.helper("winSize", Json{{"wid", m["wid"]}, {"w", m["w"]}, {"h", m["h"]}});
  } else if (!t.compare(0, 3, "in.") && m["wid"].kind() != Json::Null) input(m);
  else return false;
  return true;
}

void AppWindows::shown() { if (!launched_.empty() || (!windows() && moved())) poll(true); }
void AppWindows::helperReady() { moveKey(); }
void AppWindows::state(int session, const std::string &status, const std::string &error) {
  if (KdeMoves *k = kde()) {
    for (const auto &s : streams_) if (s.second == session) return k->state(this, Id(s.first), status, error);
    return;
  }
  if (status != "ended" && status != "failed") return;
  for (auto s = streams_.begin(); s != streams_.end();) {
    if (s->second != session) { ++s; continue; }
    failed_.insert(s->first);
    s = streams_.erase(s);
    on_.stop(session);
  }
}

// Off: nothing is followed or sent any more, except what ReZume sent; the apps go on.
void AppWindows::apply() {
  generation_++;
  if (on_.kde) on_.kde->apply(); // off: its windows come back first
  if (!js::truthy(setting("moveWindows"))) bringBack();
  moveKey();
  if (!kde() && !on_.allowed()) {
    launched_.erase(std::remove_if(launched_.begin(), launched_.end(), [](const A &a) { return !a->rz; }), launched_.end());
    if (!launched_.empty()) poll(true);
    else sync(Json::List{});
  }
  offer_.changed();
  if (on_.changed) on_.changed();
}
void AppWindows::moveKey() { on_.helper("moveWin", Json{{"key", js::truthy(setting("moveWindows")) && !wayland_ ? setting("moveKey") : Json("")}}); }

bool AppWindows::adopt(const std::string &app) {
  if (wayland_ || stopped_ || app.empty() || !on_.connected()) return false;
  const std::string key = lower(app);
  if (windows() && !ends(key, ".exe")) return false;
  for (const A &a : launched_) if ((windows() ? a->exe : a->cls) == key) return a->skip.clear(), poll(true), true;
  const A a = std::make_shared<Followed>();
  a->id = app, (windows() ? a->exe : a->cls) = key, a->rz = true, a->since = clock_.now();
  follow(a);
  poll(true);
  return true;
}
void AppWindows::unadopt(const std::string &app) {
  const size_t had = launched_.size();
  launched_.erase(std::remove_if(launched_.begin(), launched_.end(), [&](const A &a) { return a->rz && (app.empty() || a->id == app); }), launched_.end());
  if (launched_.size() != had) poll(true);
}
bool AppWindows::unfollow(Id w) {
  const Json *x = window(w);
  const A a = x ? followed((*x)["id"].s()) : nullptr;
  if (!a || !a->rz) return false;
  a->skip.insert(w);
  raise(w);
  poll(true);
  return true;
}
void AppWindows::raise(Id w) {
  if (kde()) return; // KWin's take the focus with a real press only
  raised_ = w, on_.helper("winRaise", Json{{"wid", w}});
}

// ---- the list ----

void AppWindows::apps(Done done) {
  if (apps_.kind() == Json::Array && clock_.now() - appsAt_ < 60000) return done("", apps_);
  on_.list(safe([this, done](const std::string &why, const Json &l) {
    if (!why.empty()) return done(why, Json());
    apps_ = windows() ? l : l, appsAt_ = clock_.now();
    done("", apps_);
  }));
}
void AppWindows::own(Done done) { build(std::move(done)); }
void AppWindows::build(Done done) { // one at a time
  building_.push_back(done ? std::move(done) : [](const std::string &, const Json &) {});
  if (building_.size() > 1) return;
  apps([this](const std::string &why, const Json &) { why.empty() ? icons(0) : built(why); });
}
void AppWindows::icons(size_t from) { // drawn once
  const auto &l = apps_.list();
  while (from < l.size() && icons_.count(l[from]["id"].s())) from++;
  if (from >= l.size()) return built("");
  if (!windows()) return on_.icon(l[from], [this, id = l[from]["id"].s(), from, a = std::weak_ptr<char>(alive_)](const std::string &icon) {
    if (a.expired()) return;
    icons_[id] = icon;
    icons(from + 1);
  });
  std::vector<std::string> ids; // a few at a time: each answer of the helper is quick
  Json paths = Json::List{};
  for (; from < l.size() && ids.size() < 15; from++) if (const std::string &id = l[from]["id"].s(); !icons_.count(id)) ids.push_back(id), paths.push("shell:AppsFolder\\" + id);
  on_.request("icons", Json{{"size", kIcon}, {"paths", paths}}, safe([this, ids, from](const std::string &why, const Json &r) {
    if (why.empty() && js::truthy(r)) for (size_t k = 0; k < ids.size(); k++) icons_[ids[k]] = r["icons"].at(k).s(); // else the next time
    icons(from);
  }));
}
void AppWindows::built(const std::string &why) {
  Json o = Json::List{};
  if (why.empty()) for (const Json &a : apps_.list()) {
    const auto i = icons_.find(a["id"].s());
    o.push(Json{{"id", a["id"]}, {"name", a["name"]}, {"icon", i == icons_.end() ? "" : i->second}});
  }
  for (const Done &d : std::exchange(building_, {})) d(why, o);
}

void AppWindows::sendList() {
  offer_.asked();
  const auto say = [this](Json apps) { on_.send(Json{{"t", "papps.result"}, {"apps", std::move(apps)}}); };
  if (!on_.allowed() || wayland_) {
    if (wayland_) message_ = "Needs an Xorg session: Wayland doesn’t let apps show other apps’ windows";
    if (!windows() && on_.changed) on_.changed();
    return say(Json::List{});
  }
  build([this, say, g = generation_](const std::string &why, const Json &l) {
    if (!current(g)) return;
    message_ = why.empty() ? "" : (windows() ? "Couldn’t list this PC’s apps: " : "Couldn’t list this computer’s apps: ") + why;
    say(why.empty() ? offer_.shown(l) : Json(Json::List{}));
    if (on_.changed) on_.changed();
  });
}

// ---- opening one ----

void AppWindows::answer(const std::string &id, bool ok, const std::string &why) {
  Json m{{"t", "papp.launched"}, {"id", id}, {"ok", ok}};
  if (!why.empty()) m.set("why", why);
  on_.send(m);
}
void AppWindows::launch(const std::string &id) {
  if (windows() && !pending_.insert(id).second) return;
  const auto over = [this, id](bool ok, const std::string &why) { pending_.erase(id), answer(id, ok, why); };
  const bool hid = !offer_.has(id); // as if it weren't there
  if (!on_.allowed()) return over(false, "This computer doesn’t let you open its apps (its Apps tab)");
  if (wayland_) return over(false, "Needs an Xorg session on this computer");
  apps([this, id, hid, over, g = generation_](const std::string &, const Json &l) {
    if (!current(g)) return void(pending_.erase(id));
    const Json *app = find(l, [&](const Json &a) { return a["id"].s() == id; });
    if (!app || hid) return over(false, windows() ? "No such app on this PC" : "No such app on this computer");
    if (const Json *open = find(windows_, [&](const Json &w) { return w["id"].s() == id; })) return raise(wid(*open)), over(true, "");
    struct Both {
      Json now, min;
      int left = 2;
    };
    const auto both = std::make_shared<Both>();
    const auto got = [this, both, id, hid, g, app = *app](Json Both::*to) {
      return safe([this, both, id, hid, g, app, to](const std::string &why, const Json &r) {
        (*both).*to = why.empty() ? r : Json();
        if (!--both->left) launchNow(id, hid, app, g, both->now, both->min);
      });
    };
    on_.request("windows", kNothing, got(&Both::now));
    if (windows()) on_.request("deckMinWins", kNothing, got(&Both::min));
    else on_.request("windows", Json{{"minimized", true}}, got(&Both::min));
  });
}

void AppWindows::launchNow(const std::string &id, bool, const Json &app, int64_t g, const Json &now, const Json &min) {
  if (!current(g)) return void(pending_.erase(id));
  const A prev = followed(id), a = std::make_shared<Followed>();
  a->id = id, a->since = clock_.now();
  for (const Json &w : now["windows"].list()) a->before.insert(wid(w)), a->beforePids.insert(n(w, "pid"));
  std::string exe = app["exe"].s();
  if (!windows()) {
    a->cls = low(js::truthy(app["wmClass"]) ? app["wmClass"] : Json(ends(id, ".desktop") ? id.substr(0, id.size() - 8) : id));
    exe = js::trim(app["exec"].s());
    size_t k = 0, len;
    while (k < exe.size() && !js::space(js::letter(exe, k, len))) k += len;
    exe = exe.substr(0, k), exe = lower(exe.substr(exe.rfind('/') + 1));
  }
  std::pair<Id, std::string> pi;
  const Json *back = find(min["windows"], [&](const Json &w) {
    if (windows()) return matches(w, lower(id), exe, prev.get());
    pi = js::truthy(w["pid"]) ? on_.process(n(w, "pid")) : std::pair<Id, std::string>();
    return (!a->cls.empty() && (low(w["cls"]) == a->cls || low(w["inst"]) == a->cls)) || (!exe.empty() && pi.second == exe) ||
           (prev && ((!prev->exe.empty() && pi.second == prev->exe) || prev->pids.count(n(w, "pid")) || prev->pids.count(pi.first)));
  });
  if (back) { // it's open, minimized
    if (prev) a->pids = prev->pids;
    if (js::truthy((*back)["pid"]) && (!windows() || !explorer(*back))) a->pids.insert(n(*back, "pid"));
    a->had = true, a->lastSeen = clock_.now();
    if (windows()) {
      if (explorer(*back)) a->folder = {wid(*back), n(*back, "pid")};
      a->exe = !exe.empty() ? exe : low((*back)["exe"]);
    } else a->exe = prev && !prev->exe.empty() ? prev->exe : !pi.second.empty() ? pi.second : exe;
    follow(a);
    raise(wid(*back));
    if (windows()) poll(true), pending_.erase(id), answer(id, true);
    else answer(id, true), poll(true);
    return;
  }
  if (windows()) {
    a->exe = exe, a->noSnapshot = now["windows"].kind() != Json::Array;
    for (const Json &w : min["windows"].list()) if (explorer(w)) a->before.insert(wid(w));
    follow(a);
  }
  on_.launch(app, safe([this, id, a, g](const std::string &why, const Json &started) {
    pending_.erase(id);
    if (!current(g)) return;
    if (!why.empty()) {
      if (windows()) drop(id);
      return answer(id, false, why);
    }
    if (!windows()) {
      a->exe = low(started["exe"]);
      if (js::truthy(started["pid"])) a->pids.insert(n(started, "pid"));
      a->since = clock_.now();
      follow(a);
    }
    answer(id, true);
    poll();
  }));
}

// ---- looking at the windows ----

void AppWindows::poll(bool now) {
  if (kde()) return; // only KWin knows Wayland's windows
  if (ticking_) return void(again_ = again_ || now);
  if (timer_ && !now) return;
  clock_.cancel(timer_);
  timer_ = clock_.after(0, [this] { tick(); });
}
void AppWindows::tick() {
  timer_ = 0, ticking_ = true;
  look();
}
void AppWindows::look() {
  again_ = false;
  if ((launched_.empty() && moved_.empty()) || !on_.connected() || !current(generation_)) return ticking_ = false, sync(Json::List{});
  on_.request("windows", kNothing, safe([this, g = generation_](const std::string &why, const Json &r) {
    if (!current(g)) return void(ticking_ = false);
    if (why.empty() && r["windows"].kind() == Json::Array) match(r["windows"]);
    if (again_) return look();
    ticking_ = false;
    if ((!launched_.empty() || !moved_.empty()) && !timer_ && current(generation_)) timer_ = clock_.after(kPoll, [this] { tick(); });
  }));
}

// Which windows are whose: by what the app's entry says, its program, or a process that's known to be its own, and their
// children. What came through a starter shows its program with the first new window.
void AppWindows::match(Json all) {
  const int64_t now = clock_.now();
  if (!windows()) {
    std::map<Id, std::pair<Id, std::string>> info;
    for (Json &w : all.items()) {
      const Id pid = n(w, "pid");
      auto i = info.find(pid);
      if (i == info.end()) i = info.emplace(pid, pid ? on_.process(pid) : std::pair<Id, std::string>()).first;
      w.set("exe", i->second.second), w.set("ppid", i->second.first), w.set("scale", 1);
    }
  }
  Json out = Json::List{};
  std::vector<Json> pops;
  std::set<Id> taken;
  const auto more = [&](Json &e, const Json &w, double x, double y) {
    Json at = w;
    at.set("x", x), at.set("y", y);
    add(e, on_.area(at));
    if (!windows()) put(e, "inset", insetOf(w));
  };
  const auto entry = [](const Json &w, const std::string &id) {
    Json e{{"wid", w["wid"]}, {"id", id}};
    return e;
  };
  const auto sizes = [](Json &e, const Json &w) { put(e, "title", w["title"]), e.set("w", w["w"]), e.set("h", w["h"]), put(e, "scale", w["scale"]); };
  const auto pop = [&](const Json &w, const std::string &id, const Json &owner, bool inset) {
    Json e = entry(w, id);
    sizes(e, w), e.set("popup", true), e.set("owner", owner["wid"]), e.set("x", n(w, "x") - n(owner, "x")), e.set("y", n(w, "y") - n(owner, "y"));
    if (inset && !windows()) put(e, "inset", insetOf(w));
    taken.insert(wid(w)), pops.push_back(std::move(e));
  };
  const auto big = [](const Json &w) { return n(w, "w") >= 64 || n(w, "h") >= 64; }; // no hints

  for (const M &m : std::vector(moved_)) { // that one window with its menus, not its app's others
    const Json *w = find(all, [&](const Json &x) { return wid(x) == m->wid; });
    if (!w) { moved_.erase(std::find(moved_.begin(), moved_.end(), m)); clock_.cancel(m->timer); continue; }
    taken.insert(m->wid);
    Json e = entry(*w, "moved");
    e.set("moved", true), sizes(e, *w), more(e, *w, m->x, m->y);
    out.push(std::move(e));
    std::vector<const Json *> menus;
    for (const Json &p : all.list()) if (js::truthy(p["popup"]) && n(p, "pid") == m->pid && !taken.count(wid(p)) && big(p) && menus.size() < kPopups) menus.push_back(&p);
    for (const Json *p : menus) pop(*p, "moved", *w, false);
  }

  for (const A &a : std::vector(launched_)) {
    const std::string id = lower(a->id);
    std::vector<const Json *> free, mine, main;
    for (const Json &w : all.list()) if (!taken.count(wid(w)) && !a->skip.count(wid(w))) free.push_back(&w);
    const auto split = [&] { main.clear(); for (const Json *w : mine) if (!js::truthy((*w)["popup"])) main.push_back(w); };
    const bool starting = now - a->since > 1500 && now - a->since < 20000;
    const auto fresh = [&](const std::vector<const Json *> &l) -> const Json * {
      for (const Json *w : l) if (!js::truthy((*w)["popup"]) && !a->before.count(wid(*w)) && !a->beforePids.count(n(*w, "pid"))) return w;
      return nullptr;
    };
    if (windows()) {
      for (const Json *w : free) if (matches(*w, id, a->exe, a.get())) mine.push_back(w);
      split();
      if (!a->folder && !folderId(id) && a->exe.empty() && main.empty() && starting) if (const Json *w = fresh(free)) a->exe = low((*w)["exe"]), mine.push_back(w), split();
      if (!a->rz && (a->folder || folderId(id) || explorer(a->exe) || std::any_of(main.begin(), main.end(), [](const Json *w) { return explorer(*w); }))) mine = folderWindows(*a, free, id, all), split();
    } else {
      for (const Json *w : free) if ((!a->cls.empty() && (low((*w)["cls"]) == a->cls || low((*w)["inst"]) == a->cls)) || (!a->exe.empty() && low((*w)["exe"]) == a->exe) || a->pids.count(n(*w, "pid")) || a->pids.count(n(*w, "ppid"))) mine.push_back(w);
      split();
      if (main.empty() && !a->rz && starting) if (const Json *w = fresh(free)) a->exe = low((*w)["exe"]), main = {w};
    }
    for (const Json *w : main) {
      taken.insert(wid(*w));
      if (!windows() || !explorer(*w)) a->pids.insert(n(*w, "pid"));
      Json e = entry(*w, a->id);
      sizes(e, *w), more(e, *w, n(*w, "x"), n(*w, "y"));
      out.push(std::move(e));
    }
    // A menu goes over its owner; most have none: the window of its process raised last, the one under it, or the first.
    std::vector<const Json *> menus;
    for (const Json *w : mine) if (js::truthy((*w)["popup"]) && big(*w)) menus.push_back(w);
    bySize(menus);
    if (menus.size() > kPopups) menus.resize(kPopups);
    for (const Json *w : menus) {
      const Json *owner = nullptr, *under = nullptr, *last = nullptr, *same = nullptr;
      for (const Json *m : main) {
        if (!owner && number((*w)["owner"]) && wid(*m) == n(*w, "owner")) owner = m;
        if (n(*m, "pid") != n(*w, "pid")) continue;
        if (!same) same = m;
        if (!last && wid(*m) == raised_) last = m;
        if (!under && inside(*w, *m)) under = m;
      }
      if (!owner) owner = last ? last : under ? under : same ? same : main.empty() ? nullptr : main[0];
      if (owner) pop(*w, a->id, *owner, true);
    }
    if (!main.empty()) a->had = true, a->lastSeen = now;
    if ((a->had && now - a->lastSeen > 3000) || (!a->had && now - a->since > 30000)) drop(a->id);
  }
  for (Json &p : pops) out.push(std::move(p)); // after their owners
  sync(std::move(out));
}

// The list over there when it changed, and one stream for each window.
void AppWindows::sync(Json list) {
  const std::string key = list.text();
  const bool changed = key != sent_;
  if (changed && on_.connected()) {
    Json l = list;
    for (Json &w : l.items()) w.erase("inset");
    on_.send(Json{{"t", "papp.windows"}, {"windows", std::move(l)}});
  }
  sent_ = key, windows_ = std::move(list);
  for (auto f = failed_.begin(); f != failed_.end();) f = window(*f) ? std::next(f) : failed_.erase(f);
  KdeMoves *const k = kde();
  const bool want = accepts_ && (windows() ? current(generation_) : k || on_.allowed() || rezumes() || !moved_.empty()); // moved: 4.0 mends linux/pcapps.js here, which gave it no picture unless apps are shared too
  const auto offered = [&](const Json &x) { return !k || (js::truthy(x["popup"]) ? !k->popup(this, wid(x)).empty() && !k->uuid(this, n(x, "owner")).empty() : js::truthy(x["moved"]) && !k->uuid(this, wid(x)).empty()); };
  for (const auto &[w, session] : std::vector(streams_)) {
    const Json *x = window(w);
    if (!want || !x || !offered(*x)) {
      streams_.erase(std::find(streams_.begin(), streams_.end(), std::pair(w, session)));
      on_.stop(session);
    } else if (changed && !windows()) on_.inset(session, (*x)["inset"]);
  }
  if (windows() && (!want || windows_.list().empty())) on_.release();
  const Json now = want ? windows_ : Json();
  for (const Json &w : now.list()) {
    if (!offered(w) || failed_.count(wid(w)) || std::any_of(streams_.begin(), streams_.end(), [&](const auto &s) { return s.first == wid(w); })) continue;
    const Json s = on_.settings();
    const auto parent = std::find_if(streams_.begin(), streams_.end(), [&](const auto &p) { return p.first == n(w, "owner"); });
    const std::string menu = k ? k->popup(this, wid(w)) : "";
    if (!menu.empty() && parent == streams_.end()) continue;
    Json o{{"width", 3840}, {"height", 2160}, {"follow", true}, {"mbps", s["pcScreen"]["mbps"]}, {"fps", on_.fps()}, {"steady", s["monitor"]["pacing"].is("steady")}};
    if (!k) o.set("sourceId", "window:" + js::str(w["wid"]) + ":0");
    else o.set("kdeWindow", menu.empty() ? k->uuid(this, wid(w)) : menu);
    if (!menu.empty()) o.set("kdeParent", parent->second);
    if (!windows()) put(o, "inset", w["inset"]);
    o.set("offer", Json{{"kind", "window"}, {"wid", w["wid"]}});
    streams_.emplace_back(wid(w), on_.start(o));
  }
  if (!windows() && windows_.list().empty()) on_.release();
  if (changed && on_.changed) on_.changed();
}

void AppWindows::input(const Json &m) {
  const Id w = wid(m);
  if (!number(m["wid"]) || std::none_of(streams_.begin(), streams_.end(), [&](const auto &s) { return s.first == w; })) return;
  if (KdeMoves *k = kde()) return k->input(this, m);
  // A moved one, or its menu, is on a screen while it's used there: the pointer has to reach it. Not while this computer
  // drives the other: on Linux the helper has the pointer then.
  const Json *x = window(w);
  const bool menu = popup(w);
  Id moved = 0;
  if (windows() || on_.inputAllowed()) moved = movedOne(w) ? w : x && menu && movedOne(n(*x, "owner")) ? n(*x, "owner") : 0;
  if (moved) touch(moved);
  std::function<void()> up;
  if (!menu) up = [this, w] { raise(w); }; // raising a menu would close it
  on_.input(m, [this, w](double px, double py) { on_.helper("winMove", Json{{"wid", w}, {"x", px}, {"y", py}}); }, up, moved != 0);
}

// ---- moved across the edge ----

// It comes back to where it was grabbed (from), not to the edge it was taken to.
void AppWindows::moveOut(Id w, std::optional<std::pair<double, double>> from, std::function<void(bool)> done) {
  if (wayland_ || !w || !js::truthy(setting("moveWindows")) || !accepts_ || movedOne(w) || window(w) || on_.bluetooth()) return done(false);
  on_.request("windows", kNothing, safe([this, w, from, done](const std::string &why, const Json &r) {
    const Json *x = why.empty() ? find(r["windows"], [&](const Json &v) { return wid(v) == w && !js::truthy(v["popup"]); }) : nullptr;
    if (!x) return done(false);
    const M had = movedOne(w), m = std::make_shared<Moved>();
    *m = {w, n(*x, "pid"), round(from ? from->first : n(*x, "x")), round(from ? from->second : n(*x, "y")), n(*x, "w"), n(*x, "h")};
    if (had) clock_.cancel(had->timer), *std::find(moved_.begin(), moved_.end(), had) = m;
    else moved_.push_back(m);
    clock_.after(60, [this, w, a = std::weak_ptr<char>(alive_)] { if (!a.expired() && movedOne(w)) on_.helper("winPark", Json{{"wid", w}}); }); // once the grab let go
    poll(true);
    if (on_.changed) on_.changed();
    done(true);
  }));
}
void AppWindows::bringBack(std::optional<Id> w, bool home) {
  if (KdeMoves *k = kde(); k && k->moved(this)) return k->back(this, w);
  bool any = false;
  for (const M &m : std::vector(moved_)) {
    if (w && m->wid != *w) continue;
    moved_.erase(std::find(moved_.begin(), moved_.end(), m)), clock_.cancel(m->timer);
    any = true;
    double x = m->x, y = m->y;
    if (home) { // dragged back: where the pointer comes in, its title bar under it
      const auto p = on_.cursor();
      x = round(p.first - m->w / 2), y = std::max(0.0, round(p.second - 12));
    }
    on_.helper("winPlace", Json{{"wid", m->wid}, {"x", x}, {"y", y}});
  }
  if (!any) return;
  if (!stopped_) poll(true);
  if (on_.changed) on_.changed();
}
void AppWindows::touch(Id w) {
  const M m = movedOne(w);
  if (!m) return;
  if (!std::exchange(m->out, true)) on_.helper("winPlace", Json{{"wid", w}, {"x", m->x}, {"y", m->y}});
  clock_.cancel(m->timer);
  m->timer = clock_.after(kIdle, [this, w, m] {
    if (movedOne(w) == m && std::exchange(m->out, false)) on_.helper("winPark", Json{{"wid", w}});
  });
}

void AppWindows::shutdown() {
  offer_.reset();
  if (windows()) {
    stopped_ = true, generation_++;
    clock_.cancel(std::exchange(timer_, 0));
    windows_ = Json::List{};
    on_.release();
  }
  launched_.clear();
  bringBack();
  for (const auto &s : std::exchange(streams_, {})) on_.stop(s.second);
}
Json AppWindows::view() const {
  Json o(std::initializer_list<std::pair<std::string, Json>>{});
  if (!windows()) o.set("wayland", wayland_);
  add(o, Json{{"allow", on_.allowed()}, {"macAccepts", accepts_}, {"open", windows_.list().size()}, {"streaming", streams_.size()}, {"moved", moved()}, {"moveWindows", setting("moveWindows")}, {"moveKey", setting("moveKey")},
              {"hidden", js::truthy(setting("hidden")) ? setting("hidden") : Json(Json::List{})}, {"message", message_}});
  return o;
}

// ---- the Mac ----

MacApps::MacApps(Clock &clock, Hooks hooks)
    : clock_(clock), on_(std::move(hooks)), offer_(clock, {[this] { return setting("hidden"); }, [this] { return on_.allowed(); }, [this] { return on_.connected(); }, [this] { sendList(); }}) {}
MacApps::~MacApps() { clock_.cancel(timer_); }

std::function<void(const std::string &, const Json &)> MacApps::safe(Done d) const {
  return [d = std::move(d), a = std::weak_ptr<char>(alive_)](const std::string &why, const Json &v) { if (!a.expired()) d(why, v); };
}
bool MacApps::rezumes() const { return std::any_of(launched_.begin(), launched_.end(), [](const A &a) { return a->rz; }); }
MacApps::A MacApps::followed(const std::string &id) const {
  for (const A &a : launched_) if (a->id == id) return a;
  return nullptr;
}
void MacApps::drop(const std::string &id) { launched_.erase(std::remove_if(launched_.begin(), launched_.end(), [&](const A &a) { return a->id == id; }), launched_.end()); }
Moved *MacApps::movedOne(Id w) {
  for (Moved &m : moved_) if (m.wid == w) return &m;
  return nullptr;
}
const Json *MacApps::window(Id w) const { return find(windows_, [&](const Json &x) { return wid(x) == w; }); }
bool MacApps::popup(Id w) const { return find(windows_, [&](const Json &x) { return wid(x) == w && js::truthy(x["popup"]); }); }
void MacApps::quiet(const char *cmd, Json args) { on_.request(cmd, std::move(args), [](const std::string &, const Json &) {}); }
void MacApps::focus(Id w) { quiet("appFocus", Json{{"wid", w}}); }

void MacApps::client() { offer_.reset(), accepts_ = false, sent_.clear(); }
void MacApps::closed() {
  if (on_.connected()) return;
  offer_.reset(), accepts_ = false, launched_.clear();
  bringBack();
  sync(Json::List{});
}
bool MacApps::message(const Json &m) {
  const std::string &t = m["t"].s();
  const Id w = wid(m);
  const Json *mine = number(m["wid"]) ? window(w) : nullptr;
  if (t == "papp.policy") accepts_ = m["accept"].yes(), sync(windows_);
  else if (t == "papps.list") sendList();
  else if (t == "papp.launch") { if (m["id"].kind() == Json::String) launch(m["id"].s()); }
  else if (t == "papp.focus") { if (mine && !popup(w)) focus(w); }
  else if (t == "papp.close") {
    if (!mine) return true;
    if (movedOne(w)) bringBack(w);
    else if (!unfollow(w)) quiet("appClose", Json{{"wid", w}});
  } else if (t == "papp.return") { if (number(m["wid"]) && movedOne(w)) bringBack(w, true); }
  else if (t == "papp.size") {
    if (mine && !js::truthy((*mine)["popup"]) && size(m["w"]) && size(m["h"])) quiet("appResize", Json{{"wid", w}, {"w", n(m, "w") / n(*mine, "scale")}, {"h", n(m, "h") / n(*mine, "scale")}});
  } else if ((t == "in.mm" || t == "in.md" || t == "in.mu" || t == "in.wh" || t == "in.kd" || t == "in.ku") && m["wid"].kind() != Json::Null) input(m);
  else return false;
  return true;
}
void MacApps::state(int session, const std::string &status) {
  if (status != "ended" && status != "failed") return;
  for (auto s = streams_.begin(); s != streams_.end();) {
    if (s->second != session) { ++s; continue; }
    failed_.insert(s->first), s = streams_.erase(s);
    on_.stop(session);
  }
}
void MacApps::apply() {
  if (!js::truthy(setting("moveWindows"))) bringBack();
  moveKey();
  if (!on_.allowed()) {
    launched_.erase(std::remove_if(launched_.begin(), launched_.end(), [](const A &a) { return !a->rz; }), launched_.end());
    if (!launched_.empty()) poll();
    else sync(Json::List{});
  }
  offer_.changed();
}
void MacApps::moveKey() { on_.helper("moveWin", Json{{"key", !js::truthy(setting("moveWindows")) ? Json("") : js::truthy(setting("moveKey")) ? setting("moveKey") : Json("MetaRight")}}); }

void MacApps::own(std::function<void(const Json &)> done) {
  on_.request("appsList", kNothing, safe([done](const std::string &why, const Json &r) {
    Json o = Json::List{};
    if (why.empty()) for (const Json &a : r["apps"].list()) o.push(Json{{"id", a["id"]}, {"name", a["name"]}, {"icon", js::truthy(a["icon"]) ? a["icon"] : Json("")}});
    done(o);
  }));
}
void MacApps::sendList() {
  offer_.asked();
  const auto say = [this](Json apps) { on_.send(Json{{"t", "papps.result"}, {"apps", std::move(apps)}}); };
  if (!on_.allowed()) return say(Json::List{});
  own([this, say](const Json &l) { say(offer_.shown(l)); });
}

void MacApps::adopt(const std::string &id, std::function<void(bool)> done) {
  if (id.empty() || id.size() > 200 || id.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.-") != std::string::npos || !on_.connected()) return done(false);
  if (const A had = followed(id)) return had->skip.clear(), poll(), done(true);
  on_.request("appLaunch", Json{{"appId", id}}, safe([this, id, done](const std::string &why, const Json &r) { // it runs: this says its process
    if (!why.empty() || !js::truthy(r["pid"])) return done(false);
    const A a = std::make_shared<Followed>();
    a->id = id, a->rz = true, a->pids = {n(r, "pid")}, a->since = clock_.now();
    const auto was = std::find_if(launched_.begin(), launched_.end(), [&](const A &x) { return x->id == id; }); // opened meanwhile: in its place
    if (was != launched_.end()) *was = a;
    else launched_.push_back(a);
    poll();
    done(true);
  }));
}
void MacApps::unadopt(const std::string &app) {
  const size_t had = launched_.size();
  launched_.erase(std::remove_if(launched_.begin(), launched_.end(), [&](const A &a) { return a->rz && (app.empty() || a->id == app); }), launched_.end());
  if (launched_.size() != had && launched_.empty()) sync(Json::List{});
}
bool MacApps::unfollow(Id w) {
  const Json *x = window(w);
  const A a = x ? followed((*x)["id"].s()) : nullptr;
  if (!a || !a->rz) return false;
  a->skip.insert(w);
  focus(w);
  return true;
}
void MacApps::launch(const std::string &id) {
  const auto answer = [this, id](bool ok, const std::string &why) {
    Json m{{"t", "papp.launched"}, {"id", id}, {"ok", ok}};
    if (!why.empty()) m.set("why", why);
    on_.send(m);
  };
  if (!on_.allowed()) return answer(false, "This Mac doesn’t let you open its apps (its Apps tab)");
  if (!offer_.has(id)) return answer(false, "No such app on this Mac");
  if (const Json *open = find(windows_, [&](const Json &w) { return w["id"].s() == id && !js::truthy(w["popup"]); })) return focus(wid(*open)), answer(true, "");
  on_.request("appLaunch", Json{{"appId", id}}, safe([this, id, answer](const std::string &why, const Json &r) {
    if (!why.empty()) return answer(false, why);
    A a = followed(id);
    if (!a) a = std::make_shared<Followed>(), a->id = id, a->since = clock_.now(), launched_.push_back(a);
    if (js::truthy(r["pid"])) a->pids.insert(n(r, "pid"));
    answer(true, "");
    poll();
  }));
}

void MacApps::poll() { if (!timer_) timer_ = clock_.after(0, [this] { tick(); }); }
void MacApps::tick() {
  timer_ = 0;
  if ((launched_.empty() && moved_.empty()) || !on_.connected()) return sync(Json::List{});
  Json pids = Json::List{};
  for (const A &a : launched_) for (const Id p : a->pids) pids.push(p);
  for (const Moved &m : moved_) pids.push(m.pid);
  on_.request("appWindows", Json{{"pids", pids}, {"popups", true}}, safe([this](const std::string &why, const Json &r) {
    if (why.empty() && r["windows"].kind() == Json::Array) match(r["windows"]);
    if ((!launched_.empty() || !moved_.empty()) && !timer_) timer_ = clock_.after(kPoll, [this] { tick(); });
  }));
}

// An entry's sizes are pixels of the display most of the window is on.
Json MacApps::entry(const Json &w, const std::string &id) {
  bounds_[wid(w)] = Json{{"x", w["x"]}, {"y", w["y"]}, {"width", w["w"]}, {"height", w["h"]}};
  const Json l = on_.displays();
  const Json *best = nullptr;
  double most = 0;
  const double x = round(n(w, "x")), y = round(n(w, "y")), ww = std::max(1.0, round(n(w, "w"))), hh = std::max(1.0, round(n(w, "h")));
  for (const Json &d : l.list()) {
    const double a = std::max(0.0, std::min(x + ww, n(d, "x") + n(d, "w")) - std::max(x, n(d, "x"))) * std::max(0.0, std::min(y + hh, n(d, "y") + n(d, "h")) - std::max(y, n(d, "y")));
    if (a > most) most = a, best = &d;
  }
  if (!best) best = find(l, [](const Json &d) { return js::truthy(d["main"]); });
  if (!best) best = &l.at(0);
  const double k = js::truthy((*best)["scale"]) ? n(*best, "scale") : 1;
  return Json{{"wid", w["wid"]}, {"id", id}, {"title", js::truthy(w["title"]) ? w["title"] : Json("")}, {"w", round(n(w, "w") * k)}, {"h", round(n(w, "h") * k)}, {"scale", k}, {"maxW", round(n(*best, "workW") * k)}, {"maxH", round(n(*best, "workH") * k)}};
}
void MacApps::match(const Json &all) {
  const int64_t now = clock_.now();
  Json out = Json::List{};
  std::vector<Json> pops;
  bounds_.clear();
  const auto pop = [&](const Json &p, const std::string &id, const Json &owner) {
    Json e = entry(p, id);
    const double k = n(e, "scale");
    e.set("popup", true), e.set("owner", owner["wid"]), e.set("x", round((n(p, "x") - n(owner, "x")) * k)), e.set("y", round((n(p, "y") - n(owner, "y")) * k));
    pops.push_back(std::move(e));
  };
  const auto cut = [](std::vector<const Json *> &l) { bySize(l); if (l.size() > kPopups) l.resize(kPopups); };
  for (size_t k = 0; k < moved_.size();) {
    const Moved m = moved_[k];
    const Json *w = find(all, [&](const Json &x) { return wid(x) == m.wid && !js::truthy(x["popup"]); });
    if (!w) { moved_.erase(moved_.begin() + ptrdiff_t(k)); continue; } // closed here
    k++;
    Json e = entry(*w, "moved");
    e.set("moved", true), out.push(std::move(e));
    std::vector<const Json *> menus;
    for (const Json &p : all.list()) if (js::truthy(p["popup"]) && n(p, "pid") == m.pid && inside(p, *w)) menus.push_back(&p);
    cut(menus);
    for (const Json *p : menus) pop(*p, "moved", *w);
  }
  for (const A &a : std::vector(launched_)) {
    std::vector<const Json *> main, menus;
    for (const Json &w : all.list()) if (a->pids.count(n(w, "pid")) && !a->skip.count(wid(w))) (js::truthy(w["popup"]) ? menus : main).push_back(&w);
    for (const Json *w : main) out.push(entry(*w, a->id));
    cut(menus);
    for (const Json *w : menus) {
      const auto over = std::find_if(main.begin(), main.end(), [&](const Json *m) { return inside(*w, *m); });
      if (!main.empty()) pop(*w, a->id, over != main.end() ? **over : *main[0]);
    }
    if (!main.empty()) a->had = true, a->lastSeen = now;
    if ((a->had && now - a->lastSeen > 3000) || (!a->had && now - a->since > 30000)) drop(a->id);
  }
  for (Json &p : pops) out.push(std::move(p));
  sync(std::move(out));
}

// The virtual display is there for the moved windows, only while there are any.
void MacApps::holdDisplay() {
  if (!on_.hold) return;
  const bool want = !moved_.empty() && on_.connected();
  if (want == holding_) return;
  holding_ = want, held_ = false;
  on_.hold(want, [this, t = ++holdTicket_, a = std::weak_ptr<char>(alive_)] {
    if (a.expired() || t != holdTicket_) return;
    held_ = true;
    for (const auto &f : std::exchange(onHeld_, {})) f();
  });
}

void MacApps::sync(Json list) {
  holdDisplay();
  const std::string key = list.text();
  const bool changed = key != sent_;
  if (changed && on_.connected()) on_.send(Json{{"t", "papp.windows"}, {"windows", list}});
  sent_ = key, windows_ = std::move(list);
  for (auto f = failed_.begin(); f != failed_.end();) f = window(*f) ? std::next(f) : failed_.erase(f);
  const bool want = accepts_ && (on_.allowed() || rezumes() || !moved_.empty());
  for (const auto &s : std::vector(streams_)) if (!want || !window(s.first)) {
    streams_.erase(std::find(streams_.begin(), streams_.end(), s));
    on_.stop(s.second);
  }
  const Json now = want ? windows_ : Json();
  for (const Json &w : now.list()) {
    if (failed_.count(wid(w)) || std::any_of(streams_.begin(), streams_.end(), [&](const auto &s) { return s.first == wid(w); })) continue;
    streams_.emplace_back(wid(w), on_.start(Json{{"sourceId", "window:" + js::str(w["wid"]) + ":0"}, {"width", 3840}, {"height", 2160}, {"follow", true}, {"mbps", on_.settings()["bitrateMbps"]}, {"fps", std::min(120.0, std::max(30.0, round(on_.fps() > 0 ? on_.fps() : 60)))}, {"offer", Json{{"kind", "window"}, {"wid", w["wid"]}}}}));
  }
  if (changed && on_.changed) on_.changed();
}

void MacApps::input(const Json &m) {
  const Id w = wid(m);
  const std::string &t = m["t"].s();
  const auto b = bounds_.find(w);
  if (!number(m["wid"]) || b == bounds_.end() || std::none_of(streams_.begin(), streams_.end(), [&](const auto &s) { return s.first == w; })) return;
  const auto num = [&](const char *k) { return number(m[k]) && std::isfinite(m[k].num()) ? m[k].num() : 0; };
  Json ev{{"t", t}};
  if (t == "in.wh") ev.set("dx", num("dx")), ev.set("dy", num("dy"));
  else if (t == "in.kd" || t == "in.ku") {
    if (m["code"].kind() != Json::String || js::length(m["code"].s()) > 32) return;
    ev.set("code", on_.swap && on_.swap() ? otherPlatformKey(m["code"].s()) : m["code"].s());
  } else {
    ev.set("x", num("x")), ev.set("y", num("y"));
    if (t != "in.mm") ev.set("b", std::max(0.0, std::min(4.0, double(int32_t(uint32_t(int64_t(std::fmod(std::trunc(num("b")), 4294967296.0))))))));
  }
  if ((t == "in.md" || t == "in.kd") && !popup(w) && front_ != w) front_ = w, focus(w);
  on_.helper("input", Json{{"ev", ev}, {"bounds", b->second}});
}

void MacApps::moveOut(Id w, Id pid, std::function<void(bool)> done) {
  if (!w || !pid || !js::truthy(setting("moveWindows")) || !accepts_ || !on_.connected() || movedOne(w) || window(w) || on_.bluetooth()) return done(false);
  on_.request("appWindows", Json{{"pids", Json::List{pid}}}, safe([this, w, pid, done](const std::string &why, const Json &r) {
    const Json *x = why.empty() ? find(r["windows"], [&](const Json &v) { return wid(v) == w && !js::truthy(v["popup"]); }) : nullptr;
    if (!x) return done(false);
    const Moved m{w, pid, n(*x, "x"), n(*x, "y"), n(*x, "w"), n(*x, "h")};
    if (Moved *had = movedOne(w)) *had = m;
    else moved_.push_back(m);
    poll();
    if (on_.changed) on_.changed();
    holdDisplay();
    // Once the grab let go: onto the virtual display, which may have to be made first, else past the right edge.
    const auto left = std::make_shared<int>(2);
    const auto once = [this, w, done, left] {
      if (--*left) return;
      if (movedOne(w)) {
        Json at = on_.virtualBounds ? on_.virtualBounds() : Json();
        if (!js::truthy(at)) {
          const Json l = on_.displays();
          double right = -INFINITY, top = 0;
          for (const Json &d : l.list()) right = std::max(right, n(d, "x") + n(d, "w")), top = js::truthy(d["main"]) ? n(d, "y") : top;
          at = Json{{"x", right - 41}, {"y", top + 80}}; // 1 pt of it stays on a screen: macOS wants some of each there
        }
        quiet("appPlace", Json{{"wid", w}, {"x", n(at, "x") + 40}, {"y", n(at, "y") + 60}});
      }
      done(true);
    };
    const auto ready = std::make_shared<bool>(false);
    const auto made = [once, ready] { if (!std::exchange(*ready, true)) once(); };
    clock_.after(60, [once, a = std::weak_ptr<char>(alive_)] { if (!a.expired()) once(); });
    if (held_) return made();
    onHeld_.push_back(made);
    clock_.after(4000, [made, a = std::weak_ptr<char>(alive_)] { if (!a.expired()) made(); });
  }));
}
void MacApps::bringBack(std::optional<Id> w, bool home) {
  bool any = false;
  for (const Moved &m : std::vector(moved_)) {
    if (w && m.wid != *w) continue;
    moved_.erase(std::find_if(moved_.begin(), moved_.end(), [&](const Moved &x) { return x.wid == m.wid; }));
    any = true;
    double x = m.x, y = m.y;
    if (home) {
      const auto p = on_.cursor();
      x = round(p.first - m.w / 2), y = std::max(0.0, round(p.second - 12));
    }
    quiet("appPlace", Json{{"wid", m.wid}, {"x", x}, {"y", y}});
  }
  if (!any) return;
  poll();
  if (on_.changed) on_.changed();
}
void MacApps::shutdown() {
  offer_.reset();
  launched_.clear();
  bringBack();
  if (holding_ && on_.hold) on_.hold(false, [] {});
  for (const auto &s : std::exchange(streams_, {})) on_.stop(s.second);
}
Json MacApps::view() const {
  return Json{{"accepts", accepts_}, {"open", std::count_if(windows_.list().begin(), windows_.list().end(), [](const Json &w) { return !js::truthy(w["popup"]); })}, {"streaming", streams_.size()}, {"moved", moved_.size()}};
}

} // namespace td::apps
