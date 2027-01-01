// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appplug.h"
#include "js.h"
#include "plugget.h"
#include "program.h"
#include "webhub.h"

namespace fs = std::filesystem;

namespace td {

namespace {

constexpr int kAskMs = 60000;
constexpr size_t kMostAsks = 5;

const Json &none() {
  static const Json o{std::initializer_list<std::pair<std::string, Json>>{}};
  return o;
}
bool web(const std::string &s) {
  std::string l = s.substr(0, 8);
  for (char &c : l) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return l.rfind("http://", 0) == 0 || l == "https://";
}
int ms(const Json &v, double least, double most, double other) { // plugin-windows.js num()
  return int(v.kind() == Json::Number ? std::min(most, std::max(least, v.num())) : other);
}

} // namespace

AppPlugins::AppPlugins(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)) {
  plug::Plugins::Hooks o;
#ifdef _WIN32
  o.host.system = "win"; // as manifests and the store's list say it
#elif defined(__APPLE__)
  o.host.system = "mac";
#else
  o.host.system = "linux";
#endif
#if defined(__aarch64__) || defined(_M_ARM64)
  o.host.arch = "arm64";
#else
  o.host.arch = "x64";
#endif
  o.host.version = h_.version, o.host.mesh = h_.mesh;
  o.host.command = {Program::self(), "plugin"};
  o.host.devices = [this] {
    std::vector<plug::PluginHost::Device> l;
    const auto add = [&](const AppPeer &x) { l.push_back({x.deviceId, x.name, x.os, x.ble, false}); };
    if (p_.peers) for (const AppPeer &x : p_.peers()) add(x);
    else if (const auto c = p_.peer()) add(*c);
    if (h_.web) for (const std::string &id : h_.web->pluginIds()) l.push_back({id, h_.web->nameOf(id), "web", false, true});
    return l;
  };
  o.host.send = [this](const std::string &to, const Json &m) {
    if (h_.web) for (const std::string &id : h_.web->pluginIds()) if (id == to) return h_.web->pluginSend(to, m);
    if (p_.to) return p_.to(to, m);
    const auto c = p_.peer();
    return c && c->deviceId == to ? p_.tell(m), true : false;
  };
  o.host.here = h_.here;
  o.host.act = [this](const std::string &id, const Json &m, const plug::Reply &r) { act(id, m, r); };
  o.host.ask = [this](const std::string &id, const std::string &name, const std::string &cap, const std::string &why, bool all, std::function<void(const std::string &)> done) -> std::function<void()> {
    const int n = queue(id, Json{{"name", name}, {"cap", cap}, {"why", js::cut(why, 200)}, {"all", all}, {"always", true}, {"hour", true}}, kAskMs, std::move(done));
    return [this, n, alive = std::weak_ptr<bool>(alive_)] { if (!alive.expired()) answer(n, "deny"); };
  };
  o.host.stopped = [this](const std::string &id) {
    std::vector<int> l;
    for (const auto &q : asks_) if (q->id == id) l.push_back(q->n);
    for (const int n : l) answer(n, "deny");
    if (wins_) wins_->stop(id);
  };
  o.host.refreshed = [this](const std::string &id) { if (wins_) wins_->refreshed(id); };
  o.host.app = [this](const std::string &id, const std::string &what, const Json &a, const plug::Reply &r) {
    theirs();
    app_->ask(id, what, a, r);
  };
  o.host.ended = [this](const std::string &id) { if (app_) app_->ended(id); };
  o.host.watch = [this](const std::string &name, bool on) {
    on ? void(watched_.insert(name)) : void(watched_.erase(name));
    if (h_.watching) h_.watching(name, on);
  };
  o.host.log = p_.log;
  o.host.gives = {"peer", "devices", "notify", "open", "files", "clipboard", "actions", "events", "control", "confirm", "computer", "window", "net", "exec"}; // what a script can have: the last two are said to the person, and every script has them
  o.host.gives.insert(o.host.gives.end(), h_.gives.begin(), h_.gives.end());
  o.root = p_.data.u8string();
  o.get = plug::storeGet(p_.loop);
  o.seal = h_.seal, o.unseal = h_.unseal;
  o.updates = [this] { return !p_.settings()["updates"]["auto"].is(false); };
  o.settings = p_.settings;
  o.modules = [this] { return Json{{"off", p_.settings()["modules"]["off"]}, {"gone", p_.settings()["modules"]["gone"]}, {"atStart", p_.settings()["modules"]["off"]}}; };
  o.main = [this] { return h_.window() != 0; };
  o.toMain = [this](const Json &v) { h_.page("plugins-ui", v); };
  o.toWindow = [this](const Json &v) { if (page_) page_->tell("plugins", v); };
  o.feature = [this](const Json &v) { h_.page("plugins-feature", v); };
  o.show = [this](const std::string &id) {
    if (!page_) return;
    page_->show(true), page_->focus();
    if (!id.empty()) page_->tell("plugins-show", id);
  };
  o.window = [this](const Json &a) { open(a); };
  o.skins = h_.skins, o.look = h_.look, o.goTab = h_.go;
  o.pick = [this](std::function<void(const std::string &)> r) {
    p_.window.call("dialog", Json{{"kind", "open"}, {"win", page_ ? page_->id : h_.window()}, {"title", ""}, {"at", ""}, {"button", ""}, {"props", Json::List{"openFile"}},
      {"filters", Json::List{Json{{"name", "TwinDesk plugin"}, {"extensions", Json::List{"tdplugin", "json"}}}}}}, [r = std::move(r)](const Json &l) { r(l.at(0).s()); });
  };
  o.relaunch = h_.relaunch;
  o.page = [this](const std::string &id) { return wins_ && wins_->openPage(id); };
  o.surface = [this](const std::string &id, const std::string &what, const Json &rect) { return wins_ && wins_->view(id, what, rect); };
  PluginWindows::Hooks v;
  v.app = p_.app, v.host = [this] { return plugins_ ? plugins_->host() : nullptr; };
  v.dir = [this](const std::string &id) { return (p_.data / "plugins" / fs::u8path(id)).u8string(); };
  v.system = p_.system, v.query = [this] { return asked(); }, v.background = [this] { return background(false); }, v.main = h_.window;
  v.said = [this](const std::string &id, const Json &args) { if (plugins_ && plugins_->host()) plugins_->host()->event("win", args, id); };
  v.log = p_.log;
  wins_ = std::make_unique<PluginWindows>(p_.loop, p_.window, p_.pages, std::move(v));
  plugins_ = std::make_unique<plug::Plugins>(p_.loop, *h_.disk, std::move(o));
  if (!h_.web) return;
  WebHub::Plugins w; // their pages on web devices
  w.message = [this](const Json &m, const std::string &from) { plugins_->message(m, from); };
  w.up = [this](const std::string &id) { plugins_->up(id); }, w.down = [this](const std::string &id) { plugins_->down(id); };
  w.file = [this](const std::string &id, const std::string &dev, const std::string &name) -> std::optional<WebHub::Plugins::Page> {
    if (!plugins_->host()) return {};
    const auto f = plugins_->host()->phoneFile(id, dev, name);
    return f.path.empty() ? std::nullopt : std::optional(WebHub::Plugins::Page{f.path, f.html});
  };
  h_.web->setPlugins(std::move(w));
}

