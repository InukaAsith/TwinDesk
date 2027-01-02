// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugins.h"
#include "crypto.h"
#include "places.h"
#include <chrono>
#include <filesystem>
#include <thread>

namespace td::plug {

namespace {

namespace fs = std::filesystem;
constexpr int kRunAfter = 4000, kCheckAfter = 90 * 1000, kCheckEvery = 6 * 60 * 60 * 1000, kPushMs = 60;
constexpr const char *kFile = "twindesk-plugin.json";

Json object() { return Json(std::initializer_list<std::pair<std::string, Json>>{}); }
const Json &obj(const Json &v) {
  static const Json none = object();
  return v.kind() == Json::Object ? v : none;
}
Json no(const std::string &why) { return Json{{"ok", false}, {"error", js::cut(why, 300)}}; }
Json yes() { return Json{{"ok", true}}; }
bool one(const std::vector<std::string> &l, const std::string &s) { return std::find(l.begin(), l.end(), s) != l.end(); }
bool in(const Json &list, const std::string &s) { return std::any_of(list.list().begin(), list.list().end(), [&](const Json &x) { return x.is(s); }); }
std::string text(const Json &v, const std::string &other, size_t max) { return js::cut(js::truthy(v) ? js::str(v) : other, max); }
Json json(const std::string &file) {
  Json v;
  return Json::parse(js::utf8(places::read(file)), v) ? v : Json();
}
bool isColour(const std::string &s) { return s.size() == 7 && s[0] == '#' && s.find_first_not_of("0123456789abcdefABCDEF", 1) == std::string::npos; }

fs::path os(const std::string &p) {
#ifdef _WIN32
  return fs::u8path(p);
#else
  return p;
#endif
}
// A program of the plugin, or a virus scanner, may take a moment to let go of its folder (Windows). On a disk thread.
template <class F> std::string settle(F fn) {
  for (int i = 0;; i++) {
    std::error_code e;
    fn(e);
    if (!e) return "";
    if (i >= 20 || (e != std::errc::device_or_resource_busy && e != std::errc::operation_not_permitted && e != std::errc::permission_denied && e != std::errc::directory_not_empty)) return e.message();
    std::this_thread::sleep_for(std::chrono::milliseconds(250));
  }
}
std::string gone(const std::string &p) {
  return settle([&](std::error_code &e) { fs::remove_all(os(p), e); });
}
std::string moved(const std::string &a, const std::string &b) {
  return settle([&](std::error_code &e) { fs::rename(os(a), os(b), e); });
}
std::string copied(const fs::path &from, const fs::path &to) { // a plugin's folder, as it's being written; links stay links
  std::error_code e;
  for (fs::directory_iterator x(from, e), end; !e && x != end; x.increment(e)) {
    const auto name = x->path().filename();
    if (name == ".git" || name == "node_modules") continue;
    if (x->is_symlink(e)) fs::copy_symlink(x->path(), to / name, e);
    else if (x->is_directory(e)) {
      fs::create_directory(to / name, e);
      if (const std::string why = e ? "" : copied(x->path(), to / name); !why.empty()) return why;
    } else if (!e) fs::copy_file(x->path(), to / name, e);
    if (e) break;
  }
  return e ? e.message() : "";
}

// shared/modules.js LIST: the features that come with TwinDesk.
const std::vector<std::pair<std::string, std::string>> kModules = {
    {"home", "Home"}, {"explore", "Explore"}, {"share", "Share screen"}, {"receive", "Receive screen"}, {"apps", "Apps"}, {"cursor", "Cursor"}, {"keyboard", "Keyboard"},
    {"remote", "Remote"}, {"activity", "Activity"}, {"clipboard", "Clipboard"}, {"notifications", "Notifications"}, {"files", "Files"}, {"edgeflick", "Flick (file drags)"},
    {"fileshelf", "File Shelf"}, {"mount", "Mount"}, {"audio", "Audio"}, {"camera", "Camera"}, {"controller", "Controller"}, {"rezume", "ReZume"}, {"terminal", "Terminal"},
    {"calls", "Calls"}, {"messages", "Messages"}, {"media", "Media"}, {"pfiles", "Phone files"}, {"papps", "Phone apps"}, {"mirror", "Phone screen"}, {"deck", "Deck"},
    {"drop", "Drop"}, {"debug", "Debug"}, {"web", "TwinDesk Web"}, {"airplay", "AirPlay"}, {"iossign", "TwinDesk iPhone"}, {"multi", "Multi-device"}, {"fullkvm", ""},
    {"phoneunlock", "Phone unlock"}};
const std::vector<std::string> kBasic = {"cursor", "keyboard", "multi", "home", "explore"}; // switched off at most, never uninstalled

} // namespace

Plugins::Plugins(Loop &loop, Disk &disk, Hooks h) : loop_(loop), disk_(disk), h_(std::move(h)), opened_{{"known", Json::List{}}, {"accent", ""}, {"icons", object()}}, counted_(object()) {
  load();
  const auto all = ids();
  for (const auto &id : all) readLooks(id);
  if (!themes_.empty()) h_.skins(looks());
  if (std::any_of(all.begin(), all.end(), [&](const auto &id) { return may(id); })) later(kRunAfter, [this, all] {
    for (const auto &id : all) if (installed(id)) run(id);
  });
  if (!all.empty()) arm();
}
Plugins::~Plugins() {
  for (const int t : timers_) loop_.cancel(t);
  loop_.cancel(pushTimer_), loop_.cancel(mainTimer_);
}
void Plugins::quit(std::function<void()> done) {
  quitting_ = true;
  for (const int t : std::exchange(timers_, {})) loop_.cancel(t);
  gets_.clear();
  host_ ? host_->stopAll(std::move(done)) : loop_.post(std::move(done));
}
void Plugins::later(int ms, std::function<void()> fn) {
  const auto t = std::make_shared<int>(0);
  *t = loop_.after(ms, [this, t, fn = std::move(fn)] { timers_.erase(*t), fn(); });
  timers_.insert(*t);
}

// ---- plugins.json ----

void Plugins::load() {
  const Json v = obj(json(places::join(h_.root, "plugins.json")));
  const auto whole = [](const Json &x) { return plug::whole(x) ? x : Json(0); };
  Json in = object(), access = object(), grants = object();
  for (const auto &[id, p] : obj(v["installed"]).map()) if (isId(id) && p["version"].kind() == Json::String)
    in.set(id, Json{{"version", p["version"]}, {"name", text(p["name"], id, 60)}, {"source", p["source"].is("store") ? "store" : "manual"}, {"on", p["on"].yes()}});
  // The computers a plugin's rows say something else than "Always allowed" for.
  // One that can't be read stays not allowed: a damaged file never lets anyone in.
  for (const auto &[id, devs] : obj(v["access"]).map()) {
    if (!in.has(id)) continue;
    Json o = object();
    for (const auto &[dev, a] : obj(devs).map()) if (js::length(dev) <= 100 && (a.kind() == Json::Object || a.kind() == Json::Array))
      o.set(dev, Json{{"how", a["how"].is("hour") && plug::whole(a["until"]) ? "hour" : "no"}, {"until", whole(a["until"])}, {"name", text(a["name"], "", 100)}});
    access.set(id, std::move(o));
  }
  // What the person said of the capabilities a plugin has to ask for. What can't be read asks again.
  for (const auto &[id, caps] : obj(v["grants"]).map()) {
    if (!in.has(id)) continue;
    Json o = object();
    for (const auto &[c, a] : obj(caps).map()) if (const bool hour = a["how"].is("hour") && plug::whole(a["until"]); hour || a["how"].is("always") || a["how"].is("no"))
      o.set(c, Json{{"how", a["how"]}, {"until", hour ? a["until"] : Json(0)}});
    grants.set(id, std::move(o));
  }
  cfg_ = Json{{"installed", in}, {"access", access}, {"grants", grants}, {"settings", obj(v["settings"])}, {"secrets", obj(v["secrets"])}, {"manual", v["manual"].yes()}, {"serial", whole(v["serial"])}};
}
void Plugins::save() {
  const std::string why = places::write(places::join(h_.root, "plugins.json"), cfg_.text(2) + "\n");
  if (!why.empty()) h_.host.log("[plugins] plugins.json: " + why);
}
std::vector<std::string> Plugins::ids() const {
  std::vector<std::string> o;
  for (const auto &x : cfg_["installed"].map()) o.push_back(x.first);
  return o;
}
bool Plugins::may(const std::string &id) const {
  const Json &p = installed(id);
  return p["on"].yes() && (p["source"].is("store") || cfg_["manual"].yes());
}
std::string Plugins::dir(const std::string &id) const { return places::join(places::join(h_.root, "plugins"), id); }

// ---- what the plugins that are on add to the main window (manifest contributes) ----

Json Plugins::manifestOf(const std::string &id) const {
  const Json raw = json(places::join(dir(id), kFile));
  return raw ? manifest(raw).m : Json();
}
Json Plugins::contributions() const {
  Json out = Json::List{};
  for (const auto &id : ids()) {
    if (!may(id)) continue;
    const Json m = manifestOf(id);
    const Json &c = m["contributes"];
    if (!m["id"].is(id) || !c || !fit(m, h_.host.system, h_.host.version).empty()) continue;
    if (c["pages"].list().empty() && c["cards"].list().empty() && c["general"].list().empty()) continue;
    Json x{{"id", id}, {"name", m["name"]}, {"v", m["version"]}};
    for (const auto &[k, v] : c.map()) if (k != "themes") x.set(k, v); // themes need no restart: setLooks()
    out.push(std::move(x));
  }
  return out;
}
// The themes of the plugins that are on (General › Appearance › Style): colours only, and no code. The window changes at once.
void Plugins::readLooks(const std::string &id) {
  themes_.erase(id), codeless_.erase(id);
  themed_.erase(std::remove(themed_.begin(), themed_.end(), id), themed_.end());
  if (!may(id)) return;
  const Json m = manifestOf(id);
  if (!m["id"].is(id) || !m["contributes"]["themes"] || !fit(m, h_.host.system, h_.host.version).empty()) return;
  Json l = Json::List{};
  for (Json x : m["contributes"]["themes"].list()) x.set("id", id + "/" + x["id"].s()), l.push(std::move(x));
  themes_[id] = std::move(l), themed_.push_back(id);
  if (!m["main"]) codeless_.insert(id);
}
Json Plugins::looks() const {
  Json o = Json::List{};
  for (const auto &id : themed_) for (const Json &x : themes_.at(id).list()) o.push(x);
  return o;
}
void Plugins::setLooks(const std::string &id) {
  const std::string was = looks().text();
  readLooks(id);
  if (looks().text() == was) return;
  h_.skins(looks()), h_.look(object());
}
Json Plugins::query() {
  const Json l = contributions();
  loaded_ = l.text(), isLoaded_ = true;
  Json o = object();
  if (!l.list().empty()) o.set("plug", loaded_);
  if (themes_.empty()) return o;
  o.set("skins", looks().text());
  const std::string a = h_.settings()["ui"]["themeAccent"].s();
  const bool ok = !a.empty() && a.size() <= 20 && a[0] != '-' && a.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789-") == std::string::npos;
  o.set("themeAccent", ok ? a : "");
  return o;
}
bool Plugins::restart() const { return isLoaded_ && contributions().text() != loaded_; }
bool Plugins::stale(const std::string &id) const {
  if (!isLoaded_) return false;
  Json was;
  Json::parse(loaded_, was);
  const auto mine = [&](const Json &l) {
    for (const Json &x : l.list()) if (x["id"].is(id)) return x.text();
    return std::string("null");
  };
  return mine(contributions()) != mine(was);
}

// ---- running ----

PluginHost &Plugins::theHost() {
  if (host_) return *host_;
  PluginHost::Hooks h = h_.host;
  h.dir = places::join(h_.root, "plugins"), h.data = places::join(h_.root, "plugin-data");
  h.push = [this](const std::string &id) { push(id); };
  const auto keep = [this](const char *what) {
    return [this, what](const std::string &id, const Json &v) {
      v.map().empty() ? cfg_.ref(what).erase(id) : cfg_.ref(what).set(id, v);
      save();
    };
  };
  h.settings = [this](const std::string &id) { return cfg_["settings"][id]; };
  h.saveSettings = [this](const std::string &id, const Json &v) { cfg_.ref("settings").set(id, v), save(); };
  h.access = [this](const std::string &id) { return cfg_["access"][id]; }, h.saveAccess = keep("access");
  h.grants = [this](const std::string &id) { return cfg_["grants"][id]; }, h.saveGrants = keep("grants");
  h.secrets = [this](const std::string &id) {
    Json o = object();
    for (const auto &[k, v] : obj(cfg_["secrets"][id]).map()) o.set(k, h_.unseal(v.s()));
    return o;
  };
  h.saveSecret = [this](const std::string &id, const std::string &key, const std::string &t) {
    Json mine = obj(cfg_["secrets"][id]);
    t.empty() ? mine.erase(key) : mine.set(key, h_.seal(t));
    cfg_.ref("secrets").set(id, std::move(mine)), save();
  };
  h.act = [this](const std::string &id, const Json &m, const Reply &r) {
    if (m["do"].is("openPage")) return void(openPage(id));
    h_.host.act(id, m, r);
  };
  return *(host_ = std::make_unique<PluginHost>(loop_, std::move(h)));
}
void Plugins::run(const std::string &id) {
  setLooks(id);
  if (may(id) && !quitting_ && !codeless_.count(id)) theHost().run(id);
  arm(), push(id);
}
void Plugins::stop(const std::string &id, std::function<void()> done) {
  if (!quitting_) setLooks(id);
  if (host_) host_->stop(id, std::move(done));
  else if (done) loop_.post(std::move(done));
  push(id);
}
Json Plugins::switches() {
  Json o = Json::List{};
  for (const auto &[id, p] : cfg_["installed"].map()) o.push(Json{{"id", id}, {"name", p["name"]}, {"version", p["version"]}, {"source", p["source"]}, {"on", p["on"]}, {"running", host_ && host_->running(id)}});
  return o;
}
Json Plugins::setOn(const std::string &id, bool on) {
  const Json p = installed(id);
  if (!p) return Json{{"ok", false}, {"why", "No such plugin"}};
  if (on && !p["source"].is("store") && !cfg_["manual"].yes()) return Json{{"ok", false}, {"why", "Developer mode is off"}};
  if (p["on"].yes() != on) {
    cfg_.ref("installed").ref(id).set("on", on), save();
    loop_.post([this, id, on, there = std::weak_ptr<bool>(alive_)] { // it may be the one that asked
      if (!there.expired()) on ? run(id) : stop(id);
    });
  }
  return Json{{"ok", true}, {"restart", restart()}};
}

void Plugins::push(const std::string &id) {
  if (isLoaded_ && (loaded_ != "[]" || restart() != told_)) { // the main window shows something of a plugin, or waits for a restart
    if (!id.empty()) changed_.insert(id);
    if (!mainTimer_) mainTimer_ = loop_.after(kPushMs, [this] {
      mainTimer_ = 0, told_ = restart();
      Json l = Json::List{};
      for (const auto &x : std::exchange(changed_, {})) l.push(x);
      if (h_.main()) h_.toMain(Json{{"restart", told_}, {"changed", std::move(l)}});
    });
  }
  if (!window_ || pushTimer_) return;
  pushTimer_ = loop_.after(kPushMs, [this] {
    pushTimer_ = 0;
    view([this](Json v) { if (window_) h_.toWindow(v); });
  });
}

// Updates of store plugins, with the app's own checks: only when there is one, and not when those are off.
void Plugins::arm() { // no plugin: no timer
  if (!std::exchange(armed_, true)) later(kCheckAfter, [this] { check(); });
}
void Plugins::check() {
  later(kCheckEvery, [this] { check(); });
  const auto all = ids();
  if (std::none_of(all.begin(), all.end(), [&](const auto &id) { return installed(id)["source"].is("store"); }) || !h_.updates()) return;
  std::set<std::string> had;
  for (const auto &id : all) if (updateOf(id)) had.insert(id);
  refresh([this, had] {
    std::string now;
    for (const auto &id : ids()) if (updateOf(id) && !had.count(id)) now += (now.empty() ? "" : ", ") + id;
    if (!now.empty()) h_.host.log("[plugins] updates: " + now);
  });
}

// ---- the store ----

void Plugins::get(const std::string &url, size_t most, int ms, Got done) {
  if (quitting_) return;
  const int n = ++getSeq_;
  gets_[n] = h_.get(url, most, ms, [this, n, done, there = std::weak_ptr<bool>(alive_)](bool ok, std::string b) {
    if (there.expired() || quitting_) return;
    const auto x = gets_.find(n);
    if (x != gets_.end()) loop_.post([old = x->second] {}), gets_.erase(x); // not in its own call
    done(ok, std::move(b));
  });
}
void Plugins::refresh(std::function<void()> done) {
  if (done) asked_.push_back(std::move(done));
  if (std::exchange(asking_, true)) return;
  struct Two {
    std::string text, sig, why;
    int left = 2;
  };
  const auto two = std::make_shared<Two>();
  const auto end = [this](const std::string &why) {
    asking_ = false, listError_ = js::cut(why, 300);
    if (!why.empty()) h_.host.log("[plugins] store: " + listError_);
    for (const auto &fn : std::exchange(asked_, {})) fn();
    push();
  };
  const auto got = [this, two, end](bool ok, std::string b, std::string Two::*to) {
    if (ok) (*two).*to = std::move(b);
    else if (two->why.empty()) two->why = b;
    if (--two->left) return;
    if (!two->why.empty()) return end(two->why);
    const double serial = h_.dev ? 0 : cfg_["serial"].num();
    disk_.run([this, two, end, serial, key = h_.key, at = h_.host, there = std::weak_ptr<bool>(alive_)]() -> std::function<void()> {
      const Index x = parseIndex(two->text, two->sig, key, serial);
      const Json l = x.list ? pick(x.list, at.system, at.arch, at.version) : Json();
      return [=] {
        if (there.expired()) return;
        if (!x.list) return end(x.why);
        if (!h_.dev && x.list["serial"].num() != cfg_["serial"].num()) cfg_.set("serial", x.list["serial"]), save();
        list_ = l;
        putCounts(), keepIcons(), end("");
      };
    });
  };
  get(h_.store + "index.json", kMaxIndex, 20000, [got](bool ok, std::string b) { got(ok, std::move(b), &Two::text); });
  get(h_.store + "index.json.sig", 1024, 20000, [got](bool ok, std::string b) { got(ok, std::move(b), &Two::sig); });
}
// The downloads as they are now: only for someone looking (the window opens, or Refresh), at most once a minute.
void Plugins::count(std::function<void()> done) {
  if (!done) done = [] {};
  if (loop_.now() - countedAt_ < 60 * 1000) return done();
  countedAt_ = loop_.now();
  countPage(1, std::make_shared<Json>(object()), std::move(done));
}
void Plugins::countPage(int page, std::shared_ptr<Json> counts, std::function<void()> done) {
  get(h_.releases + "?per_page=100&page=" + std::to_string(page), kMaxIndex, 15000, [=](bool ok, std::string b) {
    Json v;
    if (!ok || !Json::parse(b, v)) return h_.host.log("[plugins] downloads: " + (ok ? "not JSON" : b)), done(); // the store's own numbers stay
    if (plug::count(v, *counts) && page < 5) return countPage(page + 1, counts, done);
    counted_ = *counts;
    putCounts(), push(), done();
  });
}
void Plugins::putCounts() {
  for (Json &e : list_.items()) if (const double n = counted_[e["id"].s()].num(); n > e["downloads"].num()) e.set("downloads", n);
}
const Json *Plugins::entry(const std::string &id, bool fits) const {
  for (const Json &e : list_.list()) if (e["id"].is(id) && (!fits || e["version"])) return &e;
  return nullptr;
}
const Json *Plugins::updateOf(const std::string &id) const {
  const Json &p = installed(id);
  const Json *e = p["source"].is("store") ? entry(id, true) : nullptr;
  return e && compare((*e)["version"].s(), p["version"].s()) > 0 ? e : nullptr;
}
// The installed plugins' icons, for when the store can't be reached. Only the Plugins window reads them.
void Plugins::keepIcons() {
  const std::string file = places::join(h_.root, "plugin-icons.json");
  if (!kept_) kept_ = obj(json(file));
  Json now = object();
  for (const Json &e : list_.list()) if (installed(e["id"].s()) && e["icon"]) now.set(e["id"].s(), e["icon"]);
  if (now.text() == kept_.text()) return;
  kept_ = now;
  disk_.run([file, t = now.text()]() -> std::function<void()> { return places::write(file, t), [] {}; });
}
Json Plugins::icons() {
  if (!kept_) kept_ = obj(json(places::join(h_.root, "plugin-icons.json")));
  Json o = object();
  for (const Json &e : list_.list()) if (e["icon"]) o.set(e["id"].s(), e["icon"]);
  for (const auto &id : ids()) {
    Json x = installed(id)["source"].is("store") ? (o[id] ? o[id] : kept_[id]) : Json();
    // An icon.svg or icon.png in a plugin's folder: one loaded in developer mode.
    for (const auto &[f, type] : {std::pair("icon.svg", "svg+xml"), std::pair("icon.png", "png")}) {
      if (x) break;
      const std::string p = places::join(dir(id), f);
      const auto s = places::look(p);
      if (s.file && s.size <= 64 * 1024) x = std::string("data:image/") + type + ";base64," + js::base64(places::read(p));
    }
    o.set(id, x ? x : Json(""));
  }
  return o;
}
// What a plugin's page shows besides the lists: its README and which pictures it has.
Json Plugins::about(const std::string &id) const {
  Json pictures = Json::List{};
  const Json *e = entry(id), &p = installed(id);
  if (e && !p["source"].is("manual")) {
    for (const Json &x : (*e)["pictures"].list()) pictures.push(x["text"]);
    return Json{{"ok", true}, {"text", (*e)["about"]}, {"pictures", pictures}};
  }
  return Json{{"ok", true}, {"text", p ? plug::about(js::utf8(places::read(places::join(dir(id), "README.md")))) : ""}, {"pictures", pictures}};
}

// ---- installing ----

// Puts a plugin in place: made beside it first, so a failure leaves the one that was there, still running.
void Plugins::place(const std::string &source, std::function<std::string(const std::string &)> fill, const Json &want, Answer r) {
  struct Job {
    std::string root, tmp, old, id, why;
    Json m;
  };
  const auto j = std::make_shared<Job>();
  j->root = places::join(h_.root, "plugins"), j->tmp = places::join(j->root, ".new-" + randomHex(6));
  const std::weak_ptr<bool> there = alive_;
  const auto end = [this, there, j, r] {
    if (!j->id.empty()) run(j->id); // the new one, or the one that was there
    disk_.run([there, j, r]() -> std::function<void()> {
      for (const auto &d : {j->tmp, j->old}) if (!d.empty()) gone(d);
      return [=] {
        if (!there.expired()) r(j->why.empty() ? yes() : no(j->why));
      };
    });
  };
  disk_.run([this, there, j, fill, want, source, end, system = h_.host.system, version = h_.host.version]() -> std::function<void()> {
    j->why = places::folder(j->root);
    // One left by a TwinDesk that closed meanwhile (one install at a time: act).
    for (const auto &n : places::names(j->root)) if (!n.compare(0, 5, ".new-")) gone(places::join(j->root, n));
    if (j->why.empty()) j->why = places::folder(j->tmp);
    if (j->why.empty()) j->why = fill(j->tmp);
    if (j->why.empty()) {
      const Json raw = json(places::join(j->tmp, kFile));
      const Checked c = raw ? manifest(raw) : Checked{Json(), "its twindesk-plugin.json can’t be read"};
      if (!c) j->why = c.why;
      else if (want && (c.m["id"].text() != want["id"].text() || c.m["version"].text() != want["version"].text())) j->why = "The download isn’t the plugin the store lists";
      else j->why = fit(c.m, system, version);
      j->m = c.m;
    }
    return [=] {
      if (there.expired()) return;
      if (quitting_) j->why = "TwinDesk is closing";
      if (!j->why.empty()) return end();
      j->id = j->m["id"].s();
      stop(j->id, [=] { // its program has let go of the folder
        if (there.expired()) return;
        disk_.run([=]() -> std::function<void()> {
          const std::string to = places::join(j->root, j->id);
          if (places::taken(to)) {
            const std::string old = places::join(j->root, ".old-" + j->id + "-" + randomHex(6));
            if ((j->why = moved(to, old)).empty()) j->old = old;
          }
          if (j->why.empty() && !(j->why = moved(j->tmp, to)).empty() && !j->old.empty() && moved(j->old, to).empty()) j->old.clear();
          return [=] {
            if (there.expired()) return;
            if (!j->why.empty()) return end();
            const Json had = installed(j->id);
            cfg_.ref("installed").set(j->id, Json{{"version", j->m["version"]}, {"name", j->m["name"]}, {"source", source}, {"on", had ? had["on"] : Json(true)}});
            save();
            h_.host.log("[plugins] " + j->id + " " + j->m["version"].s() + " installed (" + source + ")");
            end();
          };
        });
      });
    };
  });
}
void Plugins::install(const std::string &id, Answer r) {
  const auto go = [this, id, r] {
    const Json *x = entry(id, true);
    if (!x) return r(no(listError_.empty() ? "It isn’t in the plugin store" : listError_));
    const Json e = *x;
    get(e["url"].s(), kMaxPackage, 10 * 60 * 1000, [this, e, r](bool ok, std::string b) {
      if (!ok) return r(no(b));
      const auto zip = std::make_shared<std::string>(std::move(b));
      const std::weak_ptr<bool> there = alive_;
      disk_.run([this, there, zip, e, r]() -> std::function<void()> {
        const bool good = isDownload(*zip, e); // before there's a folder for it
        return [=] {
          if (there.expired()) return;
          good ? place("store", [zip](const std::string &tmp) { return unzip(*zip, tmp); }, e, r) : r(no("The download doesn’t match the plugin store"));
        };
      });
    });
  };
  list_.kind() == Json::Null ? refresh(go) : go();
}
void Plugins::manual(Answer r) {
  if (!cfg_["manual"].yes()) return r(no("off"));
  h_.pick([this, r, there = std::weak_ptr<bool>(alive_)](const std::string &f) {
    if (there.expired()) return;
    if (f.empty()) return r(yes());
    if (places::lower(places::ext(f)) == ".tdplugin") {
      return place("manual", [f](const std::string &tmp) {
        const auto s = places::look(f);
        return !s.file || uint64_t(s.size) > kMaxPackage ? "The plugin’s file is damaged" : unzip(places::read(f), tmp);
      }, Json(), r);
    }
    if (places::base(f) != kFile) return r(no("Pick a .tdplugin file, or the twindesk-plugin.json of a plugin’s folder"));
    place("manual", [f](const std::string &tmp) { return copied(os(places::dir(f)), os(tmp)); }, Json(), r);
  });
}
void Plugins::uninstall(const std::string &id, Answer r) {
  if (!installed(id)) return r(Json{{"ok", false}});
  const std::weak_ptr<bool> there = alive_;
  stop(id, [=] {
    if (there.expired()) return;
    disk_.run([=, a = dir(id), b = places::join(places::join(h_.root, "plugin-data"), id)]() -> std::function<void()> {
      std::string why = gone(a);
      if (why.empty()) why = gone(b);
      return [=] {
        if (there.expired()) return;
        if (!why.empty()) return r(no(why));
        for (const char *k : {"installed", "settings", "access", "grants", "secrets"}) cfg_.ref(k).erase(id);
        setLooks(id), save();
        h_.host.log("[plugins] " + id + " uninstalled");
        push(id), r(yes());
      };
    });
  });
}

// ---- the features that come with TwinDesk ----

Json Plugins::features() const {
  const Json v = obj(h_.modules());
  Json o = Json::List{};
  for (const auto &[id, label] : kModules) {
    if (!in(opened_["known"], id)) continue;
    const bool pros = id == "fullkvm" || id == "phoneunlock", off = in(v["off"], id);
    o.push(Json{{"id", id}, {"label", label.empty() ? (h_.host.system == "win" ? "Login & UAC" : "Login & admin") : label}, {"fixed", one(kBasic, id) || (h_.pro && pros)}, {"pro", !h_.pro && pros}, {"on", !off},
        {"gone", in(v["gone"], id)}, {"restart", off != in(v["atStart"], id)}});
  }
  return o;
}
void Plugins::feature(const std::string &id, bool on, bool gone, Answer r) {
  const auto now = [this, id] {
    const Json l = features();
    for (const Json &x : l.list()) if (x["id"].is(id)) return x;
    return Json();
  };
  const Json f = now();
  if (!f || (gone && (on || f["fixed"].yes()))) return r(Json{{"ok", false}});
  if (!h_.main()) return r(no("Open TwinDesk’s window first"));
  h_.feature(Json{{"id", id}, {"on", on}, {"gone", gone}});
  const auto look = std::make_shared<std::function<void(int)>>();
  *look = [this, look, now, on, gone, r](int left) { // the main window switches it, then saves
    const Json x = now();
    const bool done = x["on"].yes() == on && x["gone"].yes() == gone;
    if (!done && left) return later(50, [look, left] { (*look)(left - 1); });
    r(done ? yes() : no("Open TwinDesk’s window first"));
    loop_.post([look] { *look = nullptr; });
  };
  (*look)(40);
}

// ---- the windows ----

// A plugin's page: its place in TwinDesk's sidebar (there after a restart). A window of its own only for one without.
bool Plugins::openPage(const std::string &id) {
  const Json m = manifestOf(id);
  const Json p = m["contributes"]["pages"].at(0);
  if (!p || !h_.goTab) return h_.page(id);
  if (stale(id)) return false;
  return h_.goTab("p-" + id + "-" + p["id"].s()), true;
}
void Plugins::view(Answer r) {
  // What the running ones draw is asked of their scripts, together.
  const auto drawn = std::make_shared<std::map<std::string, Json>>();
  const auto left = std::make_shared<size_t>(1);
  const auto one = [=, there = std::weak_ptr<bool>(alive_)] {
    if (--*left || there.expired()) return;
    Json l = Json::List{};
    const Json style = h_.settings()["ui"]["style"];
    const bool changed = restart();
    for (const auto &[id, p] : cfg_["installed"].map()) {
      const Json m = manifestOf(id); // null: gone from the disk
      const Json &c = m["contributes"];
      Json x = p, themes = Json::List{}, needs = Json::List{}, update;
      x.set("id", id);
      const auto d = drawn->find(id);
      const Json v = d != drawn->end() ? d->second : Json{{"running", false}, {"error", ""}, {"cards", Json::List{}}, {"settings", Json::List{}}, {"values", object()}, {"devices", Json()}, {"grants", Json::List{}}};
      for (const auto &[k, y] : v.map()) x.set(k, y);
      if (const auto t = themes_.find(id); t != themes_.end()) for (const Json &y : t->second.list()) themes.push(Json{{"id", y["id"]}, {"name", y["name"]}, {"using", style.is(y["id"].s())}});
      for (const char *k : {"needs", "wants"}) for (const Json &y : m[k].list()) needs.push(y);
      if (const Json *u = updateOf(id)) {
        Json more = Json::List{};
        for (const Json &y : (*u)["needs"].list()) if (!in(needs, y.s())) more.push(y);
        update = Json{{"version", (*u)["version"]}, {"notes", (*u)["notes"]}, {"needs", more}};
      }
      x.set("themes", themes), x.set("theme", bool(m) && onlyThemes(m)), x.set("blocked", p["source"].is("manual") && !cfg_["manual"].yes()), x.set("missing", !m);
      x.set("unfit", m ? fit(m, h_.host.system, h_.host.version) : "");
      for (const char *k : {"description", "author", "license", "homepage"}) x.set(k, m ? m[k] : Json(""));
      x.set("systems", m ? m["platforms"] : Json(Json::List{})), x.set("html", bool(m["page"]["html"])), x.set("tab", !c["pages"].list().empty()), x.set("adds", bool(c));
      x.set("restart", bool(c) && stale(id)), x.set("needs", needs), x.set("update", update);
      l.push(std::move(x));
    }
    std::stable_sort(l.items().begin(), l.items().end(), [](const Json &a, const Json &b) { return js::compare(a["name"].s(), b["name"].s()) < 0; });
    Json labels = object(), store;
    for (const Cap &c : caps()) labels.set(c.id, c.label);
    if (list_.kind() == Json::Array) {
      store = Json::List{};
      for (Json e : list_.list()) {
        for (const char *k : {"url", "sha256", "icon", "about", "pictures"}) e.erase(k);
        e.set("installed", bool(installed(e["id"].s()))), store.push(std::move(e));
      }
    }
    r(Json{{"features", features()}, {"plugins", l}, {"store", store}, {"storeError", listError_}, {"manual", cfg_["manual"]}, {"working", working_}, {"caps", labels}, {"system", h_.host.system}, {"restart", changed}});
  };
  if (host_) for (const auto &id : ids()) {
    if (codeless_.count(id)) continue;
    ++*left;
    host_->view(id, [=](Json v) { (*drawn)[id] = std::move(v), one(); });
  }
  one();
}
void Plugins::windowClosed() {
  window_ = false;
  loop_.cancel(std::exchange(pushTimer_, 0));
}
void Plugins::open(const Json &a) {
  if (a["known"].kind() == Json::Array) {
    Json known = Json::List{}, icons = object();
    for (const Json &x : a["known"].list()) if (x.kind() == Json::String) known.push(x);
    // The main window's own icons for the features: {id: [an SVG path, the tile's colour, the icon's name in shared/ui/ui-icons.js]}.
    const auto only = [](const std::string &s, const char *of, size_t most) { return !s.empty() && s.size() <= most && s.find_first_not_of(of) == std::string::npos; };
    static const std::string low = "abcdefghijklmnopqrstuvwxyz", word = low + "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_";
    for (const auto &[k, x] : obj(a["icons"]).map()) {
      const std::string &path = x.at(0).s(), &tile = x.at(1).s();
      if (!only(k, low.c_str(), 30) || !only(path, "MmLlHhVvCcSsQqTtAaZz0123456789 \t\r\n.,-", 2000) || tile.size() < 18 || tile.compare(0, 16, "linear-gradient(") || tile.back() != ')') continue;
      if (!only(tile.substr(16, tile.size() - 17), (word + "# \t\r\n.,%-").c_str(), 100)) continue;
      if (x.list().size() > 2 && !only(x.at(2).s(), (word + "-").c_str(), 30)) continue;
      icons.set(k, x);
    }
    opened_ = Json{{"known", known}, {"accent", isColour(a["accent"].s()) ? a["accent"].s() : ""}, {"icons", icons}};
  }
  const std::string show = isId(a["show"].s()) ? a["show"].s() : ""; // one plugin's page
  if (window_) return h_.show(show);
  window_ = true;
  h_.window(Json{{"accent", opened_["accent"]}, {"show", show}});
  refresh(), count();
}

void Plugins::act(const Json &a, Answer r) {
  const std::string id = js::truthy(a["id"]) ? js::str(a["id"]) : "", &what = a["do"].s();
  const auto ok = [&](bool good) { r(Json{{"ok", good}}); };
  if (what == "get") return ok(true);
  if (what == "icons") return r(Json{{"ok", true}, {"plugins", icons()}, {"features", opened_["icons"]}});
  if (what == "about") return r(about(id));
  if (what == "picture") {
    const Json *e = entry(id);
    const double n = number(a["n"]);
    const Json p = e && n >= 0 && n < 100 && n == int(n) ? (*e)["pictures"].at(size_t(n)) : Json();
    if (!p) return r(Json{{"ok", true}, {"src", ""}});
    return get(h_.store + p["file"].s(), kMaxPicture, 30000, [p, r](bool good, std::string b) {
      const std::string src = good ? picture(b, p) : "";
      r(!good ? no(b) : src.empty() ? no("The picture doesn’t match the plugin store") : Json{{"ok", true}, {"src", src}});
    });
  }
  if (what == "refresh") return refresh([this, r] { count([r] { r(yes()); }); });
  if (what == "install" || what == "update" || what == "manual") {
    if (!working_.empty()) return r(Json{{"ok", false}, {"error", ""}});
    working_ = what == "manual" ? "*" : id;
    push();
    const auto done = [this, r](Json x) { working_.clear(), r(std::move(x)); };
    return what == "manual" ? manual(done) : install(id, done);
  }
  if (what == "uninstall") return uninstall(id, r);
  if (what == "theme") { // Use, on a theme
    const Json l = looks();
    for (const Json &x : l.list()) if (x["id"].text() == a["theme"].text()) return h_.look(Json{{"style", a["theme"]}}), ok(true);
    return ok(false);
  }
  if (what == "set") {
    if (!installed(id)) return ok(false);
    cfg_.ref("installed").ref(id).set("on", a["on"].yes()), save();
    a["on"].yes() ? run(id) : stop(id);
    return ok(true);
  }
  if (what == "allowManual") {
    cfg_.set("manual", a["on"].yes()), save();
    for (const auto &k : ids()) if (installed(k)["source"].is("manual")) may(k) ? run(k) : stop(k);
    return ok(true);
  }
  if (what == "setting") return ok(host_ && host_->setSettings(id, Json{{js::str(a["key"]), a["value"]}}));
  if (what == "allow") return ok(host_ && host_->allow(id, js::str(a["device"]), js::str(a["how"])));
  if (what == "grant") return ok(host_ && host_->grant(id, js::str(a["cap"]), js::str(a["how"])));
  if (what == "page") return ok(host_ && openPage(id));
  if (what == "feature") return feature(id, a["on"].yes(), a["gone"].yes(), r);
  if (what == "relaunch") return ok(true), h_.relaunch();
  if (what == "call") {
    if (!host_) return r(no("off"));
    return host_->call(id, js::str(a["op"]), a["args"], [r](bool good, const Json &v) { r(good ? Json{{"ok", true}, {"value", v}} : no(v.s())); });
  }
  ok(false);
}
void Plugins::fromWindow(const Json &a, Answer r) {
  if (!window_ || a.kind() != Json::Object) return r(Json());
  const std::string &what = a["do"].s();
  if (what == "icons" || what == "about" || what == "picture") return act(a, r);
  act(a, [this, r, there = std::weak_ptr<bool>(alive_)](Json x) {
    if (!there.expired()) view([r, x](Json v) {
      Json o = x;
      o.set("view", std::move(v)), r(std::move(o));
    });
  });
}
// The main window: opening the Plugins window, and what plugins draw there (shared/ui/ui-plugins.js).
void Plugins::fromMain(const Json &a, Answer r) {
  const std::string &what = a["do"].s(), id = js::truthy(a["id"]) ? js::str(a["id"]) : "";
  if (what == "open") return open(a), r(Json());
  if (what == "restart") return r(Json{{"restart", restart()}});
  if (!isLoaded_ || loaded_ == "[]" || !installed(id)) return r(Json());
  if (isColour(a["accent"].s())) opened_.set("accent", a["accent"]);
  if (what == "state") return r(Json{{"on", may(id)}});
  if (what == "set") return r(setOn(id, a["on"].yes())); // the switch on its page
  if (what == "call") return act(a, r);
  if (what == "view") return r(Json{{"ok", host_ && h_.surface(id, js::str(a["what"]), a["rect"].kind() == Json::Object ? a["rect"] : Json())}});
  if (what != "surface") return r(Json());
  const bool on = may(id);
  if (!host_) return r(Json{{"on", on}, {"running", false}, {"error", ""}, {"cards", Json::List{}}});
  host_->surface(id, js::str(a["kind"]), js::str(a["what"]), [r, on](Json v) { v.set("on", on), r(std::move(v)); });
}

} // namespace td::plug
