// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "deck.h"
#include "deckmodel.h"
#include "js.h"
#include "places.h"
#include <cmath>
#include <set>

namespace td {
namespace {

using Reply = DeckSys::Reply;
const char *const kNotHere = "Not on this computer", *const kIsOff = "The Deck is off on this computer", *const kNoHelper = "TwinDesk’s helper isn’t running";

double at(const Json &m, const char *k) { return m.has(k) ? m[k].num(NAN) : NAN; }
std::string word(const Json &v) { return js::truthy(v) ? js::str(v) : ""; } // String(v || '')
std::string cut(const Json &v, size_t n) { return js::cut(word(v), n); }
std::string lower(const std::string &s) { return places::lower(s); }
bool ends(const std::string &s, const std::string &e) { return s.size() >= e.size() && !s.compare(s.size() - e.size(), e.size(), e); }
Json none() { return Json(std::initializer_list<std::pair<std::string, Json>>{}); }
const Json *with(const Json &list, const char *k, const Json &v) { // list.find((x) => x[k] === v)
  for (const Json &x : list.list()) if (x[k].kind() == v.kind() && (v.kind() == Json::String ? x[k].s() == v.s() : v.kind() == Json::Number && x[k].num() == v.num())) return &x;
  return nullptr;
}

// Several answers at once, as Promise.all: done when all are here, or at the first that fails.
struct All {
  size_t left;
  std::vector<Json> got;
  std::function<void(const std::string &, std::vector<Json> &)> done;
  All(size_t n, std::function<void(const std::string &, std::vector<Json> &)> f) : left(n), got(n), done(std::move(f)) {}
  static Reply one(const std::shared_ptr<All> &a, size_t k, bool may = false) { // may: it may fail, then it's null
    return [a, k, may](const std::string &why, const Json &v) {
      if (!a->done) return;
      if (!why.empty() && !may) return std::exchange(a->done, nullptr)(why, a->got);
      if (why.empty()) a->got[k] = v;
      if (!--a->left) std::exchange(a->done, nullptr)("", a->got);
    };
  }
};

struct Rect {
  double x, y, w, h;
};
// The window steps as zones on the 12 × 12 grid.
const std::map<std::string, Rect> kSnap = {
    {"left", {0, 0, 6, 12}}, {"right", {6, 0, 6, 12}}, {"top", {0, 0, 12, 6}}, {"bottom", {0, 6, 12, 6}}, {"max", {0, 0, 12, 12}},
    {"tl", {0, 0, 6, 6}}, {"tr", {6, 0, 6, 6}}, {"bl", {0, 6, 6, 6}}, {"br", {6, 6, 6, 6}},
    {"third1", {0, 0, 4, 12}}, {"third2", {4, 0, 4, 12}}, {"third3", {8, 0, 4, 12}},
};
Json frame(double wid, Rect r) { return Json{{"wid", wid}, {"x", r.x}, {"y", r.y}, {"w", r.w}, {"h", r.h}}; }
Rect rect(const Json &d) { return {at(d, "x"), at(d, "y"), at(d, "w"), at(d, "h")}; }
Rect zoneRect(const Json &display, Rect z) {
  const Rect d = rect(display);
  constexpr double g = deck::kZoneGrid;
  return {d.x + d.w * z.x / g, d.y + d.h * z.y / g, d.w * z.w / g, d.h * z.h / g};
}
// The display a window is mostly on; none for one without a place (a minimized one).
const Json *displayOf(const Json &ds, const Json &window) {
  const Json *best = nullptr;
  double area = -1;
  const Rect w = rect(window);
  if (std::isnan(w.x + w.y + w.w + w.h)) return nullptr;
  for (const Json &x : ds.list()) {
    const Rect d = rect(x);
    const double a = std::max(0.0, std::min(w.x + w.w, d.x + d.w) - std::max(w.x, d.x)) * std::max(0.0, std::min(w.y + w.h, d.y + d.h) - std::max(w.y, d.y));
    if (a > area) area = a, best = &x;
  }
  return best;
}
const Json *mainOf(const Json &ds) {
  for (const Json &d : ds.list()) if (js::truthy(d["main"])) return &d;
  return ds.list().empty() ? nullptr : &ds.at(0);
}

std::string appKey(const Json &w) {
  for (const char *k : {"bundle", "aumid", "exe", "cls", "app"}) if (js::truthy(w[k])) return js::str(w[k]);
  return w.has("pid") ? js::str(w["pid"]) : "undefined";
}
// A Linux app's window classes (small letters): its StartupWMClass, else its desktop file's name.
std::vector<std::string> linuxKeys(const Json &a) {
  std::string id = word(a["id"]);
  if (ends(id, ".desktop")) id.resize(id.size() - 8);
  id = lower(id);
  std::vector<std::string> o;
  for (const std::string &k : {lower(word(a["entry"]["wmClass"])), id, id.substr(id.rfind('.') + 1)}) if (!k.empty()) o.push_back(k);
  return o;
}
Json appName(const Json &w) {
  if (js::truthy(w["app"])) return w["app"];
  std::string e = w["exe"].s();
  e = e.substr(e.find_last_of("\\/") + 1);
  if (e.size() >= 4 && lower(e.substr(e.size() - 4)) == ".exe") e.resize(e.size() - 4);
  return e.empty() ? w["title"] : Json(e);
}
Rect zoneOf(const Json &z) { return rect(deck::zone(z)); }
bool changes(const std::string &k) {
  for (const char *x : {"volume", "mic", "output", "input", "bt", "bright", "sys", "mix"}) if (k == x) return true;
  return false;
}

} // namespace

// ---- all of them ----

Decks::~Decks() { own_.reset(); }

std::unique_ptr<Deck> Decks::add(Session s) {
  std::unique_ptr<Deck> d(new Deck(*this, std::move(s)));
  if (d->current().kind() != Json::Null) d->offer(); // made with a device already there
  return d;
}
Deck &Decks::any() {
  for (Deck *d : all_) if (!d->s_.web) return *d;
  if (!all_.empty()) return *all_[0];
  own_.reset(new Deck(*this, {}));
  return *own_;
}
Json Decks::layout() const { return deck::normalize(on_.get("deck")); }
// The kinds of action this computer runs (the editor offers only these).
Json Decks::can() {
  const Json c = sys_.caps();
  const auto no = [&](const char *k) { return c[k].kind() == Json::Bool && !c[k]; };
  Json::List o;
  for (const std::string &k : deck::kKinds) {
    const char *need = k == "volume" ? "audio" : k == "mic" ? "mic" : k == "output" || k == "input" ? "outputs" : k == "bt" ? "bt" : k == "bright" ? "bright" : k == "mix" ? "mixer" : k == "spotify" ? "spotify" : nullptr;
    if (k == "slider" ? no("bright") && !js::truthy(c["audio"]) : need && no(need)) continue;
    o.push_back(k);
  }
  return o;
}
Json Decks::view() {
  if (all_.empty()) return Json();
  Json::List names;
  bool nigh = false;
  for (const Deck *d : all_) {
    nigh = nigh || d->nigh();
    if (d->surface().kind() != Json::Null) names.push_back(d->surface()["name"]);
  }
  return Json{{"on", isOn()}, {"near", nigh}, {"surface", std::move(names)}, {"layout", layout()}, {"can", can()}, {"caps", sys_.caps()}, {"platform", on_.platform}};
}
Json Decks::save(const Json &l) {
  any(); // the page is known from now on
  Json n = deck::normalize(l);
  on_.set("deck", n);
  for (Deck *d : std::vector<Deck *>(all_)) d->layout();
  on_.changed();
  return n;
}
void Decks::turn(bool on) {
  if (isOn() == on) return;
  on_.set("deckOff", !on);
  for (Deck *d : std::vector<Deck *>(all_)) d->switched();
  on_.changed();
}
void Decks::exec(const Json &a, Reply done) { any().exec(a, std::move(done)); }
void Decks::state(bool obs, bool mix, Reply done) { any().state(obs, mix, std::move(done)); }
void Decks::board(bool pictures, Reply done) { any().board(pictures, std::move(done)); }
bool Decks::press(const std::vector<std::string> &codes) const {
  const auto ev = [&](const char *t, const std::string &code) { return on_.send("inject", Json{{"ev", Json{{"t", t}, {"code", code}}}}); };
  for (const std::string &c : codes) if (!ev("k.kd", c)) return false;
  for (size_t k = codes.size(); k--;) if (!ev("k.ku", codes[k])) return false;
  return true;
}

bool Decks::gitHub(const Json *v) {
  if (v) {
    std::string t = v->s();
    const size_t a = t.find_first_not_of(" \t\r\n"), e = t.find_last_not_of(" \t\r\n");
    t = a == std::string::npos ? "" : t.substr(a, e - a + 1);
    if (v->kind() == Json::Null) on_.set("deckGitHub", "");
    else if (!t.empty()) on_.set("deckGitHub", on_.seal(js::cut(t, 300)));
  }
  return js::truthy(on_.get("deckGitHub"));
}
Json Decks::obsConfig() {
  const Json c = on_.get("deckObs");
  return Json{{"port", js::truthy(c["port"]) ? c["port"] : Json(4455)}, {"hasPass", js::truthy(c["pass"])}};
}
void Decks::setObs(const Json &v, Reply done) {
  const Json was = on_.get("deckObs");
  const double port = deck::numberOf(v, "port");
  const std::string pass = v.has("pass") && v["pass"].kind() == Json::Null ? "" : js::truthy(v["pass"]) ? on_.seal(js::cut(js::str(v["pass"]), 200)) : word(was["pass"]);
  on_.set("deckObs", Json{{"port", port == std::floor(port) && port > 0 && port < 65536 ? port : 4455}, {"pass", pass}});
  if (!on_.obsState) return done("", Json{{"on", false}});
  on_.obsClose();
  on_.obsState(std::move(done));
}

// ---- one device's ----

template <class F> auto Deck::mine(F f) {
  return [f = std::move(f), alive = std::weak_ptr<bool>(alive_)](auto &&...x) {
    if (!alive.expired()) f(std::forward<decltype(x)>(x)...);
  };
}

Deck::Deck(Decks &d, Decks::Session s) : d_(d), s_(std::move(s)) { d_.all_.push_back(this); }
Deck::~Deck() {
  for (const auto &[k, s] : slides_) if (s.timer) d_.on_.cancel(s.timer);
  if (rest_) d_.on_.cancel(rest_);
  d_.all_.erase(std::remove(d_.all_.begin(), d_.all_.end(), this), d_.all_.end());
}

bool Deck::phone() const {
  const Json os = current()["os"];
  return !s_.web && (os.is("android") || os.is("ios"));
}
// A device for the page: one with a Deck; while it's off also a phone that wasn't offered it.
bool Deck::nigh() const { return surface_.kind() != Json::Null || (phone() && (asked_ || !d_.isOn())); }
void Deck::client() { offer(); }
void Deck::closed() { surface_ = Json(), asked_ = false, d_.on_.changed(); }
void Deck::offer() {
  if (d_.isOn() && phone()) send(Json{{"t", "deck.offer"}, {"v", 2}}); // a computer has no Deck to show
}
void Deck::off() { send(s_.web ? Json{{"t", "deck.layout"}, {"off", true}, {"why", kIsOff}} : Json{{"t", "deck.offer"}, {"v", 2}, {"off", true}}); }
void Deck::switched() {
  if (!d_.isOn()) {
    if (surface_.kind() != Json::Null) off();
    return;
  }
  if (s_.web) return layout();
  asked_ = phone(); // the page stays while the phone answers
  offer();
}
void Deck::done(const std::string &id, const std::string &why, bool ok) {
  Json m{{"t", "deck.done"}, {"id", id}, {"ok", ok}};
  if (!why.empty()) m.set("why", why);
  send(std::move(m));
}

void Deck::message(const Json &m) {
  const Json &t = m["t"];
  if (t.is("deck.hello")) {
    surface_ = Json{{"name", js::truthy(current()["name"]) ? current()["name"] : Json("")}};
    asked_ = false;
    if (d_.isOn()) layout();
    else if (s_.web) off();
    return d_.on_.changed();
  }
  if (t.is("deck.run")) {
    if (live()) return run(word(m["id"]));
    if (surface_.kind() != Json::Null) done(word(m["id"]), kIsOff, false); // an older phone keeps its page
    return;
  }
  if (!live()) return;
  if (t.is("deck.set")) set(word(m["id"]), deck::numberOf(m, "value"), js::cut(m["app"].s(), 80), m["mute"]);
  else if (t.is("deck.state")) pushState(m["obs"].yes(), m["mix"].yes());
  else if (t.is("deck.save")) {
    if (js::truthy(m["layout"])) d_.save(deck::fromDevice(d_.on_.get("deck"), m["layout"]));
  } else if (t.is("deck.apps")) sys("apps", Json(), mine([this](const std::string &why, const Json &l) {
      Json::List apps;
      const bool small = ble();
      if (why.empty()) for (const Json &a : l.list()) {
        if (apps.size() == 400) break;
        apps.push_back(Json{{"id", a["id"]}, {"name", a["name"]}, {"icon", small || !js::truthy(a["icon"]) ? Json("") : a["icon"]}});
      }
      send(Json{{"t", "deck.apps"}, {"apps", std::move(apps)}});
    }));
  else if (t.is("deck.wins")) wins();
  else if (t.is("deck.place")) place(m);
  else if (t.is("deck.arrange")) arrange(m);
}

void Deck::layout() {
  if (!live()) return;
  const Json c = d_.sys_.caps();
  const bool windows = !(c["windows"].kind() == Json::Bool && !c["windows"]);
  send(Json{{"t", "deck.layout"}, {"layout", deck::forDevice(d_.on_.get("deck"), windows)}, {"can", d_.can()}, {"caps", c}, {"mac", d_.on_.platform == "mac"}, {"platform", d_.on_.platform}});
}

// Levels, devices and switches for the device's tiles (and its pickers). What costs something is asked only while a tile
// shows it, or an editor picks from it.
void Deck::state(bool obs, bool mix, Reply done) {
  const Json c = d_.sys_.caps(), l = d_.layout();
  const auto has = [&](const char *k) { return js::truthy(c[k]); };
  const std::vector<Json> ws = deck::widgets(l);
  const auto shows = [&](const char *w) { return std::any_of(ws.begin(), ws.end(), [&](const Json &x) { return x["what"].is(w); }); };
  const bool wantObs = d_.on_.obsState && (obs || deck::uses(l, "obs"));
  const bool wantMix = has("mixer") && (mix || deck::uses(l, "mix") || shows("mixer") || deck::tiles(l, [](const Json &t) { return t["action"]["k"].is("slider") && t["action"]["what"].is("app"); }));
  const bool quota = shows("quota"), wantAgents = d_.on_.agents && (quota || shows("agents"));
  std::vector<std::pair<std::string, std::string>> repos;
  if (d_.on_.build) for (const Json &w : ws) {
    const std::pair<std::string, std::string> r(w["repo"].s(), w["branch"].s());
    if (w["what"].is("build") && !r.first.empty() && repos.size() < 6 && std::find(repos.begin(), repos.end(), r) == repos.end()) repos.push_back(r);
  }
  const size_t n = repos.size();
  const auto all = std::make_shared<All>(7 + n, mine([this, n, done](const std::string &, std::vector<Json> &r) {
    Json o = r[0].kind() == Json::Object ? r[0] : none();
    const Json &bt = r[1], &bright = r[2], &st = r[3];
    if (js::truthy(bt)) {
      Json::List d = bt["devices"].list();
      if (d.size() > 60) d.resize(60);
      o.set("bt", Json{{"radio", bt["radio"]}, {"devices", std::move(d)}});
    }
    if (js::truthy(bright)) o.set("displays", bright["displays"].kind() == Json::Array ? bright["displays"] : Json(Json::List{}));
    o.set("dark", js::truthy(st["dark"]));
    if (st.has("dnd")) o.set("dnd", js::truthy(st["dnd"]));
    o.set("perf", d_.sys_.perf(st));
    if (js::truthy(r[4])) o.set("obs", r[4]);
    if (js::truthy(r[5])) {
      Json::List m;
      for (const Json &x : r[5].list()) if (m.size() < 40) m.push_back(Json{{"name", x["name"]}, {"level", x["level"]}, {"muted", x["muted"]}});
      o.set("mix", std::move(m));
    }
    if (js::truthy(r[6])) o.set("agents", r[6]);
    if (n) {
      Json::List b;
      for (size_t k = 7; k < r.size(); k++) if (js::truthy(r[k])) b.push_back(r[k]);
      o.set("builds", std::move(b));
    }
    done("", o);
  }));
  const Reply skip[] = {All::one(all, 0, true), All::one(all, 1, true), All::one(all, 2, true), All::one(all, 4, true), All::one(all, 5, true), All::one(all, 6, true)};
  has("audio") ? sys("audio", Json(), skip[0]) : skip[0]("", Json());
  has("bt") ? sys("bt", Json(), skip[1]) : skip[1]("", Json());
  has("bright") ? sys("bright", Json(), skip[2]) : skip[2]("", Json());
  sys("state", Json(), All::one(all, 3, true));
  wantObs ? d_.on_.obsState(skip[3]) : skip[3]("", Json());
  wantMix ? sys("mix", Json(), skip[4]) : skip[4]("", Json());
  wantAgents ? d_.on_.agents(quota, skip[5]) : skip[5]("", Json());
  for (size_t k = 0; k < n; k++) d_.on_.build(repos[k].first, repos[k].second, All::one(all, 7 + k, true));
}
void Deck::pushState(bool obs, bool mix) {
  state(obs, mix, [this](const std::string &, const Json &s) { // only while we're there: state() sees to that
    if (live()) send(Json{{"t", "deck.state"}, {"state", s}});
  });
}

void Deck::run(const std::string &id) {
  const Json l = d_.layout(), *t = deck::find(l, id);
  if (!t) return done(id, "This tile isn’t on this computer’s Deck any more", false);
  if (busy_) return done(id, "busy", false);
  busy_ = true;
  const Json a = (*t)["action"];
  exec(a, mine([this, id, k = a["k"].s()](const std::string &why, const Json &) {
    done(id, why, why.empty());
    d_.on_.after(kRunGap, mine([this] { busy_ = false; })); // one tile at a time: a burst of taps can't pile up key presses
    if (changes(k)) pushState();
    else if (k == "obs") d_.on_.after(400, mine([this] { pushState(); })); // OBS takes a moment to start or stop
  }));
}

// A slider tile: its level now, then at most every kSetGap while it's dragged. A mixer: one app's level, or its mute.
void Deck::set(const std::string &id, double value, const std::string &app, const Json &mute) {
  const Json l = d_.layout(), *t = deck::find(l, id);
  if (!t) return;
  const Json &a = (*t)["action"];
  if (a["k"].is("widget") && a["what"].is("mixer") && !app.empty() && js::truthy(d_.sys_.caps()["mixer"])) {
    if (mute.kind() == Json::Bool) return sys("mixSet", Json{{"name", app}, {"mute", mute}}, mine([this](const std::string &, const Json &) { pushState(); }));
    if (std::isfinite(value)) slide(id + ":" + app, Json{{"k", "slider"}, {"what", "app"}, {"name", app}}, value);
  } else if (a["k"].is("slider") && std::isfinite(value)) slide(id, a, value);
}
void Deck::slide(const std::string &key, const Json &a, double value) {
  Slide &s = slides_[key];
  s.value = std::max(0.0, std::min(1.0, value)), s.waits = true;
  if (!s.busy) slideNow(key, a);
}
void Deck::slideNow(const std::string &key, const Json &a) {
  Slide &s = slides_[key];
  const double v = s.value;
  s.waits = false, s.busy = true; // until the level is set and the gap after it is over
  const Reply then = mine([this, key, a](const std::string &, const Json &) {
    slides_[key].timer = d_.on_.after(kSetGap, mine([this, key, a] {
      Slide &x = slides_[key];
      x.timer = 0, x.busy = false;
      if (x.waits) return slideNow(key, a);
      // At rest: what it is now, or the device goes back to what it was told before (#686).
      if (rest_) d_.on_.cancel(rest_);
      rest_ = d_.on_.after(kRest, mine([this] { rest_ = 0, pushState(); }));
    }));
  });
  const Json &w = a["what"];
  if (w.is("app")) sys("mixSet", Json{{"name", a["name"]}, {"level", v}}, then);
  else if (w.is("volume")) sys("volume", Json{{"level", v}}, then);
  else if (w.is("mic")) sys("volume", Json{{"input", true}, {"level", v}}, then);
  else sys("setBright", Json{{"id", a["display"]}, {"level", v}}, then);
}

// One of a multi-action's steps after the other, each after its wait.
void Deck::steps(std::shared_ptr<const Json> all, size_t n, Reply done) {
  if (n >= all->list().size()) return done("", Json());
  const Json &s = all->at(n);
  const auto go = mine([this, all, n, done](auto &&...) {
    exec(all->at(n)["action"], mine([this, all, n, done](const std::string &why, const Json &) {
      if (!why.empty()) return done(why, Json());
      steps(all, n + 1, done);
    }));
  });
  if (s["wait"].num() > 0) d_.on_.after(s["wait"].i(), go);
  else go();
}

// Runs one action here (also from this computer's own Deck page: Try).
void Deck::exec(const Json &raw, Reply done) {
  const Json a = deck::action(raw);
  const std::string k = a["k"].s(), what = a["what"].s();
  const bool mac = d_.on_.platform == "mac";
  const auto fail = [&](const char *why) { done(why, Json()); };
  const auto press = [&](const std::vector<std::string> &c) { done(d_.press(c) ? "" : kNoHelper, Json()); };
  // What was asked first goes on in f; when it fails, that's the answer.
  const auto then = [&](auto f) -> Reply {
    return mine([f = std::move(f), done](const std::string &why, const Json &v) {
      if (!why.empty()) return done(why, Json());
      f(v);
    });
  };
  if (k == "keys") return a["combo"].s().empty() ? fail("No shortcut set for this tile") : press(deck::codesOf(a["combo"].s(), mac));
  if (k == "text") {
    if (a["text"] && !d_.on_.send("type", Json{{"text", a["text"]}})) return fail(kNoHelper);
    return a["enter"].yes() ? press({"Enter"}) : done("", Json());
  }
  if (k == "macro") return steps(std::make_shared<const Json>(a["steps"]), 0, done);
  if (k == "media") return press({deck::mediaKey(what)});
  if (k == "volume") {
    if (what == "mute" || what == "unmute") return sys("volume", Json{{"mute", what == "mute"}}, done);
    return sys("audio", Json(), then([this, a, what, done](const Json &cur) {
      if (what == "toggle") return sys("volume", Json{{"mute", !js::truthy(cur["muted"])}}, done);
      if (what == "set") return sys("volume", Json{{"level", a["level"].num() / 100}}, done);
      const double v = deck::toNumber(cur["volume"]);
      Json o{{"level", (std::isnan(v) ? 0 : v) + (what == "up" ? 1 : -1) * (a["step"].num() / 100)}};
      if (what == "up" && js::truthy(cur["muted"])) o.set("mute", false);
      sys("volume", o, done);
    }));
  }
  if (k == "mic") {
    if (what != "toggle") return sys("volume", Json{{"input", true}, {"mute", what == "mute"}}, done);
    return sys("audio", Json(), then([this, done](const Json &cur) { sys("volume", Json{{"input", true}, {"mute", !js::truthy(cur["micMuted"])}}, done); }));
  }
  if (k == "output" || k == "input") {
    const bool input = k == "input";
    if (a["id"]) return sys("setDefault", Json{{"id", a["id"]}, {"input", input}}, done);
    return sys("audio", Json(), then([this, input, done](const Json &cur) { // the next one in turn
      const Json &l = cur[input ? "inputs" : "outputs"];
      const size_t n = l.list().size();
      if (n < 2) return done(input ? "Only one microphone here" : "Only one sound output here", Json());
      size_t at = 0;
      while (at < n && !js::truthy(l.at(at)["on"])) at++;
      sys("setDefault", Json{{"id", l.at(at < n ? (at + 1) % n : 0)["id"]}, {"input", input}}, done);
    }));
  }
  if (k == "bt") {
    if (what == "on" || what == "off") return sys("btRadio", Json{{"on", what == "on"}}, done);
    if (what == "toggle") return sys("bt", Json(), then([this, done](const Json &b) { sys("btRadio", Json{{"on", !js::truthy(b["radio"])}}, done); }));
    if (!a["id"]) return fail("No Bluetooth device set for this tile");
    if (what != "toggleconn") return sys("btConnect", Json{{"id", a["id"]}, {"on", what == "connect"}}, done);
    return sys("bt", Json(), then([this, id = a["id"], done](const Json &b) {
      const Json *d = with(b["devices"], "id", id);
      sys("btConnect", Json{{"id", id}, {"on", !(d && js::truthy((*d)["connected"]))}}, done);
    }));
  }
  if (k == "bright") {
    if (what == "set") return sys("setBright", Json{{"id", a["display"]}, {"level", a["level"].num() / 100}}, done);
    return sys("bright", Json(), then([this, a, mac, up = what == "up", done](const Json &b) {
      auto l = std::make_shared<Json::List>();
      for (const Json &d : b["displays"].list()) if (!a["display"] || d["id"].is(a["display"].s())) l->push_back(d);
      if (l->empty() && !mac) return done("No display here lets its brightness be changed", Json());
      if (l->empty()) return exec(Json{{"k", "keys"}, {"combo", up ? "BrightnessUp" : "BrightnessDown"}}, done); // a monitor macOS doesn't dim: the keys, as the keyboard has them
      // One display after the other.
      const auto next = std::make_shared<std::function<void(size_t)>>();
      *next = [this, l, up, done, again = std::weak_ptr<std::function<void(size_t)>>(next)](size_t n) {
        if (n == l->size()) return done("", Json());
        const Json &d = (*l)[n];
        sys("setBright", Json{{"id", d["id"]}, {"level", d["level"].num() + (up ? 0.1 : -0.1)}}, mine([n, done, keep = again.lock()](const std::string &why, const Json &) {
          if (!why.empty()) return done(why, Json());
          (*keep)(n + 1);
        }));
      };
      (*next)(0);
    }));
  }
  if (k == "slider") return fail("Drag it on the device");
  if (k == "app") return a["id"] ? sys("openApp", Json{{"id", a["id"]}}, done) : fail("No app set for this tile");
  if (k == "mix") {
    const Json name = a["name"];
    if (!name) return fail("No app set for this tile");
    if (what != "toggle") return sys("mixSet", Json{{"name", name}, {"mute", what == "mute"}}, done);
    return sys("mix", Json(), then([this, name, done](const Json &l) {
      for (const Json &x : l.list()) if (lower(x["name"].s()) == lower(name.s())) return sys("mixSet", Json{{"name", name}, {"mute", !js::truthy(x["muted"])}}, done);
      done(name.s() + " isn’t playing sound now", Json());
    }));
  }
  if (k == "spotify") return sys("spotify", a, done);
  if (k == "url") return a["url"] ? sys("url", Json{{"url", a["url"]}}, done) : fail("No website set for this tile");
  if (k == "open") return a["path"] ? sys("open", Json{{"path", a["path"]}}, done) : fail("No file or folder set for this tile");
  if (k == "script") return a["path"] ? sys("script", Json{{"path", a["path"]}}, done) : fail("No script set for this tile");
  if (k == "sys") {
    const Json c = d_.sys_.caps();
    if ((what == "dnd" || what == "screenoff" || what == "darkmode") && !js::truthy(c[what])) return fail(kNotHere);
    return sys("sys", Json{{"what", what}}, done);
  }
  if (k == "win") return win(what, done);
  if (k == "obs") return d_.on_.obsRun ? d_.on_.obsRun(what, a["name"].s(), done) : fail(kNotHere);
  if (k == "clip") {
    if (what != "send") return press(deck::codesOf(what == "copy" ? "Mod+KeyC" : what == "cut" ? "Mod+KeyX" : "Mod+KeyV", mac));
    if (!s_.send) return fail(kNotHere);
    return d_.on_.clipboard(mine([this, done](const std::string &text) {
      send(Json{{"t", "deck.clip"}, {"text", js::cut(text, 100000)}});
      done("", Json());
    }));
  }
  if (k == "widget" && what == "build" && a["repo"] && d_.on_.build) // opens its latest run on GitHub; the others are the device's
    return d_.on_.build(a["repo"].s(), a["branch"].s(), then([this, repo = a["repo"].s(), done](const Json &b) {
      sys("url", Json{{"url", js::truthy(b["url"]) ? b["url"] : Json("https://github.com/" + repo + "/actions")}}, done);
    }));
  done("", Json()); // nav and widgets (the device's), none
}

// The window in front: snapped to a part of its display, moved to the next one, or minimized, full screen, closed.
void Deck::win(const std::string &what, Reply done) {
  const std::string &os = d_.on_.platform;
  const bool linux = os == "linux";
  // Linux: the desktop's own keys where it has them (on Wayland, for everything it has).
  if (linux && (!js::truthy(d_.sys_.caps()["windows"]) || what == "min" || what == "close" || what == "max" || what == "full")) {
    const std::vector<std::string> keys = d_.sys_.winKeys(what);
    if (keys.empty()) return done(kNotHere, Json());
    return done(d_.press(keys) ? "" : kNoHelper, Json());
  }
  if (what == "min" || what == "close") return sys("winOp", Json{{"wid", 0}, {"op", what}}, done);
  if (what == "full") return sys("winOp", Json{{"wid", 0}, {"op", os == "mac" ? "full" : "max"}}, done);
  sys("wins", Json(), mine([this, what, linux, done](const std::string &why, const Json &r) {
    if (!why.empty()) return done(why, Json());
    const Json *w = with(r["windows"], "wid", r["front"]);
    const double id = linux && w ? (*w)["wid"].num() : 0; // Mac, Windows: 0 is the one in front
    const Json ds = d_.sys_.displays();
    if (ds.list().empty()) return done("No display", Json());
    const Json *here = w ? displayOf(ds, *w) : nullptr;
    if (!here) here = mainOf(ds);
    const Rect d = rect(*here), from = w ? rect(*w) : Rect{};
    if (what == "nextdisplay") {
      const size_t n = ds.list().size();
      if (n < 2 || !w) return done(n < 2 ? "Only one display here" : "No window in front", Json());
      const Rect to = rect(ds.at((size_t(here - &ds.at(0)) + 1) % n));
      return sys("frame", frame(id, {to.x + (from.x - d.x) / d.w * to.w, to.y + (from.y - d.y) / d.h * to.h, std::min(from.w, to.w), std::min(from.h, to.h)}), done);
    }
    if (what == "center") {
      const double ww = w ? std::min(from.w, d.w) : d.w * 0.6, hh = w ? std::min(from.h, d.h) : d.h * 0.7;
      return sys("frame", frame(id, {d.x + (d.w - ww) / 2, d.y + (d.h - hh) / 2, ww, hh}), done);
    }
    const auto z = kSnap.find(what);
    if (z == kSnap.end()) return done("Not a window action", Json());
    sys("frame", frame(id, zoneRect(*here, z->second)), done);
  }));
}

// The window space: running apps with their windows, and the displays. One answer at a time: asked again while one is being
// put together, that one goes out. On Bluetooth no app icons: 60 of them every 4 s filled the link until it closed.
void Deck::wins() {
  if (winsBusy_) return;
  winsBusy_ = true;
  board(!ble(), mine([this](const std::string &why, const Json &b) {
    Json m{{"t", "deck.wins"}};
    const Json o = why.empty() ? b : Json{{"apps", Json::List{}}, {"displays", Json::List{}}, {"front", 0}, {"why", why}};
    for (const auto &[k, v] : o.map()) m.set(k, v);
    winsBusy_ = false;
    send(std::move(m));
  }));
}

// The running apps with their windows, each with its place on its display, and the displays.
void Deck::board(bool pictures, Reply done) {
  const auto all = std::make_shared<All>(2, mine([this, pictures, done](const std::string &why, std::vector<Json> &r) {
    if (!why.empty()) return done(why, Json());
    const auto now = std::make_shared<const std::vector<Json>>(r);
    const Json ds = d_.sys_.displays();
    const auto build = mine([this, now, ds, done](const Json &icons, const Json &list) {
      const Json &w = (*now)[0], &vd = (*now)[1];
      const Json::List &away = vd["windows"].list();
      std::map<std::string, Json> names; // Linux: an app's name from its desktop file, not its window class
      for (const Json &a : list.list()) for (const std::string &k : linuxKeys(a)) names.emplace(k, a["name"]);
      const auto nameOf = [&](const Json &x) {
        const auto n = names.find(appKey(x));
        return n != names.end() && js::truthy(n->second) ? n->second : appName(x);
      };
      const auto iconOf = [&](const Json &x) { // Windows: Chrome goes by its app id, its icon by its program
        const Json &a = icons[appKey(x)], &b = icons[x["exe"].s()];
        return js::truthy(a) ? a : js::truthy(b) ? b : Json("");
      };
      const auto place = [](const Json &display, const Json &x) { // fractions of it, for the device's picture
        const Rect d = rect(display), a = rect(x);
        const auto r3 = [](double v) { return std::floor(std::max(-1.0, std::min(2.0, v)) * 1000 + 0.5) / 1000; };
        return Json::List{r3((a.x - d.x) / d.w), r3((a.y - d.y) / d.h), r3(a.w / d.w), r3(a.h / d.h)};
      };
      Json::List apps, known, desks, displays;
      std::map<std::string, size_t> have;
      std::set<std::string> knows;
      const auto app = [&](const Json &x, bool min) -> Json & {
        const std::string key = appKey(x);
        const auto [i, fresh] = have.emplace(key, apps.size());
        if (fresh) {
          apps.push_back(Json{{"key", key}, {"name", nameOf(x)}, {"icon", iconOf(x)}, {"windows", Json::List{}}});
          if (min) apps.back().set("min", true);
        }
        return apps[i->second].ref("windows");
      };
      for (const Json &x : w["windows"].list()) {
        const Json *d = displayOf(ds, x);
        Json o{{"wid", x["wid"]}, {"title", cut(x["title"], 120)}, {"display", d ? (*d)["id"] : Json("")}};
        if (d) o.set("f", place(*d, x));
        app(x, false).push(std::move(o));
      }
      // Minimized windows: listed with their app, marked; an app with only those is marked too.
      for (const Json &x : w["minimized"].list()) app(x, true).push(Json{{"wid", x["wid"]}, {"title", cut(x["title"], 120)}, {"display", ""}, {"min", true}});
      // The virtual desktops with their windows; an app only on another one: its name and icon with the known ones.
      for (const Json &d : vd["desks"].list()) {
        if (desks.size() == 30) break;
        Json o{{"id", d["id"]}, {"name", d["name"]}};
        if (js::truthy(d["on"])) o.set("on", true);
        if (js::truthy(d["display"])) o.set("display", d["display"]);
        Json::List on;
        for (const Json &x : away) {
          if (on.size() == 20) break;
          if (js::str(x["desk"]) != js::str(d["id"])) continue;
          const std::string key = appKey(x);
          if (!have.count(key) && knows.insert(key).second) known.push_back(Json{{"key", key}, {"name", nameOf(x)}, {"icon", iconOf(x)}});
          Json one{{"wid", x["wid"]}, {"key", key}, {"title", cut(x["title"], 120)}};
          if (const Json *at = displayOf(ds, x)) one.set("display", (*at)["id"]), one.set("f", place(*at, x));
          on.push_back(std::move(one));
        }
        o.set("windows", std::move(on));
        desks.push_back(std::move(o));
      }
      // The saved sets' apps that aren't running: their names and icons for the shelf.
      const Json saved = sets();
      for (const Json &s : saved.list()) for (const Json &it : s["items"].list()) {
        const std::string &key = it["key"].s();
        if (!have.count(key) && knows.insert(key).second) known.push_back(Json{{"key", key}, {"name", it["name"]}, {"icon", js::truthy(icons[key]) ? icons[key] : Json("")}});
      }
      if (apps.size() > 60) apps.resize(60);
      if (known.size() > 60) known.resize(60);
      for (const Json &d : ds.list()) displays.push_back(Json{{"id", d["id"]}, {"name", d["name"]}, {"main", d["main"]}, {"w", d["w"]}, {"h", d["h"]}});
      Json o{{"apps", std::move(apps)}, {"known", std::move(known)}, {"displays", std::move(displays)}, {"front", w["front"]}};
      if (!desks.empty()) o.set("desks", std::move(desks)), o.set("deskCan", vd["can"]);
      done("", o);
    });
    const auto then = mine([this, build](const std::string &bad, const Json &icons) {
      if (d_.on_.platform != "linux") return build(bad.empty() ? icons : Json(), Json());
      sys("apps", Json(), mine([build, icons = bad.empty() ? icons : Json()](const std::string &no, const Json &l) { build(icons, no.empty() ? l : Json()); }));
    });
    if (!pictures) return then("", Json());
    Json::List every;
    for (const Json *l : {&r[0]["windows"], &r[0]["minimized"], &r[1]["windows"]}) for (const Json &x : l->list()) every.push_back(x);
    icons(every, then);
  }));
  sys("wins", Json(), All::one(all, 0));
  sys("desks", Json(), All::one(all, 1, true)); // an older helper: none
}

// App icons by the key board() groups windows by (Mac: the bundle; Windows: the program's path): {key: icon}.
void Deck::icons(const Json &all, Reply done) {
  const std::string &os = d_.on_.platform;
  if (os != "win") return sys("apps", Json(), mine([os, done](const std::string &why, const Json &l) {
    Json m = none();
    if (why.empty()) for (const Json &a : l.list()) if (js::truthy(a["icon"])) {
      if (os == "mac") m.set(js::str(a["id"]), a["icon"]);
      else for (const std::string &k : linuxKeys(a)) if (!m.has(k)) m.set(k, a["icon"]);
    }
    done(why, m);
  }));
  std::vector<std::string> exes;
  const auto add = [&](const std::string &e) { if (!e.empty() && exes.size() < 50 && std::find(exes.begin(), exes.end(), e) == exes.end()) exes.push_back(e); };
  for (const Json &w : all.list()) add(w["exe"].s());
  const Json saved = sets();
  for (const Json &s : saved.list()) for (const Json &it : s["items"].list()) if (const std::string &k = it["key"].s(); k.size() >= 4 && lower(k.substr(k.size() - 4)) == ".exe") add(k);
  Json::List paths(exes.begin(), exes.end());
  d_.on_.request("icons", Json{{"size", 64}, {"paths", std::move(paths)}}, mine([exes, done](const std::string &why, const Json &r) {
    Json m = none();
    if (why.empty()) for (size_t k = 0; k < exes.size(); k++) if (js::truthy(r["icons"].at(k))) m.set(exes[k], r["icons"].at(k));
    done("", m);
  }));
}

Json Deck::sets() {
  Json::List o;
  const Json l = d_.layout();
  for (const Json &s : l["spaces"].list()) if (s["kind"].is("windows")) for (const Json &x : s["sets"].list()) o.push_back(x);
  return o;
}

// A window into a zone, onto a display or a virtual desktop, or one of its own buttons.
void Deck::place(const Json &m) {
  const Reply end = mine([this](const std::string &why, const Json &) { done("place", why, why.empty()); });
  if (!js::truthy(d_.sys_.caps()["windows"])) return end(kNotHere, Json());
  const double wid = deck::numberOf(m, "wid");
  if (m.has("desk")) {
    const Json id = js::str(m["desk"]);
    return wid > 0 ? sys("deskMove", Json{{"wid", wid}, {"id", id}}, end) : sys("deskGo", Json{{"id", id}}, end);
  }
  sys("wins", Json(), mine([this, m, wid, end](const std::string &why, const Json &r) {
    if (!why.empty()) return end(why, Json());
    const Json *shown = with(r["windows"], "wid", wid), *min = with(r["minimized"], "wid", wid), *w = shown ? shown : min;
    const bool mac = d_.on_.platform == "mac";
    const Json ds = d_.sys_.displays();
    // Its own buttons: closed, minimized, the whole display (Windows: maximized), full screen (Mac).
    if (m.has("op")) {
      const std::string op = js::str(m["op"]);
      if (op != "close" && op != "min" && op != "max" && op != "full") return end("Not a window action", Json());
      if (!w) return end("That window is gone", Json());
      if (op == "close" || op == "min" || (op == "full" && mac)) return sys("winOp", Json{{"wid", wid}, {"op", op}}, end);
      if (d_.on_.platform == "win") return sys("winOp", Json{{"wid", wid}, {"op", "max"}}, end);
      const Json *to = min ? nullptr : displayOf(ds, *w);
      if (!to) to = mainOf(ds);
      return to ? sys("frame", frame(wid, zoneRect(*to, {0, 0, 12, 12})), end) : end("No display", Json());
    }
    // A minimized window brought back as it was (or straight into a zone, below).
    if (min && (js::truthy(m["restore"]) || !js::truthy(m["zone"]))) return sys("winOp", Json{{"wid", wid}, {"op", "restore"}}, end);
    if (!w) return end("That window is gone", Json());
    const Json *from = displayOf(ds, *w), *to = m.has("display") ? with(ds, "id", js::str(m["display"])) : nullptr;
    if (!to) to = from ? from : ds.list().empty() ? nullptr : &ds.at(0);
    if (!to) return end("No display", Json());
    if (js::truthy(m["zone"]) && m["zone"].kind() >= Json::Array) return sys("frame", frame(wid, zoneRect(*to, zoneOf(m["zone"]))), end);
    // Onto that display, where it was on its own (relative), as big as it fits.
    const Rect f = rect(from ? *from : *to), t = rect(*to), a = rect(*w);
    const double ww = std::min(a.w, t.w), hh = std::min(a.h, t.h);
    sys("frame", frame(wid, {t.x + std::min((a.x - f.x) / f.w * t.w, t.w - ww), t.y + std::min((a.y - f.y) / f.h * t.h, t.h - hh), ww, hh}), end);
  }));
}

// Apps side by side: each item's window (the one asked for, else the app's first one not used yet) into its zone of the
// display. An app with no window is opened, and placed once one shows.
struct Deck::Arrange {
  struct Item {
    std::string key;
    double wid;
    Rect zone;
    double window = 0; // the one it got
    bool missing = false, skip = false;
  };
  std::vector<Item> items;
  std::set<double> used;
  std::vector<std::string> failed;
  Json to;
  Reply end;

