// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appcam.h"
#include "js.h"

namespace td {

namespace {
constexpr int kMostWaiting = 3;
constexpr int kWeb = -1; // the web device's, among the windows
const char *const kMine[] = {"virtual", "rotate", "mirror", "target"}; // the virtual camera's own settings
} // namespace

struct AppCam::Core {
  AppCam &a;
  Json cfg;
  std::function<void(const std::string &, const std::string &)> tell;
  std::string said;
  bool due = false;
  std::unique_ptr<VirtualCam> cam;

  Core(AppCam &app, Json settings) : a(app), cfg(std::move(settings)) {
    const auto log = [this](const std::string &s) { a.main([r = &a, s] { r->p_.log(s); }); };
    VirtualCam::Hooks h;
    h.save = [this] {
      Json x{std::initializer_list<std::pair<std::string, Json>>{}};
      for (const char *k : kMine) if (cfg.has(k)) x.set(k, cfg[k]);
      a.main([r = &a, x] { r->p_.keep("camera", x); });
    };
    h.change = [this] { change(); };
    h.ready = [this](bool on) { a.main([r = &a, on] { if (r->view_) r->view_.set("ready", on); if (r->h_.phones) r->h_.phones(); }); };
    h.tell = [this](int window, const Json &m) {
      if (window == kWeb) return a.main([r = &a, m] { if (r->h_.web) r->h_.web(m); });
      a.main([r = &a, window, m] { if (!r->p_.pages.tell(window, "vcam:set", m)) r->on([window](Core &c) { if (c.cam) c.cam->gone(window); }); });
    };
    h.page = [this](const std::string &jpeg) { if (tell) tell("vcam:preview", "[{\"$b\":\"" + js::base64(jpeg) + "\"}]"); };
    cam = std::make_unique<VirtualCam>(a.loop_, cfg, camDriver(a.loop_, &a.loop_, CamPlaces::here(a.p_.app.u8string(), a.p_.data.u8string()), CamRun::real(a.loop_), log), std::move(h));
    cam->check(), change();
  }
  void change() { // the page hears it when it's anything new
    if (due) return;
    due = true;
    a.loop_.post([this, c = std::weak_ptr<bool>(alive)] {
      if (c.expired()) return;
      due = false;
      if (!cam) return;
      Json v = cam->view();
      std::string t = v.text();
      if (t == said) return;
      said = std::move(t);
      a.main([r = &a, v = std::move(v)] { r->view_ = v, r->p_.push(); });
    });
  }
  std::shared_ptr<bool> alive = std::make_shared<bool>(true);
};

AppCam::AppCam(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)), cfg_(p_.settings()["camera"]) {
  thread_ = std::thread([this] { loop_.run(); });
  // What a camera's window sends of its pictures goes from the thread that reads it to ours, unopened.
  p_.window.first("cam", [this](const Json &m) {
    static const std::string kHead = "[\"send\",\"vcam:";
    const std::string &s = m["m"].s();
    if (!m["e"].is("page") || s.compare(0, kHead.size(), kHead)) return false;
    const int id = m["id"].i();
    if (s.compare(kHead.size(), 5, "hello") == 0) return loop_.post([this, id] { if (core_) core_->cam->hello(id); }), true;
    if (waiting_ >= kMostWaiting) return true;
    waiting_++;
    loop_.post([this, s, frame = s.compare(kHead.size(), 5, "frame") == 0] {
      waiting_--;
      if (!core_) return;
      const size_t at = s.find("\"$b\":\"", kHead.size()), end = at == s.npos ? at : s.find('"', at + 6);
      if (end == s.npos) return;
      const std::string b = js::unbase64(std::string_view(s).substr(at + 6, end - at - 6));
      frame ? core_->cam->frame(b) : core_->cam->preview(b);
    });
    return true;
  });
  load();
}
AppCam::~AppCam() { stop(); }

void AppCam::on(std::function<void(Core &)> fn) { loop_.post([this, fn = std::move(fn)] { if (core_) fn(*core_); }); }

void AppCam::stop() {
  if (!thread_.joinable()) return;
  p_.window.first("cam", nullptr);
  multi_.reset(), one_.reset(), windows_.clear();
  loop_.post([this] {
    if (core_) core_->cam->stop();
    core_.reset(), loop_.stop();
  });
  thread_.join();
  alive_.reset();
}

void AppCam::loadVcam() {
  if (view_) return;
  view_ = Json{{"checked", false}, {"supported", false}, {"installed", false}, {"on", p_.settings()["camera"]["virtual"]}, {"ready", false}};
  loop_.post([this, s = p_.settings()["camera"]] { core_ = std::make_unique<Core>(*this, s); });
  window();
}
void AppCam::web() { loadVcam(), on([](Core &c) { c.cam->hello(kWeb); }); }
void AppCam::webFrame(std::string nv12) { picture(std::move(nv12), true); }
void AppCam::webPreview(std::string jpeg) { picture(std::move(jpeg), false); }
void AppCam::picture(std::string b, bool frame) {
  if (waiting_ >= kMostWaiting) return;
  waiting_++;
  loop_.post([this, b = std::move(b), frame]() mutable {
    waiting_--;
    if (core_) frame ? core_->cam->frame(std::move(b)) : core_->cam->preview(b);
  });
}
void AppCam::window() {
  auto fn = h_.page() ? h_.teller() : std::function<void(const std::string &, const std::string &)>();
  on([fn = std::move(fn)](Core &c) { c.tell = fn; });
}

