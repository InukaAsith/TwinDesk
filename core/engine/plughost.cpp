// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plughost.h"
#include "places.h"

namespace td::plug {

namespace {

constexpr int64_t kHour = 60 * 60 * 1000, kQuiet = 30 * 1000; // after a no, before it may ask again
constexpr int kEndMs = 4000; // for its script to finish; then it's ended
constexpr int kDrawMs = 3000; // for its script to draw: one that hangs doesn't keep the window waiting
constexpr size_t kLine = 64 * 1024 * 1024; // what a script may say at once

Json object() { return Json(std::initializer_list<std::pair<std::string, Json>>{}); }
bool fits(const Json &m) { return m.text().size() <= kMaxMsg; }
std::vector<std::string> asking(const Json &m) { // the capabilities of it the person allows first
  std::vector<std::string> o;
  for (const char *k : {"needs", "wants"}) for (const Json &c : m[k].list()) if (const Cap *x = cap(c.s()); x && x->ask) o.push_back(c.s());
  return o;
}
bool asksFirst(const Json &m, const std::string &c) {
  const auto l = asking(m);
  return std::find(l.begin(), l.end(), c) != l.end();
}

bool phoneLike(const std::string &os) { return os == "android" || os == "ios" || os == "web"; }
bool usesApp(const Json &m) { // some of what plugnode/host.inc gives
  for (const char *k : {"needs", "wants"}) for (const Json &c : m[k].list())
    for (const char *x : {"actions", "events", "phone", "control", "computer", "confirm", "shortcuts", "window", "phonewindow", "crossing", "flick", "screen", "input", "trackpad"}) if (c.is(x)) return true;
  return false;
}

} // namespace

PluginHost::PluginHost(Loop &loop, Hooks h) : loop_(loop), h_(std::move(h)) {}
PluginHost::~PluginHost() {
  for (auto &l : live_) {
    loop_.cancel(l.second->ends);
    for (auto &g : l.second->guards) loop_.cancel(g.second.timer);
  }
  for (auto &a : asks_) loop_.cancel(a.second.timer);
  for (auto &e : ending_) loop_.cancel(e.second->timer);
}

PluginHost::LivePtr PluginHost::live(const std::string &id) const {
  const auto x = live_.find(id);
  return x == live_.end() ? nullptr : x->second;
}

// ---- the other computers ----

std::vector<PluginHost::Device> PluginHost::here(bool web) const {
  auto o = h_.devices();
  if (!web) o.erase(std::remove_if(o.begin(), o.end(), [](const Device &d) { return d.web; }), o.end());
  return o;
}
void PluginHost::up(const std::string &id) { sayHi(id), tellPhones(id), changed(); }
void PluginHost::down(const std::string &id) {
  peers_.erase(id), takers_.erase(id), held_.erase(id), told_.erase(id);
  for (auto a = asks_.begin(); a != asks_.end();) {
    if (a->second.to != id) {
      ++a;
      continue;
    }
    loop_.cancel(a->second.timer);
    if (const auto l = live(a->second.plugin)) l->child->say(Json{{"t", "a"}, {"q", a->second.q}, {"e", "disconnected"}});
    a = asks_.erase(a);
  }
  changed();
}
void PluginHost::message(const Json &m, const std::string &from) {
  if (m["t"].is("plugin.hi")) hi(m, from);
  else if (m["t"].is("plugin")) msg(m, from);
  else if (m["t"].is("plugin.ph")) phoneMsg(m, from);
  else if (const std::string &t = m["t"].s(); wants(t)) event("msg:" + t, Json::List{m, from});
}
void PluginHost::event(const std::string &name, const Json &v, const std::string &id) {
  const auto w = watched_.find(name);
  if (w == watched_.end()) return;
  for (const auto &who : std::set<std::string>(w->second)) if (const auto l = live(who); l && (id.empty() || id == who)) l->child->say(Json{{"t", "ev"}, {"n", name}, {"v", v}});
}
void PluginHost::watch(const LivePtr &l, const std::string &name, bool on) {
  if (on ? !l->watches.insert(name).second : !l->watches.erase(name)) return;
  auto &who = watched_[name];
  const bool had = !who.empty();
  on ? void(who.insert(l->id)) : void(who.erase(l->id));
  const bool has = !who.empty();
  if (!has) watched_.erase(name);
  if (had != has && name.compare(0, 4, "msg:")) h_.watch(name, has);
}
void PluginHost::over(const LivePtr &l) {
  for (const auto &n : std::set<std::string>(l->watches)) watch(l, n, false);
  for (auto h = held_.begin(); h != held_.end();) {
    const bool last = h->second.erase(l->id) && h->second.empty();
    if (last) h_.send(h->first, Json{{"t", "hub.policy"}, {"calls", false}, {"messages", false}, {"media", false}, {"files", false}, {"bt", false}});
    h = h->second.empty() ? held_.erase(h) : std::next(h);
  }
  h_.ended(l->id);
}
const Json &PluginHost::manifestOf(const std::string &id) const {
  static const Json none;
  const auto l = live(id);
  return l ? l->m : none; // its entry has it as long
}
void PluginHost::stream(const std::string &id, const Json &what, const Reply &r) {
  const auto l = live(id);
  if (!l) return r(true, Json());
  Json m = what;
  m.set("t", "stream");
  ask(l, std::move(m), r);
}

void PluginHost::sayHi(const std::string &to) {
  Json pl = object();
  for (const auto &id : order_) if (const auto l = live(id); l && has(*l, "peer")) pl.set(id, l->m["version"]);
  const std::string key = pl.text();
  if (to.empty() ? key == said_ : key == "{}") return; // other computers never hear of plugins that don't talk
  if (to.empty()) said_ = key;
  const Json m{{"t", "plugin.hi"}, {"v", kApi}, {"pl", pl}, {"fl", 1}};
  if (!to.empty()) return void(h_.send(to, m));
  for (const auto &d : here()) h_.send(d.id, m);
}
void PluginHost::hi(const Json &m, const std::string &from) {
  if (m["pl"].kind() != Json::Object) return;
  const bool known = peers_.count(from);
  Json pl = object();
  size_t n = 0;
  for (const auto &[id, v] : m["pl"].map()) if (n++ < 200 && isId(id) && v.kind() == Json::String) pl.set(id, js::cut(v.s(), 40));
  peers_[from] = std::move(pl);
  m["fl"].kind() == Json::Number && m["fl"].num() == 1 ? void(takers_.insert(from)) : void(takers_.erase(from));
  if (!known) sayHi(from); // it may have started its plugins after we said ours
  changed();
}
void PluginHost::changed() {
  for (const auto &l : std::map(live_)) tell(l.second, true);
  h_.push("");
}
Json PluginHost::devices(const Live &l) const {
  Json o = Json::List{};
  for (const auto &d : here()) {
    const auto p = peers_.find(d.id);
    const std::string v = p == peers_.end() ? "" : p->second[l.id].s();
    o.push(Json{{"id", d.id}, {"name", d.name}, {"os", d.os}, {"has", !v.empty()}, {"files", !v.empty() && takers_.count(d.id)}, {"version", v}, {"ble", d.ble}});
  }
  return o;
}
Json PluginHost::refusedOf(const std::string &id) const {
  Json o = Json::List{};
  const Json all = h_.access(id);
  for (const auto &a : all.map()) if (!mayUse(id, a.first)) o.push(a.first);
  return o;
}
void PluginHost::tell(const LivePtr &l, bool peers) {
  Json m{{"t", "is"}, {"devices", devices(*l)}, {"no", refusedOf(l->id)}, {"changed", peers}};
  if (l->phones) m.set("everyone", everyone());
  l->child->say(m);
}
Json PluginHost::everyone() const {
  Json o = Json::List{};
  for (const auto &d : here(true)) o.push(Json{{"id", d.id}, {"name", d.name}, {"os", d.os}, {"ble", d.ble}});
  return o;
}

// ---- its pages on phones ---- (shared/plugin-phone.js; what isn't about all plugins at once is in the script's program)

// The phones hear what there is for them; one that had nothing and gets nothing isn't told.
void PluginHost::tellPhones(const std::string &only) {
  if (told_.empty() && std::none_of(live_.begin(), live_.end(), [](const auto &l) { return l.second->phones; })) return;
  for (const auto &d : here(true)) {
    if (!phoneLike(d.os) || (!only.empty() && d.id != only)) continue;
    Json pages = Json::List{}, scenes = Json::List{};
    std::string key;
    const auto add = [&](const char *kind, Json &to) {
      for (const auto &id : order_) {
        const auto l = live(id);
        if (!l || !l->pages.has(kind) || !mayUse(id, d.id)) continue;
        const Json &p = l->pages[kind];
        key += (key.empty() ? "" : ",") + id + ":" + p["ver"].s() + (p.has("look") ? ":" + p["look"].text() : "");
        to.push(p);
      }
    };
    add("page", pages), add("scene", scenes);
    const auto had = told_.find(d.id);
    if ((had == told_.end() ? "" : had->second) == key && (only.empty() || key.empty())) continue;
    Json m{{"t", "plugin.ph"}, {"k", "pages"}, {"pages", std::move(pages)}};
    if (!scenes.list().empty()) m.set("scenes", std::move(scenes));
    if (h_.send(d.id, m)) told_[d.id] = key;
  }
}
PluginHost::PhoneFile PluginHost::phoneFile(const std::string &id, const std::string &dev, const std::string &name) const {
  const auto e = live_.find(id);
  if (e == live_.end() || !mayUse(id, dev)) return {};
  const auto all = here(true);
  if (std::none_of(all.begin(), all.end(), [&](const Device &d) { return d.id == dev && phoneLike(d.os); })) return {};
  const Json &p = e->second->pages[e->second->pages.has("page") ? "page" : "scene"];
  for (const Json &f : p["files"].list()) if (f.list().size() && f.list()[0].is(name.c_str())) return {h_.dir + "/" + id + "/" + name, p["html"].is(name.c_str())};
  return {};
}
void PluginHost::phoneMsg(const Json &m, const std::string &from) {
  if (!paged_ || m["p"].kind() != Json::String) return;
  const auto all = here(true);
  if (std::none_of(all.begin(), all.end(), [&](const Device &d) { return d.id == from && phoneLike(d.os); })) return;
  if (const auto l = live(m["p"].s()); l && l->phones) return l->child->say(Json{{"t", "page"}, {"m", m}, {"from", from}});
  if (m["q"].kind() == Json::Number) h_.send(from, Json{{"t", "plugin.ph"}, {"k", "a"}, {"q", m["q"]}, {"e", "off"}});
}

void PluginHost::msg(const Json &m, const std::string &from) {
  if (m["p"].kind() != Json::String) return;
  const std::string &p = m["p"].s();
  if (m["f"].kind() == Json::String) { // of a file on its way
    if (const auto l = live(p); l && has(*l, "peer")) l->child->say(Json{{"t", "file"}, {"m", m}, {"from", from}});
    else if (m["f"].is("offer")) h_.send(from, Json{{"t", "plugin"}, {"p", p}, {"f", "no"}, {"i", m["i"]}, {"e", "not on there"}});
    return;
  }
  if (m.has("r")) {
    const auto a = m["r"].kind() == Json::Number ? asks_.find(m["r"].num()) : asks_.end();
    if (a == asks_.end() || a->second.to != from || a->second.plugin != p) return;
    const double q = a->second.q;
    loop_.cancel(a->second.timer);
    asks_.erase(a);
    if (const auto l = live(p)) l->child->say(js::truthy(m["e"]) ? Json{{"t", "a"}, {"q", q}, {"e", js::cut(js::str(m["e"]), 300)}} : Json{{"t", "a"}, {"q", q}, {"v", m["d"]}});
    return;
  }
  const bool asked = m.has("q");
  const auto answer = [this, asked, from, p, q = m["q"]](const char *k, const Json &x) {
    if (asked) h_.send(from, Json{{"t", "plugin"}, {"p", p}, {"r", q}, {k, x}});
  };
  const auto l = live(p);
  if (!l || !l->takes.count(m["op"].s())) return answer("e", "not on there");
  if (!mayUse(p, from)) return refuse(*l, from), answer("e", "not allowed");
  ask(l, Json{{"t", "peer"}, {"op", m["op"]}, {"d", m["d"]}, {"from", from}}, [this, answer, p, from, w = std::weak_ptr<Live>(l)](bool ok, const Json &v) {
    const auto l = w.lock();
    if (!l || live(p) != l || !mayUse(p, from)) return answer("e", "not allowed"); // taken back meanwhile
    if (!ok) return answer("e", v);
    fits(Json{{"d", v}}) ? answer("d", v) : answer("e", "answer too large");
  });
}

// ---- running ----

void PluginHost::run(const std::string &id, std::function<void(const std::string &)> started) {
  stop(id);
  errors_.erase(id);
  if (const auto e = ending_.find(id); e != ending_.end()) { // the one before it first ends
    e->second->gone.push_back([this, id, started] {
      if (!live(id)) run(id, started);
    });
    return;
  }
  const std::string dir = places::join(h_.dir, id);
  const auto no = [&](const std::string &e) {
    h_.log("[plugins] " + id + ": " + e);
    errors_[id] = js::cut(e, 300);
    if (started) started(errors_[id]);
    h_.push(id);
  };
  Json raw;
  if (!isId(id) || !Json::parse(js::utf8(places::read(places::join(dir, "twindesk-plugin.json"))), raw)) return no("its twindesk-plugin.json can’t be read");
  const Checked c = manifest(raw);
  if (!c) return no(c.why);
  if (!c.m["id"].is(id)) return no("its folder and its id differ");
  if (const std::string why = fit(c.m, h_.system, h_.version); !why.empty()) return no(why);
  for (const Json &x : c.m["needs"].list()) if (std::find(h_.gives.begin(), h_.gives.end(), x.s()) == h_.gives.end()) return no(std::string("It needs this, which TwinDesk 4 doesn’t have for plugins yet: ") + cap(x.s())->label);

  const auto l = std::make_shared<Live>();
  l->id = id, l->m = c.m, l->started = std::move(started);
  live_[id] = l, order_.push_back(id);
  const std::weak_ptr<Live> w = l;
  l->child = std::make_unique<Child>(loop_, h_.command, [this, w](const Json &m) {
    if (const auto l = w.lock()) heard(l, m);
  }, [this, id, w] {
    if (const auto l = w.lock(); l && live(id) == l) fail(l, "It stopped by itself", "its program ended"); // what it had goes now, its program won't say when
    if (const auto e = ending_.find(id); e != ending_.end()) {
      const auto was = e->second;
      loop_.cancel(was->timer);
      ending_.erase(e);
      over(was->live);
      loop_.post([was] {}); // not in its own call
      for (const auto &fn : was->gone) fn();
    }
  }, kLine);
  Json m = h_.here(), gives = Json::List{}, secrets = h_.secrets(id);
  for (const auto &g : h_.gives) gives.push(g);
  m.set("t", "start"), m.set("id", id), m.set("m", c.m), m.set("dir", dir), m.set("data", places::join(h_.data, id));
  m.set("system", Json{{"os", h_.system}, {"arch", h_.arch}, {"mesh", h_.mesh}, {"version", h_.version}, {"api", kApi}});
  m.set("settings", settings(c.m, h_.settings(id))), m.set("secrets", secrets.kind() == Json::Object ? secrets : object());
  l->phones = js::truthy(c.m["phone"]);
  if (l->phones) paged_ = true, m.set("everyone", everyone());
  m.set("devices", devices(*l)), m.set("no", refusedOf(id)), m.set("gives", std::move(gives));
  l->child->say(m);
  ends(l);
  for (const auto &x : asking(l->m)) guardEnds(l, x);
}

void PluginHost::fail(const LivePtr &l, const std::string &e, const std::string &why) {
  const auto started = std::exchange(l->started, nullptr);
  h_.log("[plugins] " + l->id + ": " + why);
  stop(l->id);
  errors_[l->id] = js::cut(e, 300);
  if (started) started(errors_[l->id]);
  h_.push(l->id);
}

void PluginHost::stop(const std::string &id, std::function<void()> gone) {
  const auto l = live(id);
  if (!l) {
    if (const auto e = ending_.find(id); gone && e != ending_.end()) e->second->gone.push_back(std::move(gone));
    else if (gone) loop_.post(std::move(gone));
    return;
  }
  live_.erase(id);
  order_.erase(std::remove(order_.begin(), order_.end(), id), order_.end());
  loop_.cancel(l->ends);
  for (auto &g : l->guards) {
    loop_.cancel(g.second.timer);
    if (g.second.back) g.second.back();
    for (const auto &fn : std::exchange(g.second.after, {})) fn(false, false);
  }
  for (auto a = asks_.begin(); a != asks_.end();) a->second.plugin == id ? (loop_.cancel(a->second.timer), a = asks_.erase(a)) : ++a;
  for (const auto &w : std::exchange(l->waits, {})) w.second(false, "plugin stopped");
  h_.stopped(id);
  const auto e = std::make_shared<Ending>();
  e->live = l;
  if (gone) e->gone.push_back(std::move(gone));
  l->child->say(Json{{"t", "stop"}});
  if (const auto had = ending_.find(id); had != ending_.end()) e->gone.insert(e->gone.end(), had->second->gone.begin(), had->second->gone.end()), loop_.cancel(had->second->timer);
  ending_[id] = e;
  e->timer = loop_.after(kEndMs, [this, id, w = std::weak_ptr<Ending>(e)] {
    const auto e = w.lock();
    if (!e) return;
    h_.log("[plugins] " + id + ": ended, it didn’t stop");
    if (const auto x = ending_.find(id); x != ending_.end() && x->second == e) ending_.erase(x);
    e->live->child.reset();
    over(e->live);
    for (const auto &fn : e->gone) fn();
  });
  sayHi();
  if (l->phones) tellPhones();
  h_.log("[plugins] " + id + " off");
}
void PluginHost::stopAll(std::function<void()> gone) {
  for (const auto &id : std::vector<std::string>(order_)) stop(id);
  if (!gone) return;
  if (ending_.empty()) return loop_.post(std::move(gone));
  const auto left = std::make_shared<size_t>(ending_.size());
  for (const auto &e : ending_) e.second->gone.push_back([left, gone] {
    if (!--*left) gone();
  });
}

void PluginHost::ask(const LivePtr &l, Json m, Reply r, int ms) {
  const double q = ++seq_;
  if (ms) loop_.after(ms, [q, w = std::weak_ptr<Live>(l)] {
    const auto l = w.lock();
    if (!l || !l->waits.count(q)) return;
    const Reply r = std::move(l->waits[q]);
    l->waits.erase(q), r(false, "no answer");
  });
  m.set("q", q);
  l->waits[q] = std::move(r);
  l->child->say(m);
}

void PluginHost::heard(const LivePtr &l, const Json &m) {
  const std::string &t = m["t"].s(), &id = l->id;
  if (t == "log") return h_.log("[plugin " + id + "] " + m["text"].s()); // also as it ends
  const auto back = [w = std::weak_ptr<Live>(l), q = m["q"], as = m["now"].yes() ? "now" : "a"](bool ok, const Json &v) {
    const auto l = w.lock();
    if (l && l->child) l->child->say(Json{{"t", as}, {"q", q}, {ok ? "v" : "e", v}});
  };
  if (t == "app") return app(l, m, m.has("q") ? Reply(back) : Reply([](bool, const Json &) {})); // also what it undoes as it ends
  if (live(id) != l) return;
  if (t == "a") {
    const auto w = l->waits.find(m["q"].num());
    if (w == l->waits.end()) return;
    const Reply r = std::move(w->second);
    l->waits.erase(w);
    return m.has("e") ? r(false, m["e"]) : r(true, m["v"]);
  }
  if (t == "on") {
    h_.log("[plugins] " + id + " " + l->m["version"].s() + " on");
    sayHi();
    if (const auto fn = std::exchange(l->started, nullptr)) fn("");
    return h_.push(id);
  }
  if (t == "failed") return fail(l, m["e"].s(), m["why"].s());
  if (t == "op") return l->ops.insert(m["op"].s()), void();
  if (t == "takes") return l->takes.insert(m["op"].s()), void();
  if (t == "draws") return l->draws.insert(m["k"].s()), h_.push(id);
  if (t == "changed") return h_.refreshed(id), h_.push(id);
  if (t == "save") return h_.saveSettings(id, settings(l->m, m["v"])), h_.push(id);
  if (t == "secret") return h_.saveSecret(id, m["k"].s(), m["v"].s());
  if (t == "send" || t == "ask") {
    if (!has(*l, "peer") || !isOp(m["op"].s())) return;
    Json x{{"t", "plugin"}, {"p", id}, {"op", m["op"]}, {"d", m["d"]}};
    if (!fits(x)) return;
    if (t == "send") {
      for (const Json &to : m["to"].list()) h_.send(to.s(), x);
      return;
    }
    const double q = ++seq_;
    const std::string &to = m["to"].s();
    x.set("q", q);
    if (!h_.send(to, x)) return back(false, "not connected");
    asks_[q] = {to, id, m["q"].num(), loop_.after(m["ms"].i(10000), [this, q, back] { asks_.erase(q), back(false, "no answer"); })};
    return;
  }
  if (t == "do") {
    // Only what it asked for.
    static const std::map<std::string, std::string> needs = {{"notify", "notify"}, {"openPage", "notify"}, {"open", "open"}, {"pick", "files"}, {"clipRead", "clipboard"}, {"clipWrite", "clipboard"}};
    const auto n = needs.find(m["do"].s());
    if (n == needs.end() || !has(*l, n->second)) return back(false, "not allowed");
    h_.act(id, m, m.has("q") ? Reply(back) : Reply([](bool, const Json &) {}));
  }
}

// What today's code asks of the app (plugnode/host.inc). Some of it is the host's own.
void PluginHost::app(const LivePtr &l, const Json &m, const Reply &r) {
  const std::string &what = m["do"].s(), &id = l->id;
  const bool on = live(id) == l;
  if (what == "watch") {
    const std::string &n = m["n"].s();
    const bool msg = !n.compare(0, 4, "msg:"); // never those between plugins
    if (on && n.size() < 80 && n.compare(0, 10, "msg:plugin") && (!msg || usesApp(l->m))) watch(l, n, m["on"].yes());
    return r(true, true);
  }
  if (what == "file" || what == "page") {
    const std::string &to = m["to"].s();
    Json x = m["m"];
    const bool last = x["f"].is("no") || x["f"].is("halt") || x["k"].is("unask"); // as it ends, the others hear so
    if (x.kind() != Json::Object || (!on && !last)) return;
    if (what == "file" && has(*l, "peer") && x["f"].kind() == Json::String) x.set("t", "plugin"), x.set("p", id), h_.send(to, x);
    if (what == "page" && l->phones && !x["k"].is("pages") && (mayUse(id, to) || x["k"].is("a") || x["k"].is("unask"))) {
      x.set("t", "plugin.ph");
      if (!x["k"].is("a")) x.set("p", id);
      h_.send(to, x);
    }
    return;
  }
  if (what == "pages") { // null, {page} or {scene}
    Json x = m["x"];
    for (const char *k : {"page", "scene"}) if (x.has(k)) {
      Json p = x[k];
      p.set("p", id), x.set(k, std::move(p));
    }
    if (!on || (x.kind() != Json::Object && !l->phones)) return;
    const bool first = !l->phones;
    l->pages = std::move(x), l->phones = paged_ = true;
    if (first) tell(l, false);
    return tellPhones();
  }
  if (what == "refused") return refuse(*l, m["dev"].s());
  if (what == "quiet" || what == "awake") return h_.app(id, what, m, r); // while files are on their way
  if (what == "look" || what == "dark") return h_.app(id, what, m, r); // how TwinDesk looks, for its own page
  if (!usesApp(l->m)) return r(false, "not allowed");
  if (what == "guard") {
    const std::string &c = m["cap"].s();
    const bool asked = !still(id, c, false);
    return guard(id, c, js::cut(m["why"].s(), 200), m["all"].yes(), [r, asked](bool ok, bool once) { ok ? r(true, Json{{"asked", asked}, {"once", once}}) : r(false, "not allowed"); });
  }
  if (what == "still") return r(true, still(id, m["cap"].s(), m["once"].yes()));
  if (what == "granted") return r(true, granted(id, m["cap"].s()));
  if (what == "used") return used(id, m["cap"].s());
  if (what == "say") { // a message of TwinDesk's own, to a device
    if (const Json &x = m["m"]; x["t"].kind() == Json::String && x["t"].s().compare(0, 6, "plugin")) h_.send(m["to"].s(), x);
    return;
  }
  if (what == "policy") { // the phone sends its calls and messages here while one of them asks
    const std::string &to = m["to"].s();
    const Json &x = m["m"];
    if (!x["t"].is("hub.policy")) return;
    const bool yes = x["calls"].yes() || x["messages"].yes() || x["media"].yes() || x["files"].yes();
    auto &who = held_[to];
    const bool had = !who.empty();
    yes ? void(who.insert(id)) : void(who.erase(id));
    const bool has = !who.empty();
    if (!has) held_.erase(to);
    if (had != has) h_.send(to, x);
    return;
  }
  h_.app(id, what, m, r);
}

// ---- which computers may use it here ----

// An hour that would end later than in an hour (the clock was set back) is over.
bool PluginHost::mayUse(const std::string &id, const std::string &dev) const {
  const Json all = h_.access(id);
  if (!all.has(dev)) return true;
  const double until = all[dev]["until"].num(), now = double(loop_.now());
  return all[dev]["how"].is("hour") && until > now && until <= now + kHour;
}
void PluginHost::refuse(Live &l, const std::string &from) { // in the log, once
  if (l.refused.insert(from).second) h_.log("[plugins] " + l.id + ": " + from + " isn’t allowed to use it here");
}
bool PluginHost::allow(const std::string &id, const std::string &dev, const std::string &how) {
  const auto l = live(id);
  if (!l || !(has(*l, "peer") || l->m["phone"]) || (how != "always" && how != "hour" && how != "no")) return false;
  Json all = h_.access(id);
  if (all.kind() != Json::Object) all = object();
  const auto here = this->here(true);
  const auto d = std::find_if(here.begin(), here.end(), [&](const Device &x) { return x.id == dev; });
  const bool known = all.has(dev);
  if (!known && d == here.end()) return false;
  const bool had = mayUse(id, dev);
  if (how == "always") all.erase(dev);
  else {
    std::string name = d != here.end() && !d->name.empty() ? d->name : all[dev]["name"].s();
    all.set(dev, Json{{"how", how}, {"until", how == "hour" ? double(loop_.now() + kHour) : 0}, {"name", js::cut(name, 100)}});
  }
  h_.saveAccess(id, all);
  h_.log("[plugins] " + id + ": " + dev + (how == "always" ? " allowed" : how == "hour" ? " allowed for an hour" : " not allowed"));
  l->refused.erase(dev);
  tell(l, false);
  if (had && how == "no") revoked(l, dev);
  tellPhones();
  ends(l);
  h_.push("");
  return true;
}
void PluginHost::revoked(const LivePtr &l, const std::string &dev) { l->child->say(Json{{"t", "revoked"}, {"dev", dev}}); }

// The next hour to end: the plugin hears it then, not at that computer's next question.
void PluginHost::ends(const LivePtr &l) {
  loop_.cancel(std::exchange(l->ends, 0));
  std::vector<std::string> hours;
  double first = 0;
  const Json all = h_.access(l->id);
  for (const auto &[dev, a] : all.map()) if (a["how"].is("hour") && mayUse(l->id, dev)) first = hours.empty() ? a["until"].num() : std::min(first, a["until"].num()), hours.push_back(dev);
  if (hours.empty()) return;
  l->ends = loop_.after(int(std::max(50.0, first - double(loop_.now()) + 5)), [this, w = std::weak_ptr<Live>(l), hours] {
    const auto l = w.lock();
    if (!l || live(l->id) != l) return;
    l->ends = 0;
    bool over = false;
    for (const auto &dev : hours) if (!mayUse(l->id, dev)) {
      if (!over) tell(l, false);
      over = true, revoked(l, dev);
    }
    ends(l);
    if (over) h_.push("");
  });
}

// ---- what the person allows first ----

// ask, hour, always, no. An hour that is over, or would end later than in an hour, asks again.
std::string PluginHost::granted(const std::string &id, const std::string &c) const {
  const Json all = h_.grants(id);
  const Json &a = all[c];
  const std::string &how = a["how"].s();
  const double until = a["until"].num(), now = double(loop_.now());
  return how.empty() || (how == "hour" && !(until > now && until <= now + kHour)) ? "ask" : how;
}
bool PluginHost::still(const std::string &id, const std::string &c, bool once) const {
  const std::string how = granted(id, c);
  return live(id) && (how == "always" || how == "hour" || (once && how == "ask"));
}
void PluginHost::used(const std::string &id, const std::string &c) {
  if (const auto l = live(id)) l->guards[c].used = loop_.now(), h_.push("");
}
void PluginHost::guard(const std::string &id, const std::string &c, const std::string &why, bool all, Allowed done) {
  const auto l = live(id);
  if (!l || !asksFirst(l->m, c) || granted(id, c) == "no") return done(false, false);
  if (still(id, c, false)) return done(true, false);
  Guard &g = l->guards[c];
  // One question at a time: a yes to it for longer is for this one too.
  if (g.asking) return g.after.push_back([this, id, c, done](bool, bool) { done(still(id, c, false), false); }), void();
  if (!h_.ask || loop_.now() < g.quiet) return done(false, false);
  g.asking = true;
  g.after.push_back(std::move(done));
  const std::weak_ptr<Live> w = l;
  auto back = h_.ask(id, l->m["name"].s(), c, why, all, [this, w, id, c](const std::string &said) {
    const auto l = w.lock();
    if (!l || live(id) != l || !l->guards[c].asking) return;
    Guard &g = l->guards[c];
    g.asking = false, g.back = nullptr;
    const auto after = std::exchange(g.after, {});
    const bool open = granted(id, c) == "ask"; // else answered in the Plugins window meanwhile
    if (open) {
      h_.log("[plugins] " + id + ": " + c + (said == "once" ? " allowed once" : said == "hour" ? " allowed for an hour" : said == "always" ? " allowed" : " not allowed"));
      if (said == "hour" || said == "always") grantTo(l, c, said);
      else if (said != "once") g.quiet = loop_.now() + kQuiet;
    }
    const bool once = open && said == "once";
    for (size_t k = 0; k < after.size(); k++) after[k](still(id, c, false) || (once && !k), once && !k);
  });
  if (live(id) == l && l->guards[c].asking) l->guards[c].back = std::move(back);
}
void PluginHost::grantTo(const LivePtr &l, const std::string &c, const std::string &how) {
  Json all = h_.grants(l->id);
  if (all.kind() != Json::Object) all = object();
  if (how == "ask") all.erase(c);
  else all.set(c, Json{{"how", how}, {"until", how == "hour" ? double(loop_.now() + kHour) : 0}});
  h_.saveGrants(l->id, all);
  l->guards[c].quiet = 0;
  guardEnds(l, c);
  l->child->say(Json{{"t", "granted"}, {"cap", c}, {"how", how}});
  h_.push("");
}
bool PluginHost::grant(const std::string &id, const std::string &c, const std::string &how) { // the person's choice in the Plugins window
  const auto l = live(id);
  if (!l || !asksFirst(l->m, c) || (how != "ask" && how != "hour" && how != "always" && how != "no")) return false;
  h_.log("[plugins] " + id + ": " + c + (how == "ask" ? " asks each time" : how == "hour" ? " allowed for an hour" : how == "always" ? " allowed" : " not allowed"));
  grantTo(l, c, how);
  Guard &g = l->guards[c];
  if (how == "ask" || !g.asking) return true;
  g.asking = false; // a question that is open goes with it
  const auto after = std::exchange(g.after, {});
  if (const auto back = std::exchange(g.back, nullptr)) back();
  for (const auto &fn : after) fn(still(id, c, false), false);
  return true;
}
void PluginHost::guardEnds(const LivePtr &l, const std::string &c) { // the plugin hears its hour end
  Guard &g = l->guards[c];
  loop_.cancel(std::exchange(g.timer, 0));
  if (granted(l->id, c) != "hour") return;
  g.timer = loop_.after(int(std::max(50.0, h_.grants(l->id)[c]["until"].num() - double(loop_.now()) + 5)), [this, w = std::weak_ptr<Live>(l), c] {
    const auto l = w.lock();
    if (!l || live(l->id) != l) return;
    l->guards[c].timer = 0;
    if (granted(l->id, c) == "hour") return guardEnds(l, c);
    l->child->say(Json{{"t", "granted"}, {"cap", c}, {"how", "ask"}});
    h_.push("");
  });
}

// ---- its page ----

bool PluginHost::setSettings(const std::string &id, const Json &partial) {
  const auto l = live(id);
  if (!l || (partial.kind() != Json::Object && partial.kind() != Json::Array)) return false;
  const Json now = plug::changed(l->m, h_.settings(id), partial);
  h_.saveSettings(id, now);
  l->child->say(Json{{"t", "settings"}, {"v", now}});
  h_.push(id);
  return true;
}
void PluginHost::call(const std::string &id, const std::string &op, const Json &args, const Reply &r) {
  const auto l = live(id);
  if (l && op == "@set") return setSettings(id, Json{{js::str(args["key"]), args["value"]}}), r(true, Json());
  if (!l || !l->ops.count(op)) return r(false, l ? "no " + op : "off");
  ask(l, Json{{"t", "call"}, {"op", op}, {"args", args.kind() == Json::Object || args.kind() == Json::Array ? args : object()}}, r);
}
void PluginHost::state(const std::string &id, std::function<void(Json)> r) {
  const auto l = live(id);
  if (!l) return r(Json());
  ask(l, Json{{"t", "state"}}, [r](bool ok, const Json &v) { r(ok ? v : Json()); }, kDrawMs);
}
void PluginHost::clicked(const std::string &id, int n) {
  if (const auto l = live(id); l && n) l->child->say(Json{{"t", "click"}, {"n", n}});
}
void PluginHost::hereChanged() {
  Json m = h_.here();
  m.set("t", "is");
  for (const auto &l : live_) l.second->child->say(m);
}

// A row that is one of its settings, as the control that changes it (call '@set').
void PluginHost::settingRows(const Live &l, Json &cards) const {
  const Json values = settings(l.m, h_.settings(l.id));
  const auto rows = [&](Json &list) {
    for (Json &r : list.items()) {
      if (!js::truthy(r["setting"])) continue;
      const std::string key = r["setting"].s();
      r.erase("setting");
      const Json *d = nullptr;
      for (const Json &x : l.m["settings"].list()) if (x["key"].is(key)) d = &x;
      if (!d) continue;
      Json x{{"op", "@set"}, {"args", Json{{"key", key}}}, {"value", values[key]}};
      if (!r["label"]) r.set("label", (*d)["label"]);
      if (!r["hint"]) r.set("hint", (*d)["hint"]);
      const std::string &type = (*d)["type"].s();
      if (type == "bool") r.set("switch", std::move(x));
      else if (type == "choice" || type == "color") x.set("options", (*d)["options"]), r.set(type == "color" ? "color" : "select", std::move(x));
      else {
        x.set("value", js::str(values[key])), x.set("placeholder", ""), x.set("max", type == "text" && (*d)["max"] ? (*d)["max"] : Json(40));
        r.set("input", std::move(x));
      }
    }
  };
  for (Json &c : cards.items()) {
    rows(c.ref("rows"));
    if (c.has("list")) rows(c.ref("list"));
  }
}
void PluginHost::surface(const std::string &id, const std::string &kind, const std::string &what, std::function<void(Json)> r) {
  const auto l = live(id);
  const auto done = [this, id, r](Json cards) {
    const auto e = errors_.find(id);
    r(Json{{"running", bool(live(id))}, {"error", e == errors_.end() ? "" : e->second}, {"cards", std::move(cards)}});
  };
  const std::string k = kind + ":" + what;
  if (!l || !l->draws.count(k)) return done(Json::List{});
  ask(l, Json{{"t", "draw"}, {"k", k}}, [this, kind, done, l](bool ok, const Json &v) {
    Json cards = kind == "page" ? page(ok ? v : Json()) : Json(Json::List{one(ok ? v : Json())});
    settingRows(*l, cards), done(std::move(cards));
  }, kDrawMs);
}
Json PluginHost::devicesView(const Live &l) const { // the computers connected now, and those with a choice of their own that aren't
  const bool peers = has(l, "peer"), phone = bool(l.m["phone"]);
  if (!peers && !phone) return Json();
  const Json all = h_.access(l.id);
  Json o = Json::List{};
  const auto add = [&](const std::string &dev, const std::string &name, bool away) {
    const std::string how = !all.has(dev) ? "always" : mayUse(l.id, dev) ? "hour" : "no";
    o.push(Json{{"id", dev}, {"name", name.empty() ? dev : name}, {"away", away}, {"how", how}, {"until", how == "hour" ? all[dev]["until"] : Json(0)}});
  };
  std::set<std::string> here;
  for (const auto &d : this->here(true)) {
    const bool computer = d.os.empty() || d.os == "mac" || d.os == "win" || d.os == "linux";
    if ((peers && computer) || (phone && (d.os == "android" || d.os == "ios" || d.os == "web"))) here.insert(d.id), add(d.id, d.name, false);
  }
  for (const auto &a : all.map()) if (!here.count(a.first)) add(a.first, a.second["name"].s(), true);
  return o;
}
Json PluginHost::grantsView(Live &l) const {
  Json o = Json::List{};
  for (const auto &c : asking(l.m)) {
    const std::string how = granted(l.id, c);
    o.push(Json{{"cap", c}, {"how", how}, {"until", how == "hour" ? h_.grants(l.id)[c]["until"] : Json(0)}, {"used", l.guards[c].used}});
  }
  return o;
}
void PluginHost::view(const std::string &id, std::function<void(Json)> r) {
  const auto l = live(id);
  const auto done = [this, id, r](Json cards) {
    const auto l = live(id);
    const auto e = errors_.find(id);
    r(Json{{"running", bool(l)}, {"error", e == errors_.end() ? "" : e->second}, {"cards", l ? std::move(cards) : Json(Json::List{})}, {"settings", l ? l->m["settings"] : Json(Json::List{})},
        {"values", l ? settings(l->m, h_.settings(id)) : object()}, {"devices", l ? devicesView(*l) : Json()}, {"grants", l ? grantsView(*l) : Json(Json::List{})}});
  };
  if (!l || !l->draws.count("")) return done(Json::List{});
  ask(l, Json{{"t", "draw"}, {"k", ""}}, [done](bool ok, const Json &v) { done(page(ok ? v : Json())); }, kDrawMs);
}

} // namespace td::plug