  void pick(const Json &r) {
    // Minimized windows count too (placing one brings it back), after the ones showing.
    std::vector<const Json *> l;
    for (const char *k : {"windows", "minimized"}) for (const Json &w : r[k].list()) l.push_back(&w);
    for (Item &it : items) {
      if (it.window || it.skip) continue;
      const auto find = [&](auto ok) {
        for (const Json *w : l) if (const double id = (*w)["wid"].num(); id && !used.count(id) && ok(*w, id)) return id;
        return 0.0;
      };
      double id = it.wid ? find([&](const Json &, double x) { return x == it.wid; }) : 0;
      if (!id && !it.key.empty()) id = find([&](const Json &w, double) { return appKey(w) == it.key; });
      if (id) used.insert(id), it.window = id;
    }
  }
  bool waits() const { return std::any_of(items.begin(), items.end(), [](const Item &it) { return it.missing && !it.skip && !it.window; }); }
};
void Deck::arrange(const Json &m) {
  const auto a = std::make_shared<Arrange>();
  a->end = mine([this](const std::string &why, const Json &ok) { done("arrange", why, ok.yes()); });
  if (!js::truthy(d_.sys_.caps()["windows"])) return a->end(kNotHere, Json());
  size_t n = 0;
  for (const Json &it : m["items"].list()) {
    if (n++ == 6) break;
    const double wid = deck::numberOf(it, "wid");
    if (js::truthy(it["zone"])) a->items.push_back({cut(it["key"], 300), std::isnan(wid) ? 0 : wid, zoneOf(it["zone"])});
  }
  if (a->items.empty()) return a->end("No apps to arrange", Json());
  const Json ds = d_.sys_.displays(), *to = with(ds, "id", word(m["display"]));
  if (!to) to = mainOf(ds);
  if (!to) return a->end("No display", Json());
  a->to = *to;
  sys("wins", Json(), mine([this, a](const std::string &why, const Json &r) {
    if (!why.empty()) return a->end(why, Json());
    a->pick(r);
    for (auto &it : a->items) it.missing = !it.window;
    open(a, 0);
  }));
}
// Not running: opened (only apps this computer lists), one after the other, then waited for.
void Deck::open(std::shared_ptr<Arrange> a, size_t n) {
  while (n < a->items.size() && !a->items[n].missing) n++;
  if (n == a->items.size()) return look(a, 0);
  launch(a->items[n].key, mine([this, a, n](const std::string &why, const Json &) {
    if (!why.empty()) a->failed.push_back(why), a->items[n].skip = true;
    open(a, n + 1);
  }));
}
void Deck::look(std::shared_ptr<Arrange> a, int again) {
  if (!a->waits() || again == 30) return put(a, a->items.size()); // last first: the first item ends up in front
  d_.on_.after(kArrangeWait, mine([this, a, again] {
    sys("wins", Json(), mine([this, a, again](const std::string &why, const Json &r) {
      if (!why.empty()) return a->end(why, Json());
      a->pick(r);
      look(a, again + 1);
    }));
  }));
}
void Deck::put(std::shared_ptr<Arrange> a, size_t left) {
  while (left && !a->items[left - 1].window) left--;
  if (left) return sys("frame", frame(a->items[left - 1].window, zoneRect(a->to, a->items[left - 1].zone)), mine([this, a, left](const std::string &why, const Json &) {
    if (!why.empty()) a->failed.push_back(why);
    put(a, left - 1);
  }));
  const std::string bad = a->failed.empty() ? "" : a->failed[0];
  if (a->used.empty()) return a->end(bad.empty() ? "The apps didn’t open a window" : bad, Json());
  a->end(!bad.empty() ? bad : a->waits() ? "Some apps didn’t open a window in time" : "", true);
}

// An app by the key deck.wins groups it by: only one this computer lists as an app, opened as the Start menu or the Dock
// opens it.
void Deck::launch(const std::string &key, Reply done) {
  sys("apps", Json(), mine([this, key, done](const std::string &why, const Json &l) {
    const Json apps = why.empty() ? l : Json();
    const auto open = [&](const Json &id) { sys("openApp", Json{{"id", id}}, done); };
    const std::string &os = d_.on_.platform, k = lower(key);
    if (os == "mac") return with(apps, "id", key) ? open(key) : done("That app isn’t on this Mac", Json());
    if (os == "linux") {
      for (const Json &a : apps.list()) for (const std::string &x : linuxKeys(a)) if (x == k) return open(a["id"]);
      return done("That app isn’t on this computer", Json());
    }
    for (const Json &a : apps.list()) if (lower(a["id"].s()) == k) return open(a["id"]);
    // A Start menu id is a known folder's GUID and the path under it: matched by the path's end.
    for (const Json &a : apps.list()) {
      std::string tail = lower(a["id"].s());
      if (const size_t e = tail.find('}'); tail[0] == '{' && e != std::string::npos && e > 1 && tail.find_first_not_of("0123456789abcdef-", 1) == e) tail.erase(0, e + 1);
      if (ends(tail, ".exe") && tail.size() > 4 && ends(k, tail)) return open(a["id"]);
    }
    done("Open it on the PC once from the Start menu", Json());
  }));
}

} // namespace td