bool AppCam::computer() const { const auto c = p_.peer(); return c && c->os != "android"; }
bool AppCam::tv() const { const auto c = p_.peer(); return tv_ && c && c->os == "android"; }

void AppCam::load() {
  if (one_ || multi_ || !p_.settings()["camera"]["on"].yes()) return;
  loadVcam();
  cfg_ = p_.settings()["camera"];
  CamShare::Hooks s;
  s.save = [this] { // what's said here, never the other thread's
    Json x{std::initializer_list<std::pair<std::string, Json>>{}};
    for (const char *k : {"share", "shareTo", "device", "from"}) if (cfg_.has(k)) x.set(k, cfg_[k]);
    p_.keep("camera", x);
  };
  s.change = p_.push;
  s.popup = [this](const char *kind, const std::string &text, const Json &vars) { h_.popup(kind, vars.kind() == Json::Object ? Json{{"key", text}, {"vars", vars}} : Json{{"key", text}}); };
#ifdef __APPLE__
  s.ask = [this](std::function<void(bool)> done) {
    p_.window.call("access", Json{{"k", "camera"}}, [this, done = std::move(done)](const Json &v) {
      if (!v.is("not-determined")) return done(v.is("granted"));
      p_.window.call("access.ask", Json{{"k", "camera"}}, [done](const Json &ok) { done(ok.yes()); });
    });
  };
#endif
  s.window = [this](bool sends, bool show, const std::string &name) { return open(sends, show, name); };
  s.in = [this](int id, const Json &m) { if (const auto x = windows_.find(id); x != windows_.end()) x->second.page->tell("cam:in", m); };
  s.show = [this](int id) { if (const auto x = windows_.find(id); x != windows_.end()) x->second.shown = true, x->second.page->show(true), x->second.page->focus(), p_.push(); };
  s.hide = [this](int id) { if (const auto x = windows_.find(id); x != windows_.end()) x->second.shown = false, x->second.page->hide(); };
  s.close = [this](int id) {
    if (!windows_.erase(id)) return;
    p_.loop.post([this, id, alive = std::weak_ptr<bool>(alive_)] { if (!alive.expired()) gone(id); });
  };
  s.visible = [this](int id) { const auto x = windows_.find(id); return x != windows_.end() && x->second.shown; };
  if (h_.several) {
    CamMulti::Hooks m;
    m.peer = [this](const std::string &id) -> std::optional<CamMulti::Peer> {
      for (const AppPeer &c : p_.peers()) if (c.deviceId == id) return CamMulti::Peer{id, c.name, c.os, true, c.ble};
      const Json c = h_.known(id);
      if (!c) return {};
      return CamMulti::Peer{id, c["name"].s(), c["os"].s(), false, false};
    };
    m.connected = [this] {
      std::vector<std::string> l;
      for (const AppPeer &c : p_.peers()) l.push_back(c.deviceId);
      return l;
    };
    m.send = [this](const std::string &id, const Json &x) { p_.to(id, x); };
    m.ice = [](const std::string &) { return Json(); };
    m.rest = std::move(s);
    multi_ = std::make_unique<CamMulti>(cfg_, std::move(m));
  } else {
    s.connected = [this] { return computer() || tv(); };
    s.ble = [this] { const auto c = p_.peer(); return computer() && c->ble; };
    s.send = [this](const Json &m) { if (computer() || tv()) p_.tell(m); };
    s.ice = [this] { return h_.ice(); };
    s.peer = [this] { const auto c = p_.peer(); return c ? c->name : std::string("the other computer"); };
    one_ = std::make_unique<CamShare>(cfg_, std::move(s));
    one_->sendPolicy(); // connected already: the other computer hears whether it's shared
  }
}

