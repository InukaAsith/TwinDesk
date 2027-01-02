// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "notifs.h"
#include "jstext.h"
#include "uri.h"

namespace td {

namespace {
using notif::cut;
constexpr size_t kHistory = 50;
Json object() { return Json{std::initializer_list<std::pair<std::string, Json>>{}}; }
std::string either(const std::string &a, const std::string &b) { return a.empty() ? b : a; }
Json when(const Json &at, int64_t now) { // Math.round(Number(at)) || now
  const double d = std::floor(js::number(at) + 0.5);
  return d != 0 ? Json(d) : Json(now);
}
std::string lines(std::initializer_list<std::string> l, const char *by = "\n") { // those that say something
  std::string o;
  for (const std::string &s : l) if (!s.empty()) o += (o.empty() ? "" : by) + s;
  return o;
}
std::string xml(const std::string &s) {
  std::string o;
  for (const char c : s) o += c == '<' ? "&lt;" : c == '>' ? "&gt;" : c == '&' ? "&amp;" : c == '"' ? "&quot;" : c == '\'' ? "&apos;" : std::string(1, c);
  return o;
}
template <class L, class K> auto by(L &l, const K &k) {
  return std::find_if(l.begin(), l.end(), [&](const auto &x) { return x.first == k; });
}
} // namespace

Notifs::Notifs(Clock &c, Os os, bool solo, std::string self, Hooks h, NotifPop *pop, notif::Codes &codes)
    : clock_(c), os_(os), solo_(solo), h_(std::move(h)), pop_(pop), codes_(codes), pool_(std::move(self), c.now(), [this] {
        std::vector<clip::PoolPeer> o;
        for (const Peer &p : h_.peers()) o.push_back({p.id, p.mesh, [this, id = p.id](const Json &m) { // only to those that show ours, and our pair with it sends
          if (!accepts(id) || !sendsTo(id)) return false;
          if (!m.has("_icon")) return h_.send(id, m);
          Json out = m;
          out.erase("_icon");
          if (Json i = iconsOut_.take(id, m["app"].s(), m["_icon"])) out.set("icon", std::move(i));
          return h_.send(id, out);
        }});
        return o;
      }), guard_(c) {}
Notifs::~Notifs() {
  for (const auto &[id, l] : live_) clock_.cancel(l.timer);
}

// ---- who sends, who shows ----

bool Notifs::muted(const std::string &app) const {
  const auto &l = cfg()["muted"].list();
  return std::any_of(l.begin(), l.end(), [&](const Json &x) { return x.is(app); });
}
bool Notifs::accepts(const std::string &id) const { return accepts_.count(id); }
bool Notifs::sendsTo(const std::string &id) const { return !solo_ && h_.consent ? h_.consent(id, true) : js::truthy(cfg()["send"]); }
bool Notifs::takes(const std::string &id) const {
  if (solo_ || !h_.consent) return js::truthy(cfg()["receive"]);
  return js::truthy(cfg()["takeAll"]) || h_.consent(id, false);
}
bool Notifs::anyAccepts() const {
  const auto l = h_.peers();
  return std::any_of(l.begin(), l.end(), [&](const Peer &p) { return accepts(p.id) && sendsTo(p.id); });
}
std::string Notifs::peerName() const {
  const auto l = h_.peers();
  return l.empty() ? "" : l[0].name;
}
std::string Notifs::nameOf(const std::string &origin, const Json &on, const std::string &from) const {
  const auto l = h_.peers();
  const auto named = [&](const std::string &id) {
    for (const Peer &p : l) if (p.id == id) return p.name;
    return std::string();
  };
  return either(either(either(either(named(origin), cut(on, 100)), named(from)), h_.name ? h_.name(from) : ""), from);
}

void Notifs::policy(const std::string &id) { h_.send(id, Json{{"t", "notif.policy"}, {"accept", takes(id)}, {"rich", notif::popup(cfg())}}); }
void Notifs::watch() { h_.watch(anyAccepts() || web_); }
void Notifs::welcome(const std::string &id) { accepts_.erase(id), policy(id), watch(); }
void Notifs::closed(const std::string &id) { accepts_.erase(id), watch(); }
void Notifs::applySettings() {
  for (const Peer &p : h_.peers()) policy(p.id);
  watch(), h_.change();
}
void Notifs::want(bool on) {
  if (std::exchange(web_, on) != on) watch();
}
void Notifs::readable(bool on) {
  if (readable_ == on) return;
  readable_ = on, h_.change();
}
void Notifs::mute(const std::string &app, bool on) {
  Json l = Json::List{};
  const auto add = [&](const Json &x) {
    if (std::none_of(l.list().begin(), l.list().end(), [&](const Json &y) { return y.is(x.s()); })) l.push(x);
  };
  for (const Json &x : cfg()["muted"].list()) if (x.kind() == Json::String && (on || !x.is(app))) add(x);
  if (on) add(app);
  if (l.list().size() > 500) l.items().resize(500);
  h_.save(Json{{"muted", std::move(l)}}), h_.change();
}

void Notifs::message(const std::string &from, const Json &m) {
  const Json &t = m["t"];
  if (t.is("notif")) show(from, m);
  else if (t.is("notif.policy")) {
    const auto l = h_.peers();
    const bool here = solo_ || std::any_of(l.begin(), l.end(), [&](const Peer &p) { return p.id == from; });
    if (here && (solo_ && os_ == Mac ? js::truthy(m["accept"]) : m["accept"].yes())) accepts_.insert(from);
    else accepts_.erase(from);
    watch(), h_.change();
  } else if (t.is("notif.gone")) {
    if (solo_) return gone(cut(m["id"], 500));
    for (const Json &h : history_.list()) if (h["key"].is(cut(m["id"], 200)) && h["from"].is(js::cut(from, 200))) return gone(std::string(h["id"].s()));
  }
}

// ---- this computer's ----

void Notifs::local(const Json &ev) {
  const bool plain = solo_ && os_ == Mac; // as today's there
  const std::string app = cut(ev["app"], plain ? 200 : 300), name = cut(ev["appName"], 100);
  const int64_t now = clock_.now();
  if (!plain) {
    if (app.empty()) return;
    // One we showed from another device, read back: sent, it would go between the two for ever.
    echoes_.erase(std::remove_if(echoes_.begin(), echoes_.end(), [&](const Echo &e) { return e.until <= now; }), echoes_.end());
    const std::string title = cut(ev["title"], 200), body = cut(ev["body"]);
    if (std::any_of(echoes_.begin(), echoes_.end(), [&](const Echo &e) { return e.title == title && body.find(e.body) != body.npos; })) return;
  }
  if (!solo_ && (notif::own(app, ev["appName"]) || guard_.repeat("out", app, ev["title"], ev["body"]))) return;
  const Json one{{"app", app}, {"appName", either(name, app)}, {"at", now}};
  if (const auto had = by(apps_, app); had != apps_.end()) had->second = one;
  else apps_.emplace_back(app, one);
  if (os_ != Mac && apps_.size() > 60) apps_.erase(apps_.begin());
  const Json said{{"id", cut(ev["id"], 64)}, {"app", app}, {"appName", name}, {"title", cut(ev["title"])}, {"subtitle", cut(ev["subtitle"])}, {"body", js::truthy(cfg()["hideText"]) ? "" : cut(ev["body"])},
    {"at", plain && js::number(ev["at"]) != 0 ? Json(js::number(ev["at"])) : when(ev["at"], now)}};
  if (muted(app)) return h_.change();
  if (web_) h_.web(said);
  if (!anyAccepts()) return h_.change();
  Json m{{"t", "notif"}};
  for (const auto &[k, v] : said.map()) m.set(k, v);
  if (solo_) {
    const std::string id = h_.peers().at(0).id;
    if (os_ == Mac) if (Json i = iconsOut_.take(h_.session(id), app, ev["icon"])) m.set("icon", std::move(i));
    h_.send(id, m), sent_++;
  } else {
    m.set("on", js::cut(h_.self(), 100));
    if (os_ == Mac && ev["icon"].kind() == Json::String) m.set("_icon", ev["icon"]);
    if (!pool_.publish(m).empty()) sent_++;
  }
  h_.change();
}

// ---- theirs ----

void Notifs::show(const std::string &from, const Json &m) { solo_ ? showOne(from, m) : showMesh(from, m); }

void Notifs::showOne(const std::string &from, const Json &m) {
  if (!takes(from) || notif::mode(cfg(), m, clock_.now()) == notif::Mode::Hide) return; // hidden: not kept either
  const std::string peer = peerName(), name = cut(m["appName"], 100);
  Json item{{"id", either(cut(m["id"], 200), std::to_string(clock_.now()))}, {"app", cut(m["app"], 200)}, {"appName", name}, {"title", either(either(cut(m["title"], 200), name), peer)}, {"subtitle", cut(m["subtitle"], 200)},
    {"body", cut(m["body"], 1000)}, {"at", when(m["at"], clock_.now())}, {"reply", m["reply"].yes()}, {"actions", notif::actions(m)}};
  notif::rich(item, m);
  icon(item, m);
  keep(item);
  const std::string code = notif::code(item["title"].s() + " " + (os_ == Windows ? cut(m["body"]) : item["body"].s()));
  const How how = present(item, m, peer, code);
  if (how == How::Popup) shown_++;
  if (how == How::Native && (!h_.supported || h_.supported())) raise(item, m, peer, code, Json{{"app", item["app"]}, {"appName", name}});
  h_.change();
}

void Notifs::showMesh(const std::string &from, const Json &msg) {
  if (!takes(from)) return;
  const auto fresh = pool_.receive(from, msg);
  if (!fresh) return;
  const Json &m = *fresh;
  const std::string origin = m["o"].s();
  if (origin != from && !takes(origin)) return; // handed on from a device whose we don't take
  if (h_.supported && !h_.supported()) return;
  if (guard_.repeat("in", js::orNone(m["app"]), m["title"], m["body"])) return;
  seen(origin, m);
  if (notif::mode(cfg(), m, clock_.now(), origin) == notif::Mode::Hide) return;
  const std::string on = nameOf(origin, m["on"], from);
  const Json item = remember(m, origin, on, origin == from);
  const std::string code = notif::code(item["title"].s() + " " + cut(m["body"]));
  const How how = present(item, m, on, code);
  if (how == How::Popup) shown_++;
  if (how == How::Native) raise(item, m, on, code, Json{{"app", item["app"]}, {"appName", item["appName"]}, {"originId", origin}});
  h_.change();
}

// Into the list. Its id here is the device's and its own together: two phones can say the same one.
Json Notifs::remember(const Json &m, const std::string &origin, const std::string &on, bool direct) {
  const std::string name = cut(m["appName"], 100), key = either(cut(m["id"], 200), std::to_string(clock_.now())), from = js::cut(origin, 200);
  const Json item{{"id", from + "\n" + key}, {"key", key}, {"app", cut(m["app"], 200)}, {"appName", name}, {"title", either(either(cut(m["title"], 200), name), js::cut(on, 100))}, {"subtitle", cut(m["subtitle"], 200)},
    {"body", cut(m["body"], 1000)}, {"at", when(m["at"], clock_.now())}, {"on", js::cut(on, 100)}, {"from", from}, {"reply", direct && m["reply"].yes()}, {"actions", direct ? notif::actions(m) : Json(Json::List{})}};
  icon(item, m);
  keep(item);
  return item;
}
void Notifs::keep(const Json &item) {
  Json l = Json::List{item};
  for (Json &x : history_.items()) if (l.list().size() < kHistory && !x["id"].is(item["id"].s())) l.push(std::move(x));
  history_ = std::move(l);
  if (h_.fresh) h_.fresh(history_);
}
void Notifs::history(Json items) {
  history_ = items.kind() == Json::Array ? std::move(items) : Json(Json::List{});
  if (h_.fresh) h_.fresh(history_);
}
void Notifs::icon(const Json &item, const Json &m) {
  const std::string &app = item["app"].s(), &url = m["icon"].s();
  if (app.empty() || url.rfind("data:image/", 0) != 0 || js::length(url) >= 200000) return;
  if (const auto had = by(icons_, app); had != icons_.end()) icons_.erase(had);
  icons_.emplace_back(app, url);
  if (icons_.size() > 60) icons_.erase(icons_.begin());
}
std::string Notifs::iconOf(const std::string &app) const {
  const auto i = by(icons_, app);
  return i == icons_.end() ? "" : i->second;
}

Notifs::How Notifs::present(const Json &item, const Json &m, const std::string &from, const std::string &code) {
  const notif::Mode mode = notif::mode(cfg(), m, clock_.now());
  if (!code.empty() && js::truthy(cfg()["otpCopy"]) && mode != notif::Mode::Hide && !m["held"].yes()) codes_.copy(code);
  if (mode != notif::Mode::Show) return How::None;
  if (notif::popup(cfg()) && pop_) return pop_->show(item, from, code, either(m["icon"].s(), iconOf(item["app"].s()))), How::Popup;
  if (const Json &l = item["live"]; l) { // the system's can't fill: its first and its end
    const std::string &id = item["id"].s();
    const bool had = std::find(filling_.begin(), filling_.end(), id) != filling_.end();
    if (!had) filling_.push_back(id);
    if (filling_.size() > 100) filling_.erase(filling_.begin());
    if (had && !l["done"].yes()) return How::None;
  }
  return How::Native;
}

// The system's own. Only the Mac's has a line for the app: the others' text begins with it.
void Notifs::raise(const Json &item, const Json &m, const std::string &from, const std::string &code, const Json &click) {
  const std::string title = item["title"].s(), app = cut(m["appName"], 100), body = cut(m["body"]), where = lines({app, from}, " · ");
  const bool phone = click.kind() == Json::Null; // an iPhone's, over Bluetooth
  if (!phone && !(solo_ && os_ == Mac)) echoes_.push_back({title, js::cut(body, 80), clock_.now() + 30000});
  Json n{{"title", title}};
  if (!(solo_ && phone)) if (const std::string i = iconsIn_.of(m); !i.empty()) n.set("icon", i);
  if (os_ == Mac) n.set("subtitle", where), n.set("body", lines({cut(m["subtitle"], 200), body}));
  else n.set("body", lines({where, cut(m["subtitle"], 200), body}));
  if (!phone && os_ != Windows) {
    Json l = Json::List{};
    if (!code.empty()) l.push("Copy " + code);
    for (const Json &a : item["actions"].list()) l.push(a);
    if (!l.list().empty()) n.set("actions", std::move(l));
    if (solo_ && os_ == Mac && item["reply"].yes()) n.set("reply", true);
  }
  if (!phone && os_ == Windows && !code.empty()) {
    const std::string open = "twindesk:open?app=" + uri::encode(item["app"].s()) + "&name=" + uri::encode(app) + (solo_ ? "" : "&from=" + uri::encode(item["from"].s()));
    n.set("toast", "<toast launch=\"" + xml(open) + "\" activationType=\"protocol\"><visual><binding template=\"ToastGeneric\"><text>" + xml(title) + "</text><text>" + xml(n["body"].s()) + "</text></binding></visual><actions><action content=\"" +
      xml("Copy " + code) + "\" activationType=\"protocol\" arguments=\"twindesk:copy?code=" + code + "\"/></actions></toast>");
  }
  const int id = ++notes_;
  live_[id] = {item["id"].s(), click, os_ == Windows ? "" : code};
  const bool waits = h_.note(id, n);
  if (const auto l = live_.find(id); l != live_.end() && !waits) l->second.timer = clock_.after(60000, [this, id] { live_[id].old = true, live_[id].timer = 0; });
  // Many: one that's long past goes. Never one that may still be on the screen, which has to go when it goes on the phone.
  if (live_.size() > 200) if (const auto l = std::find_if(live_.begin(), live_.end(), [](const auto &x) { return x.second.old; }); l != live_.end()) live_.erase(l);
  shown_++;
}
void Notifs::noted(int id, const Json &m) {
  const auto l = live_.find(id);
  if (l == live_.end()) return;
  const Live one = l->second;
  const Json &what = m["what"];
  if (what.is("closed")) clock_.cancel(one.timer), live_.erase(l);
  else if (what.is("click")) { if (one.click) h_.click(one.click); }
  else if (what.is("reply")) reply(one.item, m["text"].s());
  else if (what.is("action")) {
    if (one.code.empty()) act(one.item, m["i"]);
    else if (m["i"].is(0)) h_.copy(one.code);
    else act(one.item, m["i"].num() - 1);
  }
}

Json Notifs::phone(const Json &m, const std::string &fromName) {
  const std::string app = cut(m["app"], solo_ && os_ == Linux ? 300 : 200);
  if (!app.empty() && muted(app)) return {};
  const std::string name = cut(m["appName"], 100);
  std::string from = js::cut(fromName, 100);
  Json item;
  if (solo_) {
    from = either(from, peerName());
    item = Json{{"id", either(cut(m["id"], 200), std::to_string(clock_.now()))}, {"app", app}, {"appName", name}, {"title", either(either(cut(m["title"], 200), name), from)}, {"subtitle", cut(m["subtitle"], 200)},
      {"body", cut(m["body"], 1000)}, {"at", when(m["at"], clock_.now())}, {"reply", false}, {"actions", Json::List{}}};
    keep(item);
  } else from = either(from, "iPhone"), item = remember(m, from, from, false);
  if (!h_.supported || h_.supported()) raise(item, m, from, "", Json());
  h_.change();
  return item;
}

// ---- kept in step with the phone ----

const Json *Notifs::find(const std::string &id) const {
  for (const Json &h : history_.list()) if (h["id"].is(id)) return &h;
  return nullptr;
}
void Notifs::gone(const std::string &id) {
  if (id.empty()) return;
  if (pop_) pop_->gone(id);
  std::vector<int> shut;
  for (const auto &[n, l] : live_) if (l.item == id && !l.old) shut.push_back(n);
  for (const int n : shut) clock_.cancel(live_[n].timer), live_.erase(n), h_.unnote(n);
  auto &l = history_.items();
  const size_t had = l.size();
  l.erase(std::remove_if(l.begin(), l.end(), [&](const Json &h) { return h["id"].is(id); }), l.end());
  if (l.size() == had) return;
  if (h_.fresh) h_.fresh(history_);
  h_.change();
}
bool Notifs::say(const Json &item, Json m) {
  const auto l = h_.peers();
  if (solo_) {
    m.set("id", item["id"]);
    if (!l.empty()) h_.send(l[0].id, m);
    return true;
  }
  const std::string to = item["from"].s();
  if (to.empty() || std::none_of(l.begin(), l.end(), [&](const Peer &p) { return p.id == to; })) return false;
  m.set("id", js::truthy(item["key"]) ? item["key"] : item["id"]);
  return h_.send(to, m), true;
}
bool Notifs::act(const std::string &id, const Json &i) {
  const Json *item = find(id);
  const double n = i.kind() == Json::Number ? i.num() : -1;
  if (!item || n < 0 || n != std::floor(n) || n >= double((*item)["actions"].list().size())) return false;
  return say(*item, Json{{"t", "notif.act"}, {"id", ""}, {"i", n}});
}
bool Notifs::dismiss(const std::string &id) {
  const Json *item = find(id);
  if (!item || !say(*item, Json{{"t", "notif.dismiss"}, {"id", ""}})) return false;
  return gone(std::string(id)), true;
}
bool Notifs::reply(const std::string &id, const std::string &text) {
  const Json *item = find(id);
  if (!item || !(*item)["reply"].yes() || js::trim(text).empty()) return false;
  const std::string t = js::cut(text, 5000);
  if (!say(*item, Json{{"t", "notif.reply"}, {"id", ""}, {"text", t}})) return false;
  for (Json &h : history_.items()) if (h["id"].is(id)) {
    Json &l = h.ref("replies");
    l.push(Json{{"text", t}, {"at", clock_.now()}});
    if (l.list().size() > 20) l.items().erase(l.items().begin());
    break;
  }
  return h_.change(), true;
}
void Notifs::open(const Json &item) {
  Json c{{"app", item["app"]}, {"appName", item["appName"]}};
  if (js::truthy(item["from"])) c.set("originId", item["from"]);
  h_.click(c);
}
void Notifs::clear() {
  if (h_.cleared) h_.cleared();
  history_ = Json::List{};
  h_.change();
}
void Notifs::remove(const Json &ids) {
  auto &l = history_.items();
  Json out = Json::List{};
  const auto at = std::stable_partition(l.begin(), l.end(), [&](const Json &h) { return std::none_of(ids.list().begin(), ids.list().end(), [&](const Json &id) { return h["id"].is(id.s()); }); });
  for (auto x = at; x != l.end(); ++x) out.push(std::move(*x));
  if (out.list().empty()) return;
  l.erase(at, l.end());
  if (h_.removed) h_.removed(out);
  h_.change();
}

// ---- the page ----

void Notifs::seen(const std::string &origin, const Json &m) {
  const std::string app = cut(m["app"], 200);
  if (origin.empty() || app.empty()) return;
  auto one = by(seen_, origin);
  if (one == seen_.end()) {
    seen_.push_back({origin, {}});
    if (seen_.size() > 32) seen_.erase(seen_.begin());
    one = std::prev(seen_.end());
  }
  auto &l = one->second;
  if (const auto had = by(l, app); had != l.end()) l.erase(had);
  l.emplace_back(app, either(cut(m["appName"], 100), app));
  if (l.size() > 60) l.erase(l.begin());
}
Json Notifs::appsFrom() const {
  Json o = object();
  const Json &hidden = cfg()["fromApps"];
  const auto add = [&](const std::string &id) {
    if (o.has(id)) return;
    std::vector<std::pair<std::string, std::string>> l;
    if (const auto s = by(seen_, id); s != seen_.end()) l = s->second;
    for (const auto &[app, name] : hidden[id].map()) if (by(l, app) == l.end()) l.emplace_back(app, name.s());
    std::stable_sort(l.begin(), l.end(), [](const auto &a, const auto &b) { return js::compare(a.second, b.second) < 0; });
    Json out = Json::List{};
    for (const auto &[app, name] : l) out.push(Json{{"app", app}, {"name", name}, {"hidden", hidden[id].has(app)}});
    o.set(id, std::move(out));
  };
  for (const auto &x : seen_) add(x.first);
  for (const auto &x : hidden.map()) add(x.first);
  return o;
}
Json Notifs::apps() const {
  Json::List l;
  for (const auto &x : apps_) l.push_back(x.second);
  std::stable_sort(l.begin(), l.end(), [](const Json &a, const Json &b) { return a["at"].num() > b["at"].num(); });
  if (l.size() > 40) l.resize(40);
  return l;
}
Json Notifs::view() const {
  Json o = object(), icons = object();
  if (os_ == Mac) o.set("access", !readable_ ? "unknown" : *readable_ ? "ok" : "noAccess");
  else o.set("readable", readable_ ? Json(*readable_) : Json());
  o.set("peerAccepts", solo_ ? !accepts_.empty() : anyAccepts()), o.set("sent", sent_), o.set("shown", shown_), o.set("apps", apps());
  if (!solo_) o.set("appsFrom", appsFrom());
  o.set("history", history_);
  for (const Json &h : history_.list()) if (const auto i = by(icons_, h["app"].s()); i != icons_.end()) icons.set(i->first, i->second);
  return o.set("historyIcons", std::move(icons)), o;
}

} // namespace td