AppPlugins::~AppPlugins() {
  alive_.reset();
  if (h_.web) h_.web->setPlugins({});
  for (auto &q : asks_) p_.loop.cancel(q->timer);
  page_.reset(), app_.reset(), wins_.reset(), plugins_.reset();
}

bool AppPlugins::message(const Json &m, const std::string &from) {
  const std::string &t = m["t"].s();
  const bool ours = t == "plugin" || t.rfind("plugin.", 0) == 0;
  if (ours || (plugins_->host() && plugins_->host()->wants(t))) plugins_->message(m, from);
  return ours;
}

// ---- the Plugins window ----

std::string AppPlugins::background(bool window) const {
  const Json &theme = p_.settings()["ui"]["theme"];
  const bool dark = theme.is("dark") || (!theme.is("light") && p_.system()["dark"].yes());
  return window ? dark ? "#151518" : "#eef0f7" : dark ? "#1e1e1f" : "#f2f2f5";
}
std::vector<std::pair<std::string, std::string>> AppPlugins::asked() const { return {{"language", h_.language()}, {"accent", h_.accent()}}; }

void AppPlugins::open(const Json &a) {
  Pages::Want o;
  const fs::path at = p_.app / ".." / "shared";
  o.page = at / "plugins-window.html", o.preload = at / "plugins-preload.js", o.title = "Plugins & Modules";
  o.query = {{"language", h_.language()}, {"accent", a["accent"].s()}};
  if (!a["show"].s().empty()) o.query.push_back({"show", a["show"].s()});
  Json area{{"x", 0}, {"y", 0}, {"width", 1280}, {"height", 720}};
  for (const Json &d : p_.system()["displays"].list()) if (d["primary"].yes()) area = d["workArea"];
  o.at = {area["x"].i() + (area["width"].i() - 840) / 2, area["y"].i() + (area["height"].i() - 680) / 2, 840, 680};
  o.min = Json::List{560, 420}, o.background = background(true), o.frame = true;
  Pages::Heard x;
  x.said = [](const std::string &, const Json &) {};
  x.asked = [this](const std::string &channel, const Json &args, std::function<void(const Json &)> r) {
    channel == "plugins" && args.at(0).kind() == Json::Object ? plugins_->fromWindow(args.at(0), std::move(r)) : r(Json());
  };
  x.happened = [this](const std::string &what, const Json &m) {
    if (what == "closed") {
      const auto was = std::move(page_);
      plugins_->windowClosed();
    } else if (what == "load" && m["at"].is("done") && page_) page_->show(true);
    else if (what == "popup" || what == "leave") { if (m["url"].s().rfind("https://", 0) == 0) p_.window.send("open", Json{{"url", m["url"]}}); }
  };
  page_ = p_.pages.open(o, std::move(x));
}

