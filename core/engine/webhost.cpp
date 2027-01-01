// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "webhost.h"
#include "places.h"
#include "webfile.h"
#include <cmath>

namespace td {

using S = std::string;
namespace fs = std::filesystem;

namespace {
S str(const Json &v, size_t n = 200) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }
bool picture(const S &name) {
  S e = name.substr(std::min(name.rfind('.'), name.size()));
  for (char &c : e) c = char(tolower(uint8_t(c)));
  for (const char *x : {".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".heif", ".bmp", ".tif", ".tiff"}) if (e == x) return true;
  return false;
}
bool file(const S &p) {
  std::error_code e;
  return fs::is_regular_file(fs::u8path(p), e);
}
} // namespace

S WebHost::t(const S &key, const Json &vars) const {
  if (on_.t) return on_.t(key, vars);
  S o;
  for (size_t k = 0; k < key.size(); k++) {
    const size_t end = key[k] == '{' ? key.find('}', k) : S::npos;
    if (end != S::npos && vars.has(key.substr(k + 1, end - k - 1).c_str())) o += js::str(vars[key.substr(k + 1, end - k - 1).c_str()]), k = end;
    else o += key[k];
  }
  return o;
}

WebHost::WebHost(Loop &loop, Disk &disk, Net *net, WebHub::Places places, Hooks h) : loop_(loop), disk_(disk), on_(std::move(h)) {
  WebCap::Hooks c;
  c.run = on_.run, c.sound = on_.sound, c.soundOff = on_.soundOff, c.log = on_.hub.log, c.wayland = on_.wayland;
  c.display = [this](const S &mode, const Json &dev, std::function<void(WebCap::Display)> done) { display(mode, dev, std::move(done)); };
  c.release = [this](const S &mode, const Json &) {
    target_.reset();
    if (mode == "extend" && on_.extend) on_.extend->release();
  };
  c.out = [this](const Json &m) { hub_->captured(m); };
  c.status = [this](const S &s) { if (hub_) hub_->captureStatus(s); };
  cap_ = std::make_unique<WebCap>(std::move(c));

  WebRecv::Hooks r;
  r.run = on_.run, r.frame = on_.camFrame, r.preview = on_.camPreview, r.log = on_.hub.log;
  r.allowed = [this](const S &kind) -> S {
    if (kind == "cam" && cfg()["camera"].is(false)) return t("Camera is off for web devices on {name}", Json{{"name", on_.hub.self()["name"]}});
    if (kind == "mic" && cfg()["mic"].is(false)) return t("Microphone is off for web devices on {name}", Json{{"name", on_.hub.self()["name"]}});
    if (kind == "cam" && on_.vcam) on_.vcam();
    return "";
  };
  r.out = [this](const S &dev, const Json &m) { hub_->received(dev, m); };
  r.change = [this] { changed(); };
  recv_ = std::make_unique<WebRecv>(loop, std::move(r));

  if (on_.media.key) {
    PcMedia::Hooks m = on_.media;
    m.change = [this] { hub_->mediaChanged(), changed(); };
    media_ = std::make_unique<PcMedia>(loop, std::move(m));
  }

  WebHub::Hooks x = on_.hub;
  x.cfg = [this] { return cfg(); };
  x.received = [this](const S &p, const Json &dev, const Json &) { received(p, dev); };
  x.say = [this](const S &a, const S &b) { on_.say(a, b, ""); };
  x.change = [this] { changed(); };
  x.extendable = [this] { return on_.extend && on_.extend->can(); };
  if (media_) {
    x.media = [this] { return media_->state(); };
    x.mediaDo = [this](const S &cmd) { media_->act(cmd); };
  }
  WebHub::Capture cap{[this](const Json &o) { cap_->start(o); }, [this] { cap_->stop(); }, [this](const Json &m) { cap_->remote(m); }};
  hub_ = std::make_unique<WebHub>(loop, disk, net, std::move(places), std::move(x), std::move(cap), recv_->receiver());

  if (on_.viewer) {
    hub_->input.message = [this](const Json &m) { if (target_ && !cfg()["control"].is(false)) on_.viewer(m, *target_, js::orNone(hub_->input.current["os"])); };
    hub_->input.closed = [this] { on_.viewer(Json(), ScreenDisplay(), ""); };
    return;
  }
  if (!on_.helper) return;
  RemoteInput::Hooks i;
  i.allowed = [this] { return !cfg()["control"].is(false) && (!on_.home || on_.home()); };
  i.swap = [this] {
    const Json &os = hub_->input.current["os"];
    return os.is("ios") || os.is("ipados") || os.is("mac");
  };
  i.helper = on_.helper, i.multi = on_.multitouch;
  input_ = std::make_unique<RemoteInput>(std::move(i));
  hub_->input.message = [this](const Json &m) {
    if (m["wid"].kind() != Json::Null || !target_) return;
    const ScreenRect r = PcScreen::screenRect(*target_, on_.wayland);
    input_->handle(m, input_->screen(r.x, r.y, r.w, r.h));
  };
  hub_->input.closed = [this] { input_->release(); };
}

WebHost::~WebHost() { shutdown(), alive_.reset(), loop_.cancel(later_); }

void WebHost::shutdown() {
  if (std::exchange(over_, true)) return;
  hub_->appsShutdown();
  hub_->stop();
  if (on_.airplay) on_.airplay->shutdown();
}

void WebHost::begin() {
  apply();
  if (on_.airplay && js::truthy(cfg()["airplay"])) on_.airplay->set(true);
}
void WebHost::apply() { js::truthy(cfg()["on"]) ? hub_->start() : hub_->stop(); }

// ---- the screen ----

Json WebHost::displays() const {
  Json o = Json::List{};
  int n = 0;
  for (const ScreenDisplay &d : on_.displays())
    ++n, o.push(Json{{"id", d.id}, {"label", !d.label.empty() ? d.label : d.primary ? t("Main display") : t("Display {n}", Json{{"n", n}})}, {"w", std::round(d.w * d.scale)}, {"h", std::round(d.h * d.scale)}, {"main", d.primary}});
  return o;
}

void WebHost::display(const S &mode, const Json &dev, std::function<void(WebCap::Display)> done) {
  // Mirror: the display picked for it on its Share screen page, else the main one.
  const auto mirror = [this, id = dev["id"], done](WebCap::Display d) {
    if (!d) {
      const std::vector<ScreenDisplay> all = on_.displays();
      const Json x = device(id);
      const S want = x ? js::orNone(hub_->allow(&x)["display"]) : "";
      for (const auto &y : all) if (!d && !want.empty() && y.id == want) d = y;
      for (const auto &y : all) if (!d && y.primary) d = y;
      if (!d && !all.empty()) d = all[0];
    }
    target_ = d;
    done(d);
  };
  if (mode == "extend" && on_.extend) return on_.extend->display(dev, safe(mirror));
  mirror({});
}

// ---- what comes ----

void WebHost::received(const S &path, const Json &dev) {
  const S name = places::base(path), from = dev["name"].s();
  if (on_.pasteLater) on_.pasteLater(path, from);
  const bool pic = picture(name) && js::truthy(hub_->allow(&dev)["clipIn"]);
  const Json vars{{"name", from}, {"file", name}};
  on_.say(t("From {name}", vars), pic ? t("{file} · copied to the clipboard", vars) : on_.pasteLater ? t("{file} · paste it with the Paste Files shortcut", vars) : name, path);
}

void WebHost::changed() {
  if (over_ || !hub_) return;
  if (media_) media_->active(hub_->running() && hub_->visited());
  // A device's chat or clipboard changes often: the window hears at most 5 times a second.
  if (later_) return;
  const int64_t now = loop_.now(), wait = pushed_ + 200 - now;
  if (wait <= 0) return pushed_ = now, on_.push();
  later_ = loop_.after(int(std::min<int64_t>(wait, 200)), [this] { later_ = 0, pushed_ = loop_.now(), on_.push(); });
}

// ---- the window's ----

Json WebHost::device(const Json &id) const {
  if (id.kind() == Json::String) for (const Json &d : hub_->devices()) if (d["id"].is(id.s())) return d;
  return {};
}

void WebHost::set(const Json &partial) {
  Json c = cfg();
  const bool on = js::truthy(c["on"]);
  const S port = c["port"].text();
  for (const char *k : {"on", "screen", "control", "camera", "mic"}) if (partial.has(k)) c.set(k, js::truthy(partial[k]));
  if (partial.has("port")) if (const double p = std::floor(js::number(partial["port"]) + 0.5); p >= 1024 && p < 65000) c.set("port", p);
  on_.save(c);
  if (port != c["port"].text() && hub_->running()) hub_->stop();
  if (on != js::truthy(c["on"]) || !hub_->running()) apply();
  on_.push();
}

void WebHost::files(const S &id, const Paths &paths, bool drop) {
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), id, paths, drop]() -> std::function<void()> {
    Paths l;
    for (const S &p : paths) if (l.size() < 100 && file(p)) l.push_back(p);
    return [this, alive, id, l, drop] { if (!alive.expired() && !l.empty()) hub_->sendFiles(id, l, drop); };
  });
}

