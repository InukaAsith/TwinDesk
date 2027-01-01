// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "apprezume.h"
#include "appandroid.h"
#ifdef __APPLE__
#include "appmachelper.h"
#endif
#include "js.h"
#include "places.h"
#include <regex>

namespace td {
namespace {

using S = std::string;
#ifdef _WIN32
constexpr bool kWin = true;
constexpr const char *kOs = "win";
#elif defined(__APPLE__)
constexpr bool kWin = false;
constexpr const char *kOs = "mac";
#else
constexpr bool kWin = false;
constexpr const char *kOs = "linux";
#endif
const Json kNone{std::initializer_list<std::pair<S, Json>>{}};

std::filesystem::path temporary() {
  std::error_code e;
  return std::filesystem::temp_directory_path(e) / "TwinDesk ReZume";
}

} // namespace

AppReZume::AppReZume(const AppPart &p, Hooks h) : p_(p), h_(std::move(h)), cache_(temporary()) {
  if (!h_.several) return;
  AppRzSolo::Hooks s;
  s.session = h_.session;
  s.welcome = [this] { if (rz_) rz_->welcome(); };
  s.closed = [this] { if (rz_) rz_->closed(); };
  s.receive = [this](const Json &m) { return rz_ && rz_->message(m); };
  solo_ = std::make_unique<AppRzSolo>(p_, std::move(s));
}
AppReZume::~AppReZume() {
  alive_.reset();
  if (!rz_) return;
  shelf_->of(nullptr), shelf_.reset();
  rz_->shutdown();
  if (live_) live_->shutdown();
  front_->stop();
  pick_.reset(), rz_.reset(), live_.reset(), media_.reset(), tools_.reset(), front_.reset(), disk_.reset();
  clear();
}
void AppReZume::clear() const {
  std::error_code e;
  for (std::filesystem::directory_iterator i(cache_, e), end; !e && i != end; i.increment(e)) {
    std::error_code no; // one that's open stays
    std::filesystem::remove_all(i->path(), no);
  }
}

S AppReZume::partner() {
  if (!h_.several) return "";
  const S id = solo_->link.id();
  return !id.empty() && h_.select(id) ? id : "";
}

void AppReZume::load() {
  if (rz_ || !p_.settings()["rezume"]["on"].yes()) return;
  try {
    start();
  } catch (const std::exception &e) {
    p_.log("ReZume couldn’t start: " + S(e.what()));
    shelf_.reset(), rz_.reset();
  }
}
void AppReZume::start() {
  const auto alive = std::weak_ptr<bool>(alive_);
  disk_ = std::make_unique<Disk>(p_.loop);
  disk_->run([this]() -> std::function<void()> { return clear(), [] {}; }); // what an earlier run left
  front::Front::Hooks f;
  if (kWin || h_.x11) f.request = [this](const char *cmd, Json args, int ms, std::function<void(const S &, const Json &)> done) { ms ? p_.helper.request(cmd, std::move(args), std::move(done), ms) : p_.helper.request(cmd, std::move(args), std::move(done)); };
  f.self = h_.self;
  f.docs = [this] { return js::truthy(p_.settings()["rezume"]["docs"]); }; // the Mac's asks
  front_ = std::make_unique<front::Front>(p_.loop, *disk_, std::move(f));
  tools_ = std::make_unique<host::Tools>(p_.loop);
  media_ = std::make_unique<AppMediaPos>(p_, AppMediaPos::Hooks{kOs, [this](const Mpris::Args &a, int ms, Mpris::Said said) { tools_->run(a, ms, [said = std::move(said)](const S &why, const S &out) { said(why.empty() ? &out : nullptr); }); }});
  pick_ = std::make_unique<AppRzPick>(p_, AppRzPick::Hooks{[this] { return area_; }, h_.dark});
  shelf_ = std::make_unique<RzShelf>(p_, *disk_, RzShelf::Hooks{h_.peer, h_.start});

  adb_.front = [this](ReZume::Text done) {
    AppAndroid *const a = phone();
    if (!a) return done("");
    a->shell("dumpsys activity activities | grep -m 1 -E \"topResumedActivity|mResumedActivity\"", 4000, [done](const Adb::Result &r) {
      static const std::regex app("\\s([\\w.]+)/[\\w.$]+");
      std::smatch m;
      done(r.out.size() < 65536 && std::regex_search(r.out, m, app) ? m[1].str() : S());
    });
  };
  adb_.openUrl = [this](const S &url, ReZume::Yes done) {
    AppAndroid *const a = phone();
    if (!a) return done(false);
    S u;
    for (const char c : url) u += c == '\'' ? S("'\\''") : S(1, c);
    a->shell("am start -a android.intent.action.VIEW -d '" + u + "'", 6000, [done](const Adb::Result &r) { done(!r.code); });
  };

  ReZume::Hooks r;
  r.cfg = [this] { return p_.settings()["rezume"]; };
  r.put = [this](const char *list, const Json &v) {
    Json s = p_.settings()["rezume"];
    s.set(list, v), p_.keep("rezume", s);
  };
  r.save = [] {}; // kept as it changes
  r.send = [this](const Json &m) { h_.several ? solo_->link.send(m) : p_.tell(m); };
  r.peer = [this]() -> Json {
    if (h_.several) return solo_->link.peer();
    const auto c = p_.peer();
    return c ? Json{{"os", c->os}, {"name", h_.peer()}} : Json();
  };
  r.detect = [this](std::function<void(const Json &)> done) { front_->detect(std::move(done)); };
  r.appIcon = [this](const S &app, ReZume::Text done) { kWin && !places::absolute(app) ? done("") : front_->appIcon(app, std::move(done)); };
  r.size = [this, alive](const S &path, std::function<void(double)> done) {
    disk_->run([path, done = std::move(done), alive]() -> std::function<void()> {
      std::error_code e;
      const auto at = std::filesystem::u8path(path);
      const bool file = std::filesystem::is_regular_file(at, e);
      const auto n = file ? std::filesystem::file_size(at, e) : 0;
      return [done, alive, n = !file || e ? -1 : double(n)] { if (!alive.expired()) done(n); };
    });
  };
  r.openUrl = [this](const S &u) { p_.window.send("open", Json{{"url", u}}); };
  r.openFile = [this](const S &f) { p_.window.send("open", Json{{"path", f}}); };
  r.openPhoneApp = [this](const S &app, const S &name) {
    AppAndroid *const a = phone();
    if (!a) return;
    S n = name;
    const Json all = a->assets()["apps"];
    if (n.empty()) for (const Json &x : all.list()) if (x["id"].is(app)) n = x["name"].s();
    a->call("phoneOpenApp", Json(Json::List{Json{{"id", app}, {"name", n}}}));
  };
  r.sendFile = [this](const S &path, const S &batch) {
    const S id = partner();
    return (!h_.several || !id.empty()) && h_.sendFile(id, path, batch);
  };
  r.expectFile = [this](const S &batch) {
    const S id = partner();
    if (h_.several && id.empty()) return;
    h_.expectFile(id, batch, places::folder(cache_.u8string()).empty() ? cache_.u8string() : "");
  };
  r.adb = [this]() -> const ReZume::Adb * {
    const AppAndroid *const a = phone();
    return a && !a->ready().empty() ? &adb_ : nullptr;
  };
  r.phoneApps = [this]() -> Json {
    const AppAndroid *const a = phone();
    return a ? a->assets()["apps"] : Json(Json::List{});
  };
  r.pick = [this, alive](const Json &o, const Json &ways, ReZume::Text done) { // on the screen the pointer is on
    p_.window.call("cursor", kNone, [this, alive, o, ways, done](const Json &c) {
      if (alive.expired()) return;
      const double x = c["x"].num(), y = c["y"].num();
      double least = -1;
      const Json &all = p_.system()["displays"];
      for (const Json &d : all.list()) {
        const Json &b = d["bounds"];
        const double dx = std::max({b["x"].num() - x, 0.0, x - b["x"].num() - b["width"].num() + 1}), dy = std::max({b["y"].num() - y, 0.0, y - b["y"].num() - b["height"].num() + 1}), n = dx * dx + dy * dy;
        if (least < 0 || n < least) area_ = d["workArea"], least = n;
      }
      pick_->chooser.pick(o, ways, h_.peer(), h_.language(), [done](const Json &how) { done(how.s()); });
    });
  };
  r.position = [this](const S &app, std::function<void(const Json &)> done) { media_->media.position(app, std::move(done)); };
  r.hold = h_.hold, r.release = h_.release;
  r.change = [this] {
    if (shelf_) shelf_->sync();
    p_.push();
  };
  r.offer = [this](const Json &o) {
    if (shelf_) shelf_->offer(o);
    if (h_.offer) h_.offer(o);
  };
  r.opened = [this](const S &title, const S &how) { h_.popup("home", Json{{"key", how == "sent" ? "Sent to {name}: {title}" : "From {name}: {title}"}, {"vars", Json{{"name", h_.peer()}, {"title", title}}}}); };
  r.log = p_.log;
  if (!h_.several) {
    live_ = std::make_unique<LiveShare>(p_.loop, systemMounter(p_.loop), LiveShare::Hooks{h_.tls, p_.log});
    r.live = std::make_unique<ReZume::Live>();
    r.live->share = [this](const S &path, LiveShare::Shared done) { live_->share(path, std::move(done)); };
    r.live->mount = [this, alive](const Json &info, LiveShare::Mounted done) {
      h_.wifi("folder", [this, alive, info, done] { if (!alive.expired()) live_->mount(info, done); }, [done] { done("", "The other computer could not be reached over Wi-Fi"); });
    };
    r.live->stop = [this] { live_->stop(); };
    r.window = std::make_unique<ReZume::Window>();
    r.window->canSend = h_.canAdopt, r.window->send = h_.adopt, r.window->stop = h_.unadopt;
    r.window->accept = [this, alive](bool on, std::function<void()> done) {
      const auto set = [this, alive, on, done] { if (!alive.expired()) h_.accept(on), done(); };
      on ? h_.wifi("apps", set, {}) : set();
    };
  }
#ifdef __APPLE__
  r.watch = mac::frontWatch(p_.helper); // looks only when what's in front changed, not every 1.5 s
#endif
  rz_ = std::make_unique<ReZume>(p_.loop, std::move(r));
  shelf_->of(rz_.get());
  rz_->apply();
}

void AppReZume::apply() { rz_ ? rz_->apply() : load(); }
void AppReZume::act(const Json &m) {
  const Json &a = m["a"];
  if (a.is("with")) return solo_ ? solo_->link.choose(m["id"].s()), p_.push() : void();
  if (!rz_) return;
  if (a.is("take")) rz_->take();
  else if (a.is("dismiss")) rz_->dismiss();
  else if (a.is("push")) rz_->push();
  else if (a.is("allow") && m["app"].kind() == Json::String) rz_->allow(m["list"].s(), m["app"].s(), m["on"].is(true));
  else if (a.is("forget")) rz_->forget(m["list"].s(), m["app"].s());
}
void AppReZume::welcome(const S &id) {
  if (solo_) solo_->welcome(id);
  else if (rz_) rz_->welcome();
}
void AppReZume::closed(const S &id) {
  if (solo_) solo_->closed(id);
  else if (rz_) rz_->closed();
}
bool AppReZume::message(const Json &m, const S &from) {
  if (m["t"].s().rfind("rz.", 0)) return false;
  if (solo_) return solo_->message(m, from), true;
  if (rz_ && rz_->message(m)) return true;
  if (!rz_ && m["t"].is("rz.policy")) p_.tell(Json{{"t", "rz.policy"}, {"on", false}, {"web", false}, {"docs", false}, {"apps", false}, {"push", false}});
  return true;
}
Json AppReZume::view() {
  Json o = rz_ ? rz_->view() : p_.settings()["rezume"];
  if (!rz_) o.set("connected", false);
  if (!solo_) return o;
  const Json with = solo_->view();
  for (const auto &[k, v] : with.map()) o.set(k, v);
  return o;
}
S AppReZume::partnerName() const {
  const S n = solo_ ? solo_->link.peer()["name"].s() : "";
  return n.empty() ? "the phone" : n;
}
Json AppReZume::tray() { return rz_ && p_.settings()["rezume"]["tray"].yes() ? rz_->view() : Json(); }

} // namespace td