// ---- notifications, files, the clipboard ----

void AppPlugins::act(const std::string &id, const Json &m, const plug::Reply &r) {
  const std::string &what = m["do"].s();
  if (what == "notify") {
    const int n = p_.number();
    if (m["n"].kind() == Json::Number) notes_[n] = {id, m["n"].i()};
    if (notes_.size() > 200) notes_.erase(notes_.begin());
    p_.window.send("note", Json{{"id", n}, {"title", js::cut(m["title"].s(), 200)}, {"body", js::cut(m["body"].s(), 1000)}});
    r(true, Json());
  } else if (what == "open") {
    const std::string &to = m["target"].s();
    if (!web(to) && !fs::u8path(to).is_absolute()) return r(true, "");
    p_.window.call("open", Json{{web(to) ? "url" : "path", to}}, [r](const Json &ok) { r(true, ok.yes() ? "" : "It couldn’t be opened"); });
  } else if (what == "pick") {
    const Json props = m["folders"].yes() ? Json::List{"openDirectory", "createDirectory", "multiSelections"} : Json::List{"openFile", "multiSelections"};
    p_.window.call("dialog", Json{{"kind", "open"}, {"win", page_ ? page_->id : h_.window()}, {"title", ""}, {"at", ""}, {"button", ""}, {"props", props}, {"filters", Json::List{}}},
      [r](const Json &l) { r(true, l.kind() == Json::Array ? l : Json(Json::List{})); });
  } else if (what == "clipRead") h_.readClip([r](const std::string &t) { r(true, t); });
  else if (what == "clipWrite") h_.writeClip(m["text"].s()), r(true, Json());
  else r(false, "not here");
}

bool AppPlugins::noted(const Json &m) {
  const auto x = notes_.find(m["id"].i());
  if (x == notes_.end()) return false;
  if (m["what"].is("click") && plugins_->host()) plugins_->host()->clicked(x->second.first, x->second.second);
  return true;
}

// ---- TwinDesk's questions (plugin-windows.js) ----

int AppPlugins::queue(const std::string &id, Json ask, int wait, std::function<void(const std::string &)> done) {
  if (asks_.size() >= kMostAsks) return p_.loop.post([done = std::move(done)] { done("deny"); }), 0;
  auto q = std::make_unique<Ask>();
  q->n = ++seq_, q->id = id, q->ask = std::move(ask), q->ms = wait, q->done = std::move(done);
  const int n = q->n;
  asks_.push_back(std::move(q));
  next();
  return n;
}

