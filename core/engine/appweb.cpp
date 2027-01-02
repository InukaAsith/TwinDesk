// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appweb.h"
#include "devlocal.h"
#include "js.h"
#include <fstream>

namespace fs = std::filesystem;

namespace td {

namespace {

#ifdef _WIN32
constexpr const char *kOs = "win";
#elif defined(__APPLE__)
constexpr const char *kOs = "mac";
#else
constexpr const char *kOs = "linux";
#endif

fs::path there(std::initializer_list<fs::path> l) {
  std::error_code e;
  for (const fs::path &p : l) if (fs::exists(p, e)) return p;
  return *l.begin();
}
bool wayland() {
#if defined(_WIN32) || defined(__APPLE__)
  return false;
#else
  const char *s = getenv("XDG_SESSION_TYPE");
  return s && std::string_view(s) == "wayland";
#endif
}

} // namespace

AppWeb::AppWeb(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)) {
  const fs::path root = fs::weakly_canonical(p_.app / "..");
  WebHub::Places at;
  at.dir = p_.data / "web", at.web = root / "web", at.shared = root / "shared";
  at.td = there({root / "android-web", root / "android" / "app" / "src" / "main" / "assets" / "web"});
  at.os = kOs;

  WebHost::Hooks w;
  WebHub::Hooks &x = w.hub;
  x.self = h_.self, x.receivedDir = h_.folder, x.readClip = h_.readClip, x.writeClip = h_.writeClip;
  x.image = [this](const std::string &path, const Json &) {
    h_.disk->run([this, alive = std::weak_ptr<bool>(alive_), path]() -> std::function<void()> {
      std::ifstream f(fs::u8path(path), std::ios::binary);
      auto b = std::make_shared<std::string>(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
      return [this, alive, b] { if (!alive.expired() && !b->empty()) h_.picture(*b); };
    });
  };
  x.wantNotifs = h_.wantNotifs;
  if (DevLocal *d = h_.local) {
    x.devCan = [d] { return d->can(); };
    x.devState = [d](std::function<void(Json)> done) { d->state(std::move(done)); };
    x.devDo = [d](const Json &c, std::function<void(const std::string &)> done) { d->act(c, [done = std::move(done)] { done(""); }); };
  }
  x.flickOn = [this] { return h_.flick && h_.flick(); };
  x.flick = [this](const Json *m, const std::string &dev) {
    if (Flick *f = h_.flick ? h_.flick() : nullptr) m ? f->message(*m, "web:" + dev, true) : f->closed("web:" + dev);
  };
  x.ports = lantype::here, x.refreshPorts = lantype::refresh;
  x.log = p_.log;
#ifndef __APPLE__
  x.touch = true;
#endif

  w.settings = [this] { return cfg(); };
  w.save = [this](const Json &c) { p_.keep("web", c), h_.remote->webSettings(), remote(); };
  w.push = [this] { p_.loop.post([this, alive = std::weak_ptr<bool>(alive_)] { if (!alive.expired()) p_.push(); }); };
  w.t = h_.t;
  w.say = [this](const std::string &title, const std::string &body, const std::string &show) { say(title, body, show); };
  w.reveal = [this](const std::string &p) { p_.window.send("reveal", Json{{"path", p}}); };
  w.open = [this](const std::string &p) { p_.window.send("open", Json{{"path", p}}); };
  w.dialog = [this](const Json &ask, std::function<void(const WebHost::Paths &)> then) { dialog(ask, std::move(then)); };
  w.displays = h_.displays;
  w.run = webPrograms(p_.loop, h_.tdscreen, h_.tdsound);
  std::string dylib;
#ifdef __APPLE__
  if (const fs::path f = root / "mac-helper" / ".build" / "release" / "libtwindesk-nowplaying.dylib"; fs::exists(f)) dylib = f.u8string();
#endif
  w.media = PcMedia::real(p_.loop, kOs, dylib);
#ifdef _WIN32
  w.media.helper = [this](std::function<void(bool, const Json &)> done) {
    p_.helper.request("deckMedia", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [done = std::move(done)](const std::string &e, const Json &m) { done(e.empty(), m); });
  };
#endif
  w.media.key = [this](const std::string &code) { for (const char *t : {"k.kd", "k.ku"}) p_.helper.send("inject", Json{{"ev", Json{{"t", t}, {"code", code}}}}); };
  w.sound = h_.sound, w.soundOff = h_.soundOff;
  w.audio = [this] { return audio(); };
#ifndef __linux__
  w.audioMute = h_.mute;
#endif
  w.pasteLater = [this](const std::string &path, const std::string &) { h_.paste({path}); };
  w.helper = h_.input, w.viewer = h_.viewer;
#ifdef __linux__
  w.multitouch = [this] { return p_.settings()["pcScreen"]["multitouch"].yes(); };
#endif
#ifndef __APPLE__
  w.home = h_.home;
#endif
  w.remote = [this] { return h_.remote->webView(); };
  w.remotePad = [this](bool on) { h_.remote->webPad(on); };
  w.vcam = [this] { if (AppCam *c = h_.cam()) c->web(); };
  w.camFrame = [this](std::string b) { if (AppCam *c = h_.cam()) c->webFrame(std::move(b)); }; // on the pictures' thread: the camera goes after this
  w.camPreview = [this](const std::string &j) { if (AppCam *c = h_.cam()) c->webPreview(j); };
  w.extend = h_.extend, w.share = h_.share;
  w.hub.tailIce = h_.tailIce;
  w.hub.smb = [this] { return h_.smb(host_ ? hub().host() : ""); };
  w.wayland = wayland();
#ifndef __APPLE__
  air_ = std::make_unique<AppAirplay>(p_, [this] { return h_.self()["name"].s(); }, h_.t);
  AirPlayHost *a = &air_->host();
  w.airplay = WebHost::Airplay{};
  w.airplay->view = [a] { return a->view(); };
  w.airplay->set = [a](bool on) { a->set(on); };
  w.airplay->end = [a] { a->end(); };
  w.airplay->options = [a] { a->options(); };
  w.airplay->shutdown = [a] { a->set(false); };
#endif
  std::error_code e;
  fs::create_directories(at.dir, e);
  host_ = std::make_unique<WebHost>(p_.loop, *h_.disk, h_.net, std::move(at), std::move(w));
  hub().remote.message = [this](const Json &m) { h_.remote->webMessage(m); };
  hub().remote.closed = [this] { h_.remote->webClosed(); };
}
AppWeb::~AppWeb() { stop(); }

void AppWeb::start() {
  if (Decks *d = h_.decks()) {
    Decks::Session s;
    s.send = [this](Json m) { if (const std::string &dev = hub().deckBus().dev; !dev.empty()) hub().send(dev, m); };
    s.current = [this] { return hub().deckBus().current; };
    s.web = true;
    deck_ = d->add(std::move(s));
    hub().deck([this](const Json &m) { deck_->message(m); }, [this] { deck_->closed(); });
  }
  remote();
  host_->begin();
}

void AppWeb::stop() {
  if (!host_) return;
  host_->shutdown();
  hub().deck(nullptr, nullptr);
  deck_.reset(), host_.reset(), air_.reset();
}

void AppWeb::remote() {
  if (cfg()["on"].yes()) h_.remote->web([this](const Json &m) { if (!hub().remote.dev.empty()) hub().send(hub().remote.dev, m); });
}

// What captures this computer's sound, on the Audio page: one way on each system.
Json AppWeb::audio() const {
#ifdef _WIN32
  const Json one{{"id", "system"}, {"label", h_.t("Windows (WASAPI loopback)", Json())}, {"hint", h_.t("Captures everything this PC plays. It can mute this PC’s speakers while its sound plays on another device.", Json())}, {"mute", true}};
#elif defined(__APPLE__)
  const Json one{{"id", "helper"}, {"label", h_.t("TwinDesk Helper", Json())}, {"hint", h_.t("Captures with ScreenCaptureKit before the volume control, so this Mac can be muted while its sound plays elsewhere.", Json())}, {"mute", true}};
#else
  const Json one{{"id", "monitor"}, {"label", h_.t("PulseAudio / PipeWire monitor", Json())}, {"hint", h_.t("Captures the default output. This computer can’t be muted while sending: the capture hears what the speakers play.", Json())}, {"mute", false}};
#endif
  return Json{{"engines", Json::List{one}}, {"engine", one["id"]}, {"mute", one["mute"].yes() && p_.settings()["audio"]["muteLocal"].yes()}, {"restart", false}};
}

void AppWeb::say(const std::string &title, const std::string &body, const std::string &show) {
  const int id = p_.number();
  if (!show.empty()) notes_[id] = show;
  if (notes_.size() > 50) notes_.erase(notes_.begin());
  p_.window.send("note", Json{{"id", id}, {"title", title}, {"body", body}});
}
bool AppWeb::noted(const Json &m) {
  const auto x = notes_.find(m["id"].i());
  if (x == notes_.end()) return false;
  if (m["what"].is("click")) p_.window.send("reveal", Json{{"path", x->second}});
  return true;
}

void AppWeb::dialog(Json ask, std::function<void(const WebHost::Paths &)> then) {
  ask.set("win", h_.window()), ask.set("filters", Json::List{});
  p_.window.call("dialog", std::move(ask), [then = std::move(then)](const Json &l) {
    WebHost::Paths o;
    for (const Json &p : l.list()) if (!p.s().empty()) o.push_back(p.s());
    then(o);
  });
}

// Those the page waits for.
bool AppWeb::waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer) {
  if (name == "webSaveItem") return host_->act(name, a, answer);
  if (name != "webAirplayCtl") return false;
  if (!air_) return answer(false), true;
  return air_->host().ctl(js::str(a), [answer](bool ok) { answer(ok); }), true;
}

} // namespace td
