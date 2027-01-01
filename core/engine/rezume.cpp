// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "rezume.h"
#include "../ada/ada.h"
#include "crypto.h"
#include "jstext.h"
#include "mediapos.h"
#include "places.h"

namespace td {
namespace {

using S = std::string;
constexpr int kPoll = 1500, kSafety = 15000, kStable = 2500, kTtl = 10 * 60 * 1000, kAdb = 3000, kDocWait = 2 * 60 * 1000;
constexpr double kDocMost = 2. * 1024 * 1024 * 1024;
constexpr size_t kRecords = 100, kIcon = 120000;

S str(const Json &v, size_t n) {
  S o = v.kind() == Json::String ? v.s() : "";
  for (char &c : o) if (uint8_t(c) < 32 || c == 127) c = ' ';
  return js::cut(o, n);
}
S httpUrl(const Json &u) {
  if (u.kind() != Json::String || js::length(u.s()) > 8192) return "";
  const auto x = ada::parse<ada::url_aggregator>(u.s());
  return x && (x->get_protocol() == "http:" || x->get_protocol() == "https:") ? S(x->get_href()) : "";
}
S imgUrl(const Json &v) {
  const S &s = v.s();
  if (v.kind() != Json::String || s.size() >= kIcon) return "";
  const S l = js::lower(s.substr(0, 32));
  for (const S type : {"png", "jpeg", "webp"}) {
    const S head = "data:image/" + type + ";base64,";
    if (l.rfind(head, 0) || s.size() == head.size()) continue;
    const bool ok = std::all_of(s.begin() + ptrdiff_t(head.size()), s.end(), [](char c) { return isalnum(uint8_t(c)) || c == '+' || c == '/' || c == '='; });
    return ok ? s : "";
  }
  return "";
}
bool package(const S &s) { // /^[\w.]{1,200}$/
  return !s.empty() && s.size() <= 200 && std::all_of(s.begin(), s.end(), [](char c) { return isalnum(uint8_t(c)) || c == '_' || c == '.'; });
}
bool notAnApp(const S &app) { // home screens, the system bar, TwinDesk itself, keyboards
  const S l = js::lower(app);
  if (l.size() >= 5 && l.compare(l.size() - 5, 5, ".home") == 0) return true;
  for (const char *k : {"launcher", "miui.home", "systemui", "com.twindesk", "inputmethod", ".keyboard", "permissioncontroller", "com.android.settings.intelligence"}) if (l.find(k) != l.npos) return true;
  return false;
}
const char *section(const S &list) { return list == "windows" ? "windowApps" : list == "files" ? "fileApps" : ""; }
double at(const Json &r) { return r["last"] ? r["last"].num() : r["found"].num(); }
Json latest(const Json &v) { // records(): the newest hundred
  Json::Map l = v.map();
  std::stable_sort(l.begin(), l.end(), [](const auto &a, const auto &b) { return at(a.second) > at(b.second); });
  if (l.size() > kRecords) l.resize(kRecords);
  Json o = Json(std::initializer_list<std::pair<S, Json>>{});
  for (auto &[k, r] : l) o.set(k, r);
  return o;
}
const Json &either(const Json &a, const Json &b) { return js::truthy(a) ? a : b; }

} // namespace

ReZume::ReZume(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
ReZume::~ReZume() {
  alive_.reset();
  if (watching_) h_.watch->stop();
  for (const int t : {timer_, pokeTimer_, adbTimer_, saveTimer_, ttl_}) clock_.cancel(t);
}

void ReZume::welcome() { reset(false), apply(); }
void ReZume::closed() { reset(true), timers(), h_.change(); }

bool ReZume::message(const Json &m) {
  const Json &t = m["t"];
  if (t.is("rz.policy")) policyOf(m);
  else if (t.is("rz.offer")) offered(m);
  else if (t.is("rz.clear")) { if (incoming_ && m["id"].text() == incoming_["id"].text()) drop(); }
  else if (t.is("rz.take")) taken(js::truthy(m["id"]) ? js::str(m["id"]) : "", m["how"].is("live") || m["how"].is("window") ? m["how"].s() : "copy");
  else if (t.is("rz.done")) {
    const bool ok = js::truthy(m["ok"]), ours = waiting_ && m["id"].text() == waiting_["id"].text();
    if (ok && js::truthy(m["live"]) && ours) return mountLive(m["live"]), true;
    if (ok) return true;
    const S why = str(m["why"], 200).empty() ? "It couldn’t be sent" : str(m["why"], 200);
    if (ours) failed(why);
    else if (wantWin_ && m["id"].text() == wantWin_["id"].text()) wantWin_ = {}, say(why);
  } else return false;
  return true;
}

void ReZume::say(const S &message) {
  message_ = message;
  h_.change();
}

void ReZume::reset(bool ended) {
  if (ended) {
    theirs_ = {};
    if (h_.live) h_.live->stop(); // what we shared, and what of theirs is mounted here
  }
  out_ = {}, seen_ = {}, winOut_.clear(), waiting_ = {}, wantWin_ = {}, message_.clear();
  if (incoming_) drop(true);
  if (h_.window) h_.window->accept(false, [] {});
}

// Windows go between two computers, only while the switch is on and this side can stream them.
bool ReZume::windowsOn() const {
  const Json peer = h_.peer();
  return h_.window && js::truthy(cfg()["windows"]) && peer && !peer["os"].is("android");
}
bool ReZume::canSendWindows() const { return windowsOn() && h_.window->canSend(); }
bool ReZume::canMirror() const {
  const Json peer = h_.peer();
  return peer && peer["os"].is("android") && h_.adb();
}

// ---- the allowlists ----

// The record of an app on a list, made the first time (switched on as newWindows / newFiles say).
bool ReZume::allowed(const char *list, const Json &a) {
  const S app = a["app"].s();
  const char *key = section(list);
  if (app.empty()) return false;
  const Json c = cfg();
  Json all = c[key].kind() == Json::Object ? c[key] : Json(std::initializer_list<std::pair<S, Json>>{});
  const S name = str(a["appName"], 100);
  if (!all.has(app)) {
    const bool on = !c[S(list) == "windows" ? "newWindows" : "newFiles"].is(false);
    all.set(app, Json{{"name", name.empty() ? app : name}, {"on", on}, {"found", clock_.now()}, {"sent", 0}, {"last", 0}});
    if (all.map().size() > kRecords) all = latest(all);
    h_.log(S("[rezume] ") + list + ": found " + places::base(app) + (on ? " (allowed)" : " (not allowed yet)"));
    h_.put(key, all);
    saveSoon();
    return on;
  }
  if (!name.empty() && !all[app]["name"].is(a["appName"].s()) && all[app]["name"].is(app)) {
    all.ref(app).set("name", name);
    h_.put(key, all);
    saveSoon();
  }
  return js::truthy(all[app]["on"]);
}

// It went (taken there, or sent with Send to): counted on its list.
void ReZume::went(const char *list, const S &app) {
  Json all = cfg()[section(list)];
  if (!all.has(app)) return;
  Json &r = all.ref(app);
  r.set("sent", r["sent"].num() + 1), r.set("last", clock_.now());
  h_.put(section(list), all);
  saveSoon();
}
void ReZume::saveSoon() {
  clock_.cancel(saveTimer_);
  saveTimer_ = clock_.after(300, [this] { saveTimer_ = 0, h_.save(), h_.change(); });
}

// The tab's switches on a list: one app let through or not, or forgotten (app "" forgets them all).
void ReZume::allow(const S &list, const S &app, bool on) {
  const S key = section(list);
  Json all = key.empty() ? Json() : cfg()[key];
  if (!all.has(app)) return;
  all.ref(app).set("on", on);
  h_.put(key.c_str(), all);
  if (!on && out_ && out_["app"].is(app) && out_["kind"].is(list == "windows" ? "window" : "doc")) clearOut();
  if (!on && list == "windows" && h_.window) h_.window->stop(app);
  saveSoon();
}
void ReZume::forget(const S &list, const S &app) {
  const S key = section(list);
  Json all = key.empty() ? Json() : cfg()[key];
  if (all.kind() != Json::Object) return;
  if (app.empty()) all = Json(std::initializer_list<std::pair<S, Json>>{});
  else all.erase(app);
  h_.put(key.c_str(), all);
  saveSoon();
}

Json ReZume::policy() const {
  const Json c = cfg();
  const auto on = [&](const char *k) { return js::truthy(c[k]); };
  return Json{{"t", "rz.policy"}, {"on", on("on") && on("receive")}, {"web", on("web")}, {"docs", on("docs")}, {"apps", on("apps") && on("mirror")}, {"push", on("push")},
    {"windows", on("on") && on("receive") && windowsOn()}, {"live", on("live") && h_.live}};
}

// The settings changed, or a session began: the other side hears what we take, and we look or stop.
void ReZume::apply() {
  const Json c = cfg();
  const auto on = [&](const char *k) { return js::truthy(c[k]); };
  if (h_.peer()) h_.send(policy());
  if (!on("on") || !on("receive")) drop(true);
  else if (incoming_ && !shows(incoming_)) drop(true);
  if (out_ && !(on("on") && on("send"))) clearOut();
  if (out_ && out_["kind"].is("window") && !canSendWindows()) clearOut();
  // Window sharing off (or ReZume): the streams of ours there stop, theirs aren't taken here.
  if (h_.window && !(on("on") && on("windows"))) h_.window->stop(""), h_.window->accept(false, [] {});
  timers();
  h_.change();
}

// The shortcut that sends what's in front, held only while there is a device to send to.
void ReZume::hotkey(const S &want) {
  if (want == held_ && hotkeyError_.empty()) return;
  if (!held_.empty()) h_.release(held_);
  held_.clear(), hotkeyError_.clear();
  if (want.empty()) return;
  if (h_.hold(want, safe([this] { front(); }))) held_ = want;
  else hotkeyError_ = "taken";
}

// The shortcut was pressed: what is in front this moment, never something older (as the tray's item may).
void ReZume::front(Yes done) { frontOnce(clock_.now(), 20, std::move(done)); }
void ReZume::frontOnce(int64_t from, int left, Yes done) {
  if (busy_ && left) return void(clock_.after(50, safe([this, from, left, done] { frontOnce(from, left - 1, done); })));
  tick([this, from, done] {
    if (last_ && last_["seenAt"].num() >= double(from)) return push(done);
    say("There is nothing to send in front here");
    if (done) done(false);
  });
}

void ReZume::every(int ms) {
  timer_ = clock_.after(ms, [this, ms] { every(ms), tick(); });
}
void ReZume::askEvery() {
  adbTimer_ = clock_.after(kAdb, [this] { askEvery(), askPhone(); });
}
void ReZume::timers() {
  const Json c = cfg(), peer = h_.peer();
  const auto on = [&](const char *k) { return js::truthy(c[k]); };
  hotkey(peer && on("on") && on("send") ? c["hotkey"].s() : "");
  // Looking here: to offer (the other side takes them) or for the tray's Send to (push).
  const bool look = peer && on("on") && on("send") && (theirs_["on"].yes() || on("tray"));
  if (look && !timer_ && !watching_) {
    if (h_.watch) {
      watching_ = true;
      const int gen = ++watchGen_;
      h_.watch->start(safe([this, gen] { if (gen == watchGen_) poke(0); }), safe([this, gen](bool ok) { if (gen == watchGen_ && !timer_) every(ok ? kSafety : kPoll); }));
    } else every(kPoll);
    tick();
  } else if (!look && (timer_ || watching_)) {
    clock_.cancel(timer_);
    timer_ = 0;
    if (watching_) watching_ = false, ++watchGen_, h_.watch->stop();
    clock_.cancel(pokeTimer_);
    pokeTimer_ = 0;
    seen_ = {};
  }
  // A phone that doesn't say what's in front: asked through wireless debugging.
  const bool ask = peer && peer["os"].is("android") && on("on") && on("receive") && on("apps") && on("mirror") && theirs_["on"].yes() && !theirs_["detect"].yes();
  if (ask && !adbTimer_) askEvery();
  else if (!ask && adbTimer_) clock_.cancel(adbTimer_), adbTimer_ = 0;
}

// ---- offering ----

// With a watch: a look at `at` (0: now), never sooner than kPoll after the last one. The earliest asked wins.
void ReZume::poke(int64_t at) {
  if (!watching_) return;
  const int64_t now = clock_.now(), when = std::max({at, lastTick_ + kPoll, now});
  if (pokeTimer_ && pokeAt_ <= when) return;
  clock_.cancel(pokeTimer_);
  pokeAt_ = when;
  pokeTimer_ = clock_.after(int(when - now), [this] {
    pokeTimer_ = 0;
    if (watching_) tick();
  });
}

void ReZume::tick(Done done) {
  if (!done) done = [] {};
  if (busy_) return done();
  busy_ = true;
  lastTick_ = clock_.now();
  h_.detect(safe([this, done = std::move(done)](const Json &a) {
    busy_ = false;
    if (js::truthy(a["why"])) why_ = str(a["why"], 300);
    else if (a) why_.clear();
    clean(js::truthy(a["why"]) ? Json() : a, safe([this, done](const Json &b) { looked(b, done); }));
  }));
}
void ReZume::looked(const Json &a, Done done) {
  const int64_t now = clock_.now();
  if (a) last_ = a, last_.set("seenAt", now);
  // Another app in front here: the one whose window went may be offered again later.
  if (!winOut_.empty() && !a["app"].is(winOut_)) winOut_.clear();
  if (!theirs_["on"].yes() || !js::truthy(cfg()["send"])) return done();
  if (out_ && double(now) - out_["seenAt"].num() > kTtl) clearOut();
  const Json o = a ? pickFrom(a) : Json();
  if (!o) return seen_ = {}, done();
  if (out_ && out_["key"].is(o["key"].s())) return out_.set("seenAt", now), done();
  if (!seen_ || !seen_["key"].is(o["key"].s())) {
    seen_ = Json{{"key", o["key"]}, {"since", now}};
    return poke(now + kStable + 20), done(); // a watch reports changes only: look again when it's stable
  }
  const auto since = int64_t(seen_["since"].num());
  if (now - since < kStable) return poke(since + kStable + 20), done();
  seen_ = {};
  offerIt(o, false, done);
}

// What of an activity goes to the other side, if anything: its tab, its document (an app let through on the files list),
// else its window (to a computer that takes windows, the app let through on the windows list). Finding an app lists it.
Json ReZume::pickFrom(const Json &a) {
  const Json c = cfg();
  if (!a || !theirs_["on"].yes()) return {};
  if (a["kind"].is("web")) return js::truthy(c["web"]) && theirs_["web"].yes() ? a : Json(); // a browser: its link, never its window
  const S &app = a["app"].s();
  if (!app.empty() && app == winOut_) return {}; // its window is there already (no offer back and forth)
  if (a["kind"].is("doc") && js::truthy(c["docs"]) && theirs_["docs"].yes() && allowed("files", a)) return a;
  if (!app.empty() && theirs_["windows"].yes() && canSendWindows() && allowed("windows", a))
    return Json{{"kind", "window"}, {"app", app}, {"appName", a["appName"]}, {"title", a["kind"].is("app") ? either(a["title"], a["appName"]) : either(a["appName"], a["title"])}, {"key", "win " + app}};
  return {};
}

void ReZume::clean(const Json &a, std::function<void(const Json &)> then) {
  if (a.kind() != Json::Object) return then({});
  const S app = str(a["app"], 300), name = str(a["appName"], 100), title = str(a["title"], 300);
  Json o{{"app", app}, {"appName", name}, {"title", title}, {"kind", a["kind"]}};
  if (a["kind"].is("web")) {
    const S url = httpUrl(a["url"]);
    if (url.empty()) return then({});
    o.set("url", url), o.set("title", title.empty() ? url : title), o.set("key", "web " + url);
    return then(o);
  }
  const S &path = a["path"].s();
  if (a["kind"].is("doc") && places::absolute(path)) return h_.size(path, safe([had = o, path, title, then](double size) {
    if (size < 0 || size > kDocMost) return then({});
    Json o = had;
    const S file = places::base(path);
    o.set("path", path), o.set("name", file), o.set("size", size), o.set("title", title.empty() ? file : title), o.set("key", "doc " + path);
    then(o);
  }));
  if (!a["kind"].is("app") || app.empty()) return then({});
  o.set("title", title.empty() ? name.empty() ? app : name : title), o.set("key", "app " + app);
  then(o);
}

void ReZume::icon(const S &app, Text then) {
  if (app.empty()) return then("");
  if (const auto i = icons_.find(app); i != icons_.end()) return then(S(i->second));
  h_.appIcon(app, safe([this, app, then = std::move(then)](const S &data) {
    const S i = imgUrl(data);
    if (icons_.size() > 250) icons_.clear();
    icons_[app] = i;
    then(i);
  }));
}

void ReZume::offerIt(const Json &a, bool push, Done done) {
  icon(a["app"].s(), safe([this, a, push, done = std::move(done), id = randomHex(8)](const S &icon) {
    const int64_t now = clock_.now();
    const bool doc = a["kind"].is("doc"), web = a["kind"].is("web");
    out_ = a, out_.set("id", id), out_.set("icon", icon), out_.set("at", now), out_.set("seenAt", now);
    if (doc || a["kind"].is("window")) {
      Json s{{"app", a["app"]}, {"appName", a["appName"]}};
      doc ? s.set("path", a["path"]) : s.set("window", true);
      sent_.emplace_back(id, s);
      if (sent_.size() > 8) sent_.erase(sent_.begin());
    }
    Json m{{"t", "rz.offer"}, {"id", id}, {"kind", a["kind"]}, {"title", a["title"]}, {"app", a["app"]}, {"appName", a["appName"]}, {"icon", icon}, {"at", now}};
    const auto go = safe([this, a, push, done, web](Json m) {
      if (web && out_["id"].is(m["id"].s())) out_.set("url", m["url"]);
      if (a["kind"].is("doc")) {
        m.set("name", a["name"]), m.set("size", a["size"]);
        if (js::truthy(cfg()["live"]) && h_.live && theirs_["live"].yes()) m.set("live", true); // the file itself may be opened there
        if (theirs_["windows"].yes() && canSendWindows() && allowed("windows", a)) m.set("window", true); // or its app's window
      }
      if (push) m.set("push", true);
      h_.send(m);
      h_.log("[rezume] offered " + a["kind"].s() + " " + places::base(a["app"].s()) + (push ? " (sent)" : ""));
      h_.change();
      if (done) done();
    });
    if (web) m.set("url", a["url"]);
    // Video handoff: a video playing here opens there at the same second.
    if (web && !cfg()["video"].is(false) && MediaPos::isVideo(a["url"].s()))
      return h_.position(a["app"].s(), [go, m](const Json &at) mutable { m.set("url", MediaPos::atTime(m["url"].s(), at)), go(m); });
    go(m);
  }));
}

void ReZume::clearOut() {
  if (!out_) return;
  h_.send(Json{{"t", "rz.clear"}, {"id", out_["id"]}});
  out_ = {};
  h_.change();
}

// The tray's Send to: what was last in front here, opened on the other side now.
void ReZume::push(Yes done) {
  if (!done) done = [](bool) {};
  const Json peer = h_.peer();
  const Json a = last_ && double(clock_.now()) - last_["seenAt"].num() < kTtl ? last_ : Json();
  if (!peer || !enabled() || !a) return done(false);
  const auto session = safe([this, a, done](bool sent) {
    if (sent) return h_.opened(a["title"].s(), "sent"), done(true);
    const Json o = theirs_["on"].yes() ? pickFrom(a) : Json();
    if (!o) {
      say(!theirs_ ? "{name} has no ReZume yet: update TwinDesk there" : !theirs_["on"].yes() ? "ReZume is off on {name}" : "{name} does not accept this item");
      return done(false);
    }
    offerIt(o, true, safe([this, o, done] { h_.opened(o["title"].s(), "sent"), done(true); }));
  });
  // A phone with wireless debugging opens a tab at once, whatever it can do itself.
  if (const Adb *adb = peer["os"].is("android") && a["kind"].is("web") ? h_.adb() : nullptr) return adb->openUrl(a["url"].s(), session);
  session(false);
}

void ReZume::refuse(const S &id, const S &why) { h_.send(Json{{"t", "rz.done"}, {"id", id}, {"ok", false}, {"why", why}}); }

// The other side took a document of ours (its copy follows, or the file is shared: how "live", or its app's window is
// streamed: how "window") or a window.
void ReZume::taken(const S &id, const S &how) {
  const auto k = std::find_if(sent_.begin(), sent_.end(), [&](const auto &x) { return x.first == id; });
  if (k == sent_.end()) return refuse(id, "It isn’t offered any more");
  const Json s = k->second, c = cfg();
  if (!js::truthy(c["on"]) || !js::truthy(c["send"])) return refuse(id, "ReZume is turned off on the other device");
  if (s["window"].yes() || how == "window") return sendWindow(id, s);
  if (s["app"] && !allowed("files", s)) return refuse(id, "The other device does not allow documents from this app");
  h_.size(s["path"].s(), safe([this, id, how, s](double size) {
    const S p = s["path"].s();
    if (size < 0) return refuse(id, places::base(p) + " is no longer available");
    if (how != "live") return h_.sendFile(p, "rz-" + id) ? went("files", s["app"].s()) : refuse(id, "It couldn’t be sent");
    if (!js::truthy(cfg()["live"]) || !h_.live) return refuse(id, "Shared editing is turned off on the other device");
    h_.live->share(p, safe([this, id, s, p](const Json &info, const S &why) {
      if (!info) return refuse(id, why.empty() ? "The file could not be shared" : why);
      h_.send(Json{{"t", "rz.done"}, {"id", id}, {"ok", true}, {"live", info}});
      went("files", s["app"].s());
      h_.log("[rezume] " + places::base(p) + " shared for editing");
    }));
  }));
}
void ReZume::sendWindow(const S &id, const Json &s) {
  const S app = s["app"].s();
  if (!canSendWindows()) return refuse(id, "Window sharing is turned off on the other device");
  if (!allowed("windows", s)) return refuse(id, "The other device does not allow windows from this app");
  if (!h_.window->send(app)) return refuse(id, (s["appName"] ? s["appName"].s() : "The app") + " is no longer open on the other device");
  h_.send(Json{{"t", "rz.done"}, {"id", id}, {"ok", true}});
  winOut_ = app;
  if (out_ && out_["app"].is(app)) clearOut();
  went("windows", app);
  h_.log("[rezume] window of " + places::base(app) + " sent");
}

// ---- taking ----

void ReZume::policyOf(const Json &m) {
  const bool was = theirs_["on"].yes(), first = !theirs_, on = m["on"].yes();
  if (first || was != on) h_.log(S("[rezume] ") + (on ? "on" : "off") + " on the other side");
  theirs_ = Json{{"on", on}, {"web", !m["web"].is(false)}, {"docs", !m["docs"].is(false)}, {"apps", m["apps"].yes()}, {"push", !m["push"].is(false)}, {"detect", !m["detect"].is(false)},
    {"windows", m["windows"].yes()}, {"live", m["live"].yes()}};
  if (!theirs_["windows"].yes() && out_ && out_["kind"].is("window")) clearOut();
  if (!on) clearOut();
  else if (!was) again();
  // Ours may have come before this side loaded there, or while it was off there: said again when it turns on (once).
  if (first || (!was && on)) h_.send(policy());
  timers();
  h_.change();
}

// The other side (re)connected or turned it on: what was last in front here goes at once, while it's still fresh.
void ReZume::again() {
  const Json c = cfg();
  if (!last_ || out_ || !js::truthy(c["on"]) || !js::truthy(c["send"]) || !theirs_ || double(clock_.now()) - last_["seenAt"].num() > kTtl) return;
  if (const Json o = pickFrom(Json(last_))) offerIt(o, false);
}

// Whether an offer is one this side shows (its kind on here, a phone app only with Mirror apps and wireless debugging).
bool ReZume::shows(const Json &o) const {
  const Json c = cfg();
  const auto on = [&](const char *k) { return js::truthy(c[k]); };
  if (!on("on") || !on("receive")) return false;
  if (o["kind"].is("web")) return on("web");
  if (o["kind"].is("doc")) return on("docs");
  if (o["kind"].is("app")) return on("apps") && on("mirror") && canMirror();
  return o["kind"].is("window") && windowsOn();
}

void ReZume::offered(const Json &m) {
  const S kind = m["kind"].is("web") || m["kind"].is("doc") || m["kind"].is("app") || m["kind"].is("window") ? m["kind"].s() : "", id = str(m["id"], 64);
  if (kind.empty() || id.empty()) return;
  Json o{{"id", id}, {"kind", kind}, {"title", str(m["title"], 300)}, {"app", str(m["app"], 300)}, {"appName", str(m["appName"], 100)}, {"icon", imgUrl(m["icon"])}, {"at", clock_.now()}};
  if (kind == "web") {
    const S url = httpUrl(m["url"]);
    if (url.empty()) return;
    o.set("url", url);
  }
  if (kind == "doc") {
    const S name = places::base(str(m["name"], 255));
    o.set("name", name.empty() ? "Document" : name), o.set("size", m["size"].num() >= 0 ? m["size"].num() : 0);
    o.set("live", m["live"].yes()), o.set("window", m["window"].yes());
  }
  if (kind == "app" && (!package(o["app"].s()) || notAnApp(o["app"].s()))) return;
  if (kind == "window" && !o["app"]) return;
  fill(o);
  if (!shows(o)) return h_.log("[rezume] " + kind + " from the other side not shown here (its kind is off" + (kind == "app" ? ", or no wireless debugging" : kind == "window" ? ", window sharing" : "") + ")");
  h_.log("[rezume] " + kind + " from the other side" + (m["push"].yes() ? " (sent)" : ""));
  if (m["push"].yes() && js::truthy(cfg()["push"])) return takeIt(o, "");
  show(o);
}

// A phone app's name and icon from the phone's list, when it didn't send them.
void ReZume::fill(Json &o) {
  if (!o["kind"].is("app") || (o["appName"] && o["icon"])) return;
  const Json apps = h_.phoneApps();
  for (const Json &a : apps.list()) {
    if (!a["id"].is(o["app"].s())) continue;
    if (!o["appName"]) o.set("appName", str(a["name"], 100));
    if (!o["icon"]) o.set("icon", imgUrl(a["icon"]));
    return;
  }
}

void ReZume::show(const Json &o) {
  const S &id = o["id"].s();
  if (std::find(dismissed_.begin(), dismissed_.end(), id) != dismissed_.end()) return;
  const bool same = incoming_ && incoming_["kind"].is(o["kind"].s()) && incoming_["title"].is(o["title"].s()) && either(incoming_["url"], incoming_["app"]).is(either(o["url"], o["app"]).s());
  incoming_ = o;
  if (!same) h_.offer(o);
  h_.change();
  clock_.cancel(ttl_);
  ttl_ = clock_.after(kTtl, [this] { ttl_ = 0, drop(); });
}
void ReZume::drop(bool quiet) {
  if (!incoming_) return;
  incoming_ = {};
  clock_.cancel(ttl_);
  ttl_ = 0;
  h_.offer({});
  if (!quiet) h_.change();
}
void ReZume::dismiss(const S &id) {
  if (!incoming_ || (!id.empty() && !incoming_["id"].is(id))) return;
  dismissed_.push_back(incoming_["id"].s());
  if (dismissed_.size() > 50) dismissed_.erase(dismissed_.begin());
  drop();
}

// How a document may open here: a copy (Preview), the file itself (Edit: live on both sides), or its app's window.
Json ReZume::ways(const Json &o) const {
  Json l = Json::List{"copy"};
  if (o["live"].yes() && js::truthy(cfg()["live"]) && h_.live) l.push("live");
  if (o["window"].yes() && windowsOn()) l.push("window");
  return l;
}

void ReZume::take(const S &how) {
  if (!incoming_) return;
  const Json o = incoming_;
  drop();
  takeIt(o, how);
}
void ReZume::takeIt(Json o, S how, bool chosen) {
  message_.clear();
  if (o["kind"].is("doc")) {
    const Json l = ways(o);
    const auto has = [&](const S &w) { return std::any_of(l.list().begin(), l.list().end(), [&](const Json &x) { return x.is(w); }); };
    if (!chosen && !has(how)) {
      if (has("window")) return h_.pick(o, l, safe([this, o](const S &how) { if (!how.empty()) takeIt(o, how, true); })); // the chooser; "": closed
      how = has("live") ? "live" : "copy";
    }
    if (how == "window") o.set("kind", "window"), o.set("title", either(o["appName"], o["title"]));
  }
  const S id = o["id"].s(), name = either(o["appName"], o["title"]).s();
  if (o["kind"].is("web")) h_.openUrl(o["url"].s()), h_.opened(o["title"].s(), "web");
  else if (o["kind"].is("app")) {
    if (!canMirror()) return say("Phone apps open here once wireless debugging is on (Phone page)");
    h_.openPhoneApp(o["app"].s(), o["appName"].s()), h_.opened(name, "app");
  } else if (o["kind"].is("window")) {
    if (!windowsOn()) return say("Window sharing is turned off on this device (ReZume › Continue)");
    return h_.window->accept(true, safe([this, id, name] { // the windows that come are shown here (as the Apps tab's)
      wantWin_ = Json{{"id", id}, {"title", name}};
      h_.send(Json{{"t", "rz.take"}, {"id", id}, {"how", "window"}});
      h_.opened(name, "window");
      h_.change();
    }));
  } else {
    waiting_ = Json{{"id", id}, {"title", o["name"]}};
    if (how == "copy") h_.expectFile("rz-" + id);
    h_.send(Json{{"t", "rz.take"}, {"id", id}, {"how", how}});
    message_ = "Getting " + o["name"].s() + "…";
    clock_.after(kDocWait, safe([this, id] { if (waiting_ && waiting_["id"].is(id)) failed("It didn’t come"); }));
  }
  h_.change();
}

// A batch arrived (the receivers' onBatch): ours when it's a rezume one.
bool ReZume::received(const Json &b) {
  if (!b["kind"].is("rezume") || !waiting_) return false;
  const S title = waiting_["title"].s();
  waiting_ = {};
  if (!js::truthy(b["ok"]) || !b["placed"].at(0)) return failed(title + " didn’t arrive"), true;
  message_.clear();
  h_.openFile(b["placed"].at(0).s());
  h_.opened(title, "doc");
  h_.change();
  return true;
}

// The other side shared the file itself: mounted here, then opened from there.
void ReZume::mountLive(const Json &info) {
  const S title = waiting_["title"].s();
  waiting_ = {};
  if (!h_.live) return failed("The shared file could not be opened");
  h_.live->mount(info, safe([this, title](const S &path, const S &why) {
    if (path.empty()) return failed(why.empty() ? "The shared file could not be opened" : why);
    message_.clear();
    h_.openFile(path);
    h_.opened(title, "doc");
    h_.change();
  }));
}
void ReZume::failed(const S &why) { waiting_ = {}, say(why); }

// A phone without Accessibility: its app in front, through wireless debugging.
void ReZume::askPhone() {
  const Adb *adb = h_.adb();
  if (!adb || asking_) return;
  asking_ = true;
  adb->front(safe([this](const S &app) {
    asking_ = false;
    if (!package(app) || notAnApp(app) || (incoming_ && incoming_["kind"].is("app") && incoming_["app"].is(app))) return;
    Json o{{"id", "adb-" + app}, {"kind", "app"}, {"app", app}, {"appName", ""}, {"title", ""}, {"icon", ""}, {"at", clock_.now()}};
    fill(o);
    if (!o["appName"]) return; // not in its app list: nothing that opens
    o.set("title", o["appName"]);
    if (shows(o)) show(o);
  }));
}

Json ReZume::view() {
  const Json peer = h_.peer(), none = "";
  const auto text = [&](const Json &v) { return js::truthy(v) ? v : none; };
  const Json &i = incoming_, &o = out_;
  Json v = cfg();
  for (const auto &[k, x] : std::initializer_list<std::pair<const char *, Json>>{{"windowApps", rows("windowApps")}, {"fileApps", rows("fileApps")},
         {"windowsHere", h_.window && h_.window->canSend()}, // this computer can send its windows
         {"peerWindows", theirs_["windows"].yes()}, {"hotkeyError", hotkeyError_}, {"connected", js::truthy(peer)}, {"phone", peer["os"].is("android")}, {"peerOn", theirs_["on"].yes()},
         {"peerKnows", js::truthy(theirs_)}, // the other side has ReZume (an older app never says)
         {"peerDetects", theirs_["detect"].yes()}, {"mirrorReady", canMirror()},
         {"incoming", i ? Json{{"id", i["id"]}, {"kind", i["kind"]}, {"title", i["title"]}, {"url", text(i["url"])}, {"name", text(i["name"])}, {"size", i["size"].num()}, {"app", i["app"]}, {"appName", i["appName"]},
           {"icon", i["icon"]}, {"at", i["at"]}, {"ways", i["kind"].is("doc") ? ways(i) : Json(Json::List{})}} : Json()},
         {"liveHere", bool(h_.live)}, {"peerLive", theirs_["live"].yes()},
         {"out", o ? Json{{"kind", o["kind"]}, {"title", o["title"]}, {"url", text(o["url"])}, {"name", text(o["name"])}, {"appName", text(o["appName"])}} : Json()},
         {"last", last_ ? Json{{"kind", last_["kind"]}, {"title", last_["title"]}} : Json()}, {"waiting", waiting_ ? waiting_["title"] : none}, {"message", message_}, {"why", why_}}) v.set(k, x);
  return v;
}

// A list for the tab: newest first, with the app's icon once it's known.
Json ReZume::rows(const char *list) {
  Json::List l;
  const Json all = cfg()[list];
  for (const auto &[app, r] : all.map())
    l.push_back(Json{{"app", app}, {"name", either(r["name"], app)}, {"on", !r["on"].is(false)}, {"found", r["found"].num()}, {"sent", r["sent"].num()}, {"last", r["last"].num()}, {"icon", knownIcon(app)}});
  std::stable_sort(l.begin(), l.end(), [](const Json &a, const Json &b) { return at(a) > at(b); });
  return l;
}
S ReZume::knownIcon(const S &app) {
  if (const auto i = icons_.find(app); i != icons_.end()) return i->second;
  if (iconAsks_.size() < 200 && iconAsks_.insert(app).second) icon(app, [this](const S &i) { if (!i.empty()) h_.change(); });
  return "";
}

void ReZume::shutdown() {
  if (std::exchange(over_, true)) return;
  hotkey("");
  if (saveTimer_) h_.save(); // a change to the lists not saved yet
  for (int *t : {&saveTimer_, &timer_, &adbTimer_, &ttl_, &pokeTimer_}) clock_.cancel(*t), *t = 0;
}

} // namespace td