void AppPlugins::next() {
  if (wins_) wins_->cover(!asks_.empty()); // nothing of theirs lies over a question
  if (asks_.empty() || asks_.front()->page) return;
  Ask &q = *asks_.front();
  const int n = q.n;
  Pages::Want o;
  const fs::path at = p_.app / ".." / "shared";
  o.page = at / "plugin-confirm.html", o.preload = at / "plugin-confirm-preload.js", o.query = asked();
  const int w = 460, h = q.ask["detail"].s().empty() ? 260 : 380;
  Json a{{"x", 0}, {"y", 0}, {"width", 1280}, {"height", 720}};
  for (const Json &d : p_.system()["displays"].list()) if (d["primary"].yes()) a = d["workArea"];
  o.at = {a["x"].i() + (a["width"].i() - w) / 2, a["y"].i() + (a["height"].i() - h) / 2, w, h};
  o.background = background(false), o.frame = o.top = true, o.resizable = o.minimizable = o.maximizable = false;
  Pages::Heard x;
  x.asked = [this, n](const std::string &, const Json &, std::function<void(const Json &)> r) {
    if (asks_.empty() || asks_.front()->n != n) return r(Json());
    Json v = asks_.front()->ask;
    v.set("ms", asks_.front()->ms);
    r(v);
  };
  x.said = [this, n](const std::string &, const Json &args) {
    if (asks_.empty() || asks_.front()->n != n) return;
    const Ask &q = *asks_.front();
    const Json &how = args.at(0);
    // A yes in the first moment was meant for whatever was there before.
    const bool yes = (how.is("once") || (how.is("always") && q.ask["always"].yes()) || (how.is("hour") && q.ask["hour"].yes())) && q.at && p_.loop.now() - q.at > 500;
    if (yes || how.is("deny")) p_.loop.post([this, n, how = yes ? how.s() : "deny", alive = std::weak_ptr<bool>(alive_)] { if (!alive.expired()) answer(n, how); });
  };
  x.happened = [this, n](const std::string &what, const Json &m) {
    if (what == "closed") return answer(n, "deny");
    if (what == "load" && m["at"].is("done") && !asks_.empty() && asks_.front()->n == n) asks_.front()->page->show(true), asks_.front()->at = p_.loop.now();
  };
  q.page = p_.pages.open(o, std::move(x));
  q.timer = p_.loop.after(q.ms, [this, n] { answer(n, "deny"); });
}

void AppPlugins::answer(int n, const std::string &how) {
  const auto at = std::find_if(asks_.begin(), asks_.end(), [&](const auto &q) { return q->n == n; });
  if (at == asks_.end()) return;
  const std::unique_ptr<Ask> q = std::move(*at);
  asks_.erase(at);
  p_.loop.cancel(q->timer), q->page.reset();
  q->done(how);
  next();
}

// A shortcut set in the system's own settings: twindesk --plugin=<id>/<name> (Linux, where an app can't take one on Wayland).
bool AppPlugins::argv(const Json &l) {
  for (const Json &a : l.list()) {
    if (a.s().rfind("--plugin=", 0) != 0) continue;
    const std::string key = a.s().substr(9);
    const size_t at = key.find('/');
    const auto name = [](const std::string &s, size_t least, size_t most) {
      return s.size() >= least && s.size() <= most && s[0] >= 'a' && s[0] <= 'z' && s.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789-") == s.npos;
    };
    if (at == key.npos || !name(key.substr(0, at), 2, 40) || !name(key.substr(at + 1), 1, 20)) return false;
    return event("command", Json::List{key}), true;
  }
  return false;
}

// ---- what they ask of the app ----