// camera-send.html, which has the camera and stays hidden, or camera-view.html.
int AppCam::open(bool sends, bool show, const std::string &name) {
  const std::string &set = p_.settings()["ui"]["language"].s(), lang = set.empty() ? "en" : set;
  Pages::Want o;
  o.page = p_.app / ".." / "shared" / (sends ? "camera-send.html" : "camera-view.html"), o.preload = p_.app / ".." / "shared" / "preload-camera.js";
  o.autoplay = true, o.frame = true; // autoplay: a hidden one isn't slowed down either
  if (sends) o.query = {{"language", lang}}, o.at.w = 800, o.at.h = 600;
  else {
    o.query = {{"name", name}, {"language", lang}};
    o.title = h_.t("{name}’s camera", Json{{"name", name}}), o.background = "#000000", o.min = Json::List{240, 160};
    o.at.w = 854, o.at.h = 520;
  }
  const Json &area = p_.system()["displays"].at(0)["workArea"];
  o.at.x = area["x"].i() + std::max(0, (area["width"].i(1280) - o.at.w) / 2), o.at.y = area["y"].i() + std::max(0, (area["height"].i(800) - o.at.h) / 2);
  auto id = std::make_shared<int>(0);
  Pages::Heard e;
  e.said = [this, id](const std::string &c, const Json &args) {
    if (c != "cam:out") return;
    if (one_) one_->out(*id, args.at(0));
    else if (CamShare *s = multi_ ? multi_->of(*id) : nullptr) s->out(*id, args.at(0));
  };
  e.closing = [this, id] {
    CamShare *const s = one_ ? one_.get() : multi_ ? multi_->of(*id) : nullptr;
    return !s || !s->closing(*id);
  };
  e.happened = [this, id, show](const std::string &what, const Json &m) {
    const auto x = windows_.find(*id);
    if (x == windows_.end()) return;
    if (what == "load" && m["at"].is("commit") && show && !x->second.shown) x->second.shown = true, x->second.page->show(true), p_.push();
    if (what == "closed") windows_.erase(x), gone(*id);
  };
  auto page = p_.pages.open(o, std::move(e));
  *id = page->id;
  windows_[*id].page = std::move(page);
  return *id;
}
void AppCam::gone(int id) {
  if (one_) one_->gone(id);
  else if (CamShare *s = multi_ ? multi_->of(id) : nullptr) s->gone(id);
  on([id](Core &c) { c.cam->gone(id); });
}

void AppCam::welcome(const std::string &id) {
  tv_ = false;
  if (one_ && computer()) one_->welcome();
  if (multi_) multi_->welcome(id);
}
void AppCam::closed(const std::string &id) {
  tv_ = false;
  if (one_) one_->closed();
  if (multi_) multi_->closed(id);
}
bool AppCam::message(const std::string &from, const Json &m) {
  if (m["t"].is("phone.info")) { // a television that takes our picture
    const auto &caps = m["caps"].list();
    if (!h_.several) {
      const bool was = tv_;
      tv_ = std::any_of(caps.begin(), caps.end(), [](const Json &c) { return c.is("tv"); });
      if (tv_ && one_) was ? one_->sendPolicy() : one_->welcome();
    } else if (multi_) multi_->message(from, m);
    return false; // others need it too
  }
  if (!CamShare::ours(m["t"])) return false;
  if (one_ && (computer() || tv())) one_->message(m);
  if (multi_) multi_->message(from, m);
  return true;
}

void AppCam::state(Json &o) const {
  Json c = one_ ? one_->state() : multi_ ? multi_->state() : Json{std::initializer_list<std::pair<std::string, Json>>{}};
  c.set("on", p_.settings()["camera"]["on"].yes()); // off, it stays loaded but stopped
  o.set("camera", c);
  o.set("vcam", view_ ? view_ : Json{{"checked", true}, {"supported", true}, {"on", false}});
}

void AppCam::set(bool is) { // Camera's switch: on loads it; off, whatever runs stops and nothing is shared
  p_.keep("camera", Json{{"on", is}}), cfg_.set("on", is);
  if (is) load();
  else {
    if (one_ || multi_) share([](auto &c) { c.closeView(), c.stopSending(), c.sendPolicy(); });
    h_.closePhones();
  }
  if (h_.phones) h_.phones();
  p_.push();
}

bool AppCam::call(const std::string &name, const Json &a) {
  if (name != "camera") return false;
  if (a.kind() != Json::Object || a.has("$u")) return true;
  const Json &what = a["do"];
  if (what.is("on")) return set(a["on"].is(true)), true;
  if (what.is("from") && h_.several) {
    if (multi_) multi_->setFrom(a["id"]);
    else p_.keep("camera", Json{{"from", js::cut(a["id"].s(), 80)}});
    return true;
  }
  if (!one_ && !multi_) return true;
  if (what.is("view")) {
    if (multi_ && a["id"].kind() == Json::String) multi_->setFrom(a["id"]);
    share([&](auto &c) { c.view(a["show"].is(true)); });
  } else if (what.is("close")) share([](auto &c) { c.closeView(); });
  else if (what.is("share")) share([&](auto &c) { c.setShare(a["on"].is(true)); });
  else if (what.is("device")) share([&](auto &c) { c.setDevice(a["id"]); });
  else if (what.is("shareTo")) { if (multi_) multi_->setShareTo(a["to"]); }
  else if (what.is("stop")) one_ ? one_->stopSending() : multi_->stopSending(a["id"].s());
  else if (what.is("devices")) share([](auto &c) { c.listDevices(); });
  else if (what.is("virtual")) on([is = a["on"].is(true)](Core &c) { c.cam->setOn(is); });
  else if (what.is("vcamRemove")) on([](Core &c) { c.cam->remove(); });
  else if (what.is("vcamTarget")) on([to = a["target"].s()](Core &c) { c.cam->setTarget(to); });
  else if (what.is("rotate")) on([](Core &c) { c.cam->turn(); });
  else if (what.is("mirror")) on([is = a["on"].is(true)](Core &c) { c.cam->setMirror(is); });
  return true;
}

} // namespace td