void WebHost::folder(const char *button, std::function<void(const S &)> chosen) {
  on_.dialog(Json{{"kind", "open"}, {"title", ""}, {"at", ""}, {"button", t(button)}, {"props", Json::List{"openDirectory", "createDirectory"}}},
    safe([chosen](const Paths &l) { if (!l.empty() && !l[0].empty()) chosen(l[0]); }));
}

// A conversation's file that's still there.
void WebHost::item(const Json &a, std::function<void(const Json &, const S &)> there, std::function<void()> none) {
  const Json x = device(a["id"]) ? hub_->item(a["id"].s(), str(a["item"])) : Json();
  const S path = x["file"]["path"].kind() == Json::String ? x["file"]["path"].s() : "";
  if (path.empty()) return none ? none() : void();
  disk_.run([alive = std::weak_ptr<bool>(alive_), x, path, there, none]() -> std::function<void()> {
    std::error_code e;
    const bool is = fs::exists(fs::u8path(path), e);
    return [alive, is, x, path, there, none] {
      if (alive.expired()) return;
      if (is) there(x, path);
      else if (none) none();
    };
  });
}

bool WebHost::act(const S &name, const Json &a, Answer done) {
  if (name.rfind("web", 0) != 0) return false;
  const auto say = [done](const Json &v) { if (done) done(v); };
  const Json one = device(a), its = device(a["id"]); // the device it's about: a is its id, or has it
  const S id = str(a, 64), of = str(a["id"], 64);
  if (name == "webSaveItem") { // a Drop file kept by TwinDesk, saved where the user picks
    const auto no = [say] { say(false); };
    item(a, [this, say, no](const Json &x, const S &path) {
      on_.dialog(Json{{"kind", "save"}, {"title", ""}, {"at", (fs::u8path(on_.hub.receivedDir()) / fs::u8path(x["file"]["name"].s())).u8string()}, {"button", t("Save")}, {"props", Json::List{}}},
        safe([this, say, no, path](const Paths &l) {
          if (l.empty() || l[0].empty()) return no();
          disk_.run([this, alive = std::weak_ptr<bool>(alive_), path, to = l[0], say, no]() -> std::function<void()> {
            std::error_code e;
            const bool ok = fs::copy_file(fs::u8path(path), fs::u8path(to), fs::copy_options::overwrite_existing, e) && !e;
            return [this, alive, ok, to, say, no] {
              if (alive.expired()) return;
              if (!ok) return no();
              on_.reveal(to), say(true);
            };
          });
        }));
    }, no);
    return true;
  }
  if (name == "webAirplayCtl") return say(on_.airplay && on_.airplay->ctl && on_.airplay->ctl(js::str(a))), true;

  if (name == "webSet") set(a);
  else if (name == "webNewCode") hub_->newCode();
  else if (name == "webAllow") {
    if (its) {
      Json rest = web::object();
      for (const auto &[k, v] : a.map()) if (k != "id") rest.set(k, v);
      hub_->setAllow(of, rest);
    }
  } else if (name == "webChooseFolder") { if (one) folder("Choose", [this, id](const S &p) { hub_->setAllow(id, Json{{"folder", p}}); }); }
  else if (name == "webForget") hub_->forget(id);
  else if (name == "webDisconnect") { if (one) hub_->disconnect(id); }
  else if (name == "webRename") { if (its) hub_->rename(of, a["name"]); }
  else if (name == "webSendText") { if (const S text = str(a["text"], 20000); its && !js::trim(text).empty()) hub_->sendText(of, text); }
  else if (name == "webSendFiles") {
    Paths l;
    for (const Json &p : a["paths"].list()) if (p.kind() == Json::String) l.push_back(p.s());
    if (its) files(of, l, a["kind"].is("drop"));
  } else if (name == "webChooseFiles") { // id, or {id, kind: 'drop'|'files'}
    if (one || its)
      on_.dialog(Json{{"kind", "open"}, {"title", ""}, {"at", ""}, {"button", t("Send")}, {"props", Json::List{"openFile", "multiSelections"}}},
        safe([this, to = one ? id : of, drop = a["kind"].is("drop")](const Paths &l) { if (!l.empty() && device(to)) files(to, l, drop); }));
  } else if (name == "webDeleteItem") { if (its) hub_->deleteItem(of, str(a["item"], 64)); }
  else if (name == "webClearChat") { if (one) hub_->clearChat(id); }
  else if (name == "webStopScreen") hub_->stopScreen(id);
  else if (name == "webShowScr") recv_->show();
  else if (name == "webStopCam") {
    if (js::truthy(a)) {
      const S kind = a["kind"].s();
      if (kind == "cam" || kind == "mic" || kind == "scr") {
        if (!of.empty() && recv_->holder(kind) == of) recv_->stop(kind);
      } else recv_->stopDevice(of);
      hub_->send(of, Json{{"t", (js::truthy(a["kind"]) ? js::str(a["kind"]) : S("cam")) + ".state"}, {"status", "off"}, {"why", t("Stopped on {name}", Json{{"name", on_.hub.self()["name"]}})}});
    }
  } else if (name == "webOpenItem") item(a, [this, show = js::truthy(a["reveal"])](const Json &, const S &p) { show ? on_.reveal(p) : on_.open(p); }, nullptr);
  else if (name == "webShareSet") { if (on_.share) on_.share->set(a.is(true)); }
  else if (name == "webShareFolder") { if (on_.share) folder("Share This Folder", [this](const S &p) { on_.share->choose(p); }); }
  else if (name == "webAirplaySet") {
    if (on_.airplay) {
      Json c = cfg();
      c.set("airplay", a.is(true));
      on_.save(c), on_.airplay->set(a.is(true)), on_.push();
    }
  } else if (name == "webAirplayStop") { if (on_.airplay) on_.airplay->end(); }
  else if (name == "webRemotePad") { if (on_.remotePad) on_.remotePad(a.is(true)), on_.push(); }
  else if (name == "webAudio") {
    if (on_.audio && js::truthy(a)) {
      if (const Json &e = a["engine"]; e.kind() == Json::String && on_.audioEngine) {
        const Json now = on_.audio();
        for (const Json &x : now["engines"].list()) if (x["id"].is(e.s())) { on_.audioEngine(e.s()); break; }
      }
      if (a["mute"].kind() == Json::Bool && on_.audioMute) on_.audioMute(a["mute"].yes());
      on_.push();
    }
  } else if (name == "webAirplayOpt") {
    if (on_.airplay && a.kind() == Json::Object) {
      Json c = cfg();
      for (const auto &[k, key] : {std::pair<const char *, const char *>{"music", "airplayMusic"}, {"sound", "airplaySound"}, {"full", "airplayFull"}}) if (a[k].kind() == Json::Bool) c.set(key, a[k]);
      on_.save(c);
      if (on_.airplay->options) on_.airplay->options();
      on_.push();
    }
  } else if (name == "webCopy") { if (a.kind() == Json::String) on_.hub.writeClip(js::cut(a.s(), 1 << 20)); }
  else return false;
  say(Json());
  return true;
}

Json WebHost::view() {
  Json v = hub_->view(), air;
  const Json c = cfg();
  const auto yes = [&](const char *k) { return !c[k].is(false); };
  if (on_.airplay) {
    air = on_.airplay->view();
    air.set("music", yes("airplayMusic")), air.set("sound", yes("airplaySound")), air.set("full", c["airplayFull"].is(true));
  }
  v.set("cfg", Json{{"on", js::truthy(c["on"])}, {"port", hub_->port()}, {"screen", yes("screen")}, {"control", yes("control")}, {"camera", yes("camera")}, {"mic", yes("mic")}});
  v.set("extend", bool(on_.extend && on_.extend->can())), v.set("displays", displays()), v.set("media", media_ ? media_->state() : Json());
  v.set("remote", on_.remote ? on_.remote() : Json()), v.set("audio", on_.audio ? on_.audio() : Json()), v.set("share", on_.share ? on_.share->view() : Json()), v.set("airplay", air);
  return v;
}

} // namespace td