void AppPlugins::theirs() {
  if (app_) return;
  plug::PluginApp::Hooks o;
  o.decks = h_.decks(), o.sys = h_.sys, o.layout = h_.mesh, o.flash = h_.flash;
  { // the window's calls, as its preload script has them
    std::ifstream f(p_.app / (h_.mesh ? "mesh/preload-app.js" : "preload-app.js"), std::ios::binary);
    const std::string s{std::istreambuf_iterator<char>(f), {}};
    for (size_t at = 0; (at = s.find("call('", at)) != std::string::npos;) {
      at += 6;
      const size_t e = s.find('\'', at);
      if (e != std::string::npos && e - at < 60) o.actions.push_back(s.substr(at, e - at));
    }
  }
  app_ = std::make_unique<plug::PluginApp>(*plugins_->host(), std::move(o));
  plug::PluginApp &a = *app_;
  using plug::Reply;
  a.on("settings", [this](const Json &x) { return p_.settings()[x["k"].s().c_str()]; });
  a.on("state", [this](const Json &x) { return h_.state()[x["k"].s().c_str()]; });
  a.on("action", [this](const std::string &, const Json &x, const Reply &r) { h_.call(x["n"].s(), x["a"], r); });
  a.on("goTab", [this](const Json &x) { return h_.go(x["id"].s()), Json(); });
  a.on("shelf", [this](const Json &x) { return h_.shelf(x), Json(); });
  a.on("plugins", [this](const Json &) { return plugins_->switches(); });
  a.on("setPlugin", [this](const Json &x) { return plugins_->setOn(x["id"].s(), x["on"].yes()); });
  a.on("tellDevice", [this](const Json &x) {
    const Json m{{"t", "dev.do"}, {"cmd", x["cmd"]}};
    if (p_.to) p_.to(x["id"].s(), m);
    else p_.tell(m);
    return Json();
  });
  a.on("helper", [this](const std::string &, const Json &x, const Reply &r) {
    p_.helper.request(x["cmd"].s().c_str(), x["args"] ? x["args"] : none(), [r](const std::string &why, const Json &v) { why.empty() ? r(true, v) : r(false, why); }, ms(x["ms"], 100, 120000, 10000));
  });
  a.on("helperSend", [this](const Json &x) { return Json(p_.helper.send(x["cmd"].s().c_str(), x["args"] ? x["args"] : none())); });
  a.on("clipText", [this](const std::string &, const Json &, const Reply &r) { h_.readClip([r](const std::string &t) { r(true, t); }); });
  a.on("clipPut", [this](const Json &x) { return h_.writeClip(x["text"].s()), Json(); });
  a.on("screens", [this](const Json &) {
    Json l = Json::List{};
    for (const Json &d : p_.system()["displays"].list()) l.push(Json{{"id", d["id"]}, {"label", d["label"]}, {"bounds", d["bounds"]}, {"scaleFactor", d["scaleFactor"]}, {"primary", d["primary"]}});
    return l;
  });
  a.on("confirm", [this](const std::string &id, const Json &x, const Reply &r) {
    const Json &o = x["o"];
    const std::string key = id + "/" + js::str(x["n"]);
    const auto s = [&](const char *k, size_t most) { return js::cut(o[k].s(), most); };
    std::string name = id;
    const Json all = plugins_->switches();
    for (const Json &p : all.list()) if (p["id"].is(id)) name = p["name"].s();
    confirms_[key] = queue(id, Json{{"name", name}, {"title", s("title", 120)}, {"body", s("body", 1000)}, {"detail", s("detail", 8000)}, {"allow", s("allow", 40)}, {"deny", s("deny", 40)}, {"always", !o["always"].is(false)}},
      ms(o["timeout"], 5000, 600000, kAskMs), [this, key, r](const std::string &how) { confirms_.erase(key), r(true, how); });
  });
  a.on("unconfirm", [this](const std::string &id, const Json &x, const Reply &r) {
    if (const auto q = confirms_.find(id + "/" + js::str(x["n"])); q != confirms_.end()) answer(q->second, "deny");
    r(true, Json());
  });
  a.on("asking", [this](const Json &) { return Json(!asks_.empty()); });
  a.on("winOpen", [this](const std::string &id, const Json &x, const Reply &r) { wins_->open(id, x["n"].i(), x["o"], [r](const std::string &why) { r(true, why); }); });
  a.on("win", [this](const std::string &id, const Json &x, const Reply &r) { wins_->act(id, x), r(true, Json()); });
  a.on("winDrag", [this](const std::string &id, const Json &x, const Reply &r) { wins_->drag(id, x["n"].i(), x["files"], [r](bool ok) { r(true, ok); }); });
  a.on("displays", [this](const std::string &, const Json &, const Reply &r) {
#ifdef __APPLE__
    p_.helper.request("notch", none(), [this, r, alive = std::weak_ptr<bool>(alive_)](const std::string &, const Json &v) { // an older helper: none
      if (alive.expired()) return;
      Json l = Json::List{};
      for (Json d : wins_->displays().list()) {
        for (const Json &n : v["notch"].list()) if (js::str(n["id"]) == d["id"].s()) d.set("notch", Json{{"width", n["w"]}, {"height", n["h"]}});
        l.push(std::move(d));
      }
      r(true, l);
    }, 1500);
#else
    r(true, wins_->displays());
#endif
  });
  if (h_.answers) h_.answers(a);
}

} // namespace td
