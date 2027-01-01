// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phoneview.h"
#include "js.h"

namespace td {
namespace {
constexpr int kNotified = 60000, kBar = 32, kPanel = 44, kSlack = 4; // kNotified: how long a clicked notification waits for the unlock
int whole(double d) { return int(std::floor(d + 0.5)); }                // Math.round
double number(const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()) ? v.num() : 0; }
int bits(const Json &v) { return int(int32_t(uint32_t(int64_t(std::fmod(number(v), 4294967296.0))))); } // v | 0
bool contains(const PhoneViews::Peer &p) { return !p.name.empty(); }
bool absolute(const std::string &p, bool windows) {
  if (!windows) return !p.empty() && p[0] == '/';
  const auto slash = [](char c) { return c == '/' || c == '\\'; };
  return !p.empty() && (slash(p[0]) || (p.size() > 2 && isalpha(uint8_t(p[0])) && p[1] == ':' && slash(p[2])));
}
// scrcpy types only what Android's virtual keyboard has: Latin letters and their accents (up to U+024F).
bool latin(const std::string &s) {
  for (size_t k = 0; k < s.size(); k++) {
    const uint8_t c = uint8_t(s[k]);
    if (c < 0x20 || c == 0x7f) return false;
    if (c < 0x80) continue;
    if (c < 0xc2 || c > 0xc9 || (c == 0xc2 && uint8_t(s[k + 1]) < 0xa0) || (c == 0xc9 && uint8_t(s[k + 1]) > 0x8f)) return false;
    k++;
  }
  return true;
}
const Json kNothing(std::initializer_list<std::pair<std::string, Json>>{});
const char *const kAsleep = "Wake and unlock the phone to open this app.";
Json errorOf(const Scrcpy::Why &w) {
  Json m{{"error", w.text}};
  if (!w.key.empty()) m.set("errorKey", w.key);
  if (w.vars.kind() == Json::Object) m.set("errorVars", w.vars);
  return m;
}
AppPanel::Hooks panelOf(const PhoneViews::Hooks &h) {
  AppPanel::Hooks p;
  p.control = [&h] { return h.bridge().control; };
  p.phone = [&h]() -> std::optional<AppPanel::Phone> {
    const auto c = h.peer();
    if (!c) return std::nullopt;
    return AppPanel::Phone{c->id, c->session, c->os == "android", c->up};
  };
  p.serial = [&h] { return h.bridge().serial; };
  p.wake = [&h](int n) { h.tap(n, android::Wakeup); };
  p.power = [&h](int n, bool on) { h.power(n, on); };
  p.shell = [&h](const std::string &serial, const std::string &l, int ms, Adb::Done done) { h.shell(serial, l, ms, std::move(done)); };
  return p;
}
} // namespace

int PhoneViews::next_ = 1;

PhoneViews::PhoneViews(Clock &clock, Os os, Json settings, Hooks h, bool wayland) : clock_(clock), os_(os), wayland_(wayland), s_(std::move(settings)), h_(std::move(h)), panel_(clock, panelOf(h_)) {}

PhoneViews::~PhoneViews() {
  alive_.reset();
  for (const V &v : views_) {
    for (const int t : {v->moveTimer, v->fitTimer, v->swipeTimer}) if (t) clock_.cancel(t);
    if (v->show) v->show->stop();
  }
}

PhoneViews::V PhoneViews::find(const std::function<bool(const View &)> &f) const {
  for (const V &v : views_) if (f(*v)) return v;
  return nullptr;
}
bool PhoneViews::here(const V &v) const { return std::find(views_.begin(), views_.end(), v) != views_.end(); }
Json PhoneViews::app(const std::string &key) const {
  const Phone p = h_.phone();
  return phoneapps::find(p.apps, p.users, p.profiles, key, [this](const std::string &t) { return word(t); });
}

// ---- which windows there are ----

// The phone's sound on its own, without a window of its screen.
void PhoneViews::sound(bool on) {
  const V v = kind("sound");
  if (on && !v && !h_.bridge().serial.empty()) {
    open(Json{{"kind", "sound"}, {"title", word("Phone sound")}, {"titleKey", "Phone sound"}, {"width", 200}, {"height", 100}, {"hidden", true},
              {"opts", Json{{"video", false}, {"audio", true}, {"control", false}, {"audioSource", "output"}}}});
  } else if (!on && v) close(v->id);
}

// The phone's microphone as one here (Android 11 or later).
void PhoneViews::mic(bool on, const std::string &out) {
  const V v = find([](const View &v) { return v.kind == "mic" && !v.net; });
  if (v && on && v->sink != out) close(v->id); // another output picked: again
  else if (v && on) return;
  if (on && !h_.bridge().serial.empty()) {
    open(Json{{"kind", "mic"}, {"title", word("Phone microphone")}, {"titleKey", "Phone microphone"}, {"width", 200}, {"height", 100}, {"hidden", true}, {"sink", out},
              {"opts", Json{{"video", false}, {"audio", true}, {"control", false}, {"audioSource", "mic"}}}});
  } else if (!on && v) close(v->id);
}

// The sound the phone captures itself.
void PhoneViews::netSound(bool on) {
  const V v = kind("netsound");
  if (on && !v) open(Json{{"kind", "netsound"}, {"title", word("Phone sound")}, {"titleKey", "Phone sound"}, {"width", 200}, {"height", 100}, {"hidden", true}});
  else if (!on && v) close(v->id);
}

// An iPhone's microphone, which its app captures.
void PhoneViews::netMic(bool on, const std::string &out) {
  const V v = find([](const View &v) { return v.kind == "mic" && v.net; });
  if (v && on && v->sink != out) close(v->id);
  else if (v && on) return;
  if (on) open(Json{{"kind", "mic"}, {"net", true}, {"title", word("Phone microphone")}, {"titleKey", "Phone microphone"}, {"width", 200}, {"height", 100}, {"hidden", true}, {"sink", out}});
  else if (v) close(v->id);
}

static Json pieces(const Json &p, size_t most) {
  Json l = Json::List{};
  for (const Json &x : p.list()) if (x.kind() == Json::String && l.list().size() < most) l.push(x);
  return l;
}
void PhoneViews::netMicAudio(const Json &m) {
  const Json p{{"codec", "pcm"}, {"p", pieces(m["p"], 20)}};
  for (const V &v : std::vector<V>(views_)) if (v->kind == "mic" && v->net) send(*v, "netaudio", p);
}
void PhoneViews::netAudio(const Json &m) {
  const Json p{{"codec", m["codec"].is("pcm") ? "pcm" : "opus"}, {"p", pieces(m["p"], 10)}};
  for (const V &v : std::vector<V>(views_)) if (v->kind == "netsound" || (v->native && v->show && v->options["audio"])) send(*v, "netaudio", p);
}

bool PhoneViews::nativeScreenSound() const {
  return find([](const View &v) { return v.kind == "screen" && v.native && v.show && !v.show->closed() && v.options["audio"]; }) != nullptr;
}
bool PhoneViews::screenWithSound() const {
  return find([](const View &v) { return v.kind == "screen" && v.show && v.options["audio"]; }) != nullptr;
}
bool PhoneViews::anyAdb() const {
  return find([](const View &v) { return !v.native && !v.net && v.usb.empty() && !v.relay && v.kind != "netsound"; }) != nullptr;
}

Json PhoneViews::list() const {
  Json l = Json::List{};
  for (const V &v : views_) {
    if (hiddenKind(*v)) continue;
    Json o{{"id", v->id}, {"kind", v->kind}, {"app", v->app.empty() ? Json() : Json(v->app)}, {"title", v->title}, {"facing", v->facing.empty() ? Json() : Json(v->facing)}, {"torch", v->torch}};
    if (v->kind == "camera") o.set("quality", camMax_ ? camMax_ : 1920);
    o.set("screenOff", v->screenOff), o.set("native", v->native);
    if (os_ == Mac) o.set("usb", !v->usb.empty());
    o.set("shown", !v->gone && v->win->visible()), o.set("error", v->error);
    l.push(std::move(o));
  }
  return l;
}

Json PhoneViews::all() const {
  Json l = Json::List{};
  for (const V &v : views_) {
    if (hiddenKind(*v) || v->gone) continue;
    Json o{{"id", v->id}, {"kind", v->kind}, {"app", v->app}, {"title", v->title}, {"focused", v->win->focused()}, {"native", v->native}, {"relay", bool(v->relay)}, {"usb", !v->usb.empty()}};
    if (v->size) o.set("size", Json{{"width", double(v->size->first)}, {"height", double(v->size->second)}});
    l.push(std::move(o));
  }
  return l;
}

bool PhoneViews::focused() const {
  return find([this](const View &v) { return live(v) && v.win->focused(); }) != nullptr;
}

bool PhoneViews::blocksEdge(const std::string &side) const {
  if (side.empty()) return focused();
  return find([&](const View &v) {
    if (!live(v) || !v.win->focused()) return false;
    const auto b = v.win->box(false);
    // On Wayland a window doesn't know where it is (always 0, 0): it can't be said to reach the side.
    if (os_ == Linux && wayland_ && !b.x && !b.y) return false;
    const auto d = h_.display(b);
    constexpr int edge = 3;
    if (side == "left") return b.x <= d.x + edge;
    if (side == "right") return b.x + b.w >= d.x + d.w - edge;
    if (side == "top") return b.y <= d.y + edge;
    return side == "bottom" && b.y + b.h >= d.y + d.h - edge;
  }) != nullptr;
}

std::shared_ptr<PhoneShow> PhoneViews::usbSession(const std::string &udid) const {
  const V v = find([&](const View &v) { return v.usb == udid && v.show && !v.show->closed(); });
  return v ? v->show : nullptr;
}

void PhoneViews::front(View &v) {
  if (v.gone) return;
  if (v.win->minimized()) v.win->restore();
  v.win->show(), v.win->focus();
}

// An iPhone whose cable is on a computer of ours, whichever one its app is connected to.
bool PhoneViews::openCable(const std::string &phone, const std::string &name) {
  const Json c = h_.cable ? h_.cable(phone) : Json();
  if (!c) return false;
  if (c["relay"]) {
    Json r = c["relay"];
    r.set("name", name);
    return openRelay(r), true;
  }
  const std::string udid = c["udid"].s();
  if (const V v = find([&](const View &v) { return v.usb == udid; })) return front(*v), true;
  if (h_.usbScreen) h_.usbScreen(udid);
  const int h = std::min(860, h_.screen().h - 80);
  open(Json{{"kind", "screen"}, {"usb", udid}, {"title", name.empty() ? "iPhone" : name}, {"titleKey", ""}, {"width", whole((os_ == Linux ? h - kBar : h) * 9 / 19.5)}, {"height", h},
            {"opts", Json{{"maxSize", 0}, {"videoBitRate", 12000000}, {"control", c["control"]}}}});
  return true;
}

// Through another computer. One window for each.
void PhoneViews::openRelay(const Json &relay) {
  if (!relay["host"] || !relay["id"]) return;
  if (const V v = find([&](const View &v) { return v.relay && v.relay["id"].text() == relay["id"].text(); })) return front(*v);
  const int h = std::min(860, h_.screen().h - 80);
  open(Json{{"kind", "screen"}, {"relay", relay}, {"title", relay["name"] ? relay["name"] : Json("iPhone")}, {"titleKey", ""}, {"width", whole((os_ == Linux ? h - kBar : h) * 9 / 19.5)}, {"height", h}, {"opts", kNothing}});
}

void PhoneViews::openScreen() { h_.wifi ? h_.wifi(safe([this] { screenNow(); })) : screenNow(); }
void PhoneViews::openApp(const std::string &key, const std::string &name) { h_.wifi ? h_.wifi(safe([=] { appNow(key, name); })) : appNow(key, name); }

void PhoneViews::screenNow() {
  if (const V v = kind("screen")) return front(*v);
  const Json info = h_.phone().info, d = info["display"] ? info["display"] : Json{{"w", 1080}, {"h", 2400}};
  const auto [cw, ch] = chrome();
  const int h = std::min(860, h_.screen().h - 80);
  const int w = whole((h - ch) * std::min(d["w"].num(), d["h"].num()) / std::max(d["w"].num(), d["h"].num())) + cw;
  const auto cur = h_.peer();
  const bool named = cur && contains(*cur);
  const std::string name = named ? cur->name : word("Phone"), titleKey = named ? "" : "Phone";
  const bool ios = cur && cur->os == "ios";
  if (ios && os_ == Mac) return openIos(name, titleKey, w, h);
  // Its cable is on a Mac of ours: its screen through that, not its Share Screen.
  const Json cable = ios && h_.cable ? h_.cable(cur->id) : Json();
  if (cable["relay"]) {
    Json r = cable["relay"];
    r.set("name", name);
    return openRelay(r);
  }
  if (cable["udid"]) {
    if (h_.usbScreen) h_.usbScreen(cable["udid"].s());
    open(Json{{"kind", "screen"}, {"usb", cable["udid"]}, {"title", name}, {"titleKey", titleKey}, {"width", w}, {"height", h}, {"opts", Json{{"maxSize", 0}, {"videoBitRate", 12000000}, {"control", cable["control"]}}}});
    return;
  }
  open(Json{{"kind", "screen"}, {"native", h_.bridge().native}, {"title", name}, {"titleKey", titleKey}, {"width", w}, {"height", h}, {"opts", options("screen")}});
}

// The Mac's: an iPhone's by its cable, or as it shares it itself.
void PhoneViews::openIos(const std::string &title, const std::string &titleKey, int w, int h) {
  const auto cur = h_.peer();
  const bool ios = cur && cur->os == "ios";
  if (const V v = find([&](const View &v) { return v.kind == "screen" && (!v.usb.empty() || v.relay || ios); })) return front(*v);
  const auto one = [this, titleKey](Json more, const std::string &title, int w, int h) {
    Json o{{"kind", "screen"}, {"title", title}, {"titleKey", titleKey}, {"width", w}, {"height", h}};
    for (const auto &[k, x] : more.map()) o.set(k, x);
    open(std::move(o));
  };
  const auto usb = [](const Json &udid, const Json &control) {
    return Json{{"usb", udid}, {"titleKey", ""}, {"opts", Json{{"maxSize", 0}, {"videoBitRate", 12000000}, {"control", control}}}};
  };
  const auto native = [this] { return Json{{"native", true}, {"opts", options("screen")}}; };
  const std::string name = cur ? cur->name : "";
  if (h_.cable) {
    const Json c = ios ? h_.cable(cur->id) : Json();
    const std::string called = title.empty() ? name : title;
    const int cw = w ? w : 397, ch = h ? h : 860;
    if (c["relay"]) {
      Json r = c["relay"];
      r.set("name", name);
      return one(Json{{"relay", r}, {"opts", kNothing}}, called, cw, ch);
    }
    if (!c) return ios ? one(native(), called, cw, ch) : void();
    if (h_.usbScreen) h_.usbScreen(c["udid"].s());
    return one(usb(c["udid"], c["control"]), called.empty() ? "iPhone" : called, cw, ch);
  }
  if (!h_.iphones) return;
  h_.iphones(safe([=](const Json &there) {
    const int hh = h ? h : std::min(860, h_.screen().h - 80);
    const int ww = w ? w : whole(hh * (h_.phone().info["platform"].is("ipados") ? 3.0 / 4 : 9 / 19.5));
    const Json &it = there.at(0);
    if (it && h_.usbScreen) h_.usbScreen(it["id"].s());
    if (it) return one(usb(it["id"], it["control"]), title.empty() ? it["name"].s() : title, ww, hh);
    if (const auto now = h_.peer(); now && now->os == "ios") one(native(), title.empty() ? now->name : title, ww, hh);
  }));
}

// Its window opens hidden: the picture goes to the Camera tab and the virtual camera. Closing the window only hides it.
void PhoneViews::openCamera(const Json &o) {
  const Json &set = s_["camera"]["on"];
  if (set.kind() == Json::Bool && !set) return; // Camera is off here: the phone's Camera page says so
  const std::string want = o["facing"].is("front") ? "front" : o["facing"].is("back") ? "back" : "";
  const V v = find([](const View &v) { return v.kind == "camera" && !v.ending; });
  if (const Json &q = o["quality"]; q.is(1280) || q.is(1920) || q.is(3840)) {
    const int was = camMax_ ? camMax_ : 1920;
    camMax_ = q.i();
    if (v && was != camMax_) flip(v, v->facing);
    return h_.change();
  }
  if (v && o["do"]) return camDo(*v, o["do"].s());
  if (o["do"]) return;
  if (v) {
    if (!want.empty() && want != v->facing) flip(v, want);
    if (o["show"]) front(*v);
    return;
  }
  const std::string facing = want.empty() ? "back" : want;
  const auto cur = h_.peer();
  const std::string titleName = cur ? cur->name : "", titleKey = titleName.empty() ? "Phone Camera" : "{name} Camera";
  const auto [cw, ch] = chrome();
  const V n = open(Json{{"kind", "camera"}, {"title", word(titleKey, Json{{"name", titleName}})}, {"titleKey", titleKey}, {"titleName", titleName}, {"width", 854 + cw}, {"height", 480 + ch},
                        {"opts", cameraOptions(facing, o["size"])}, {"hidden", !o["show"]}});
  if (!n) return;
  n->facing = facing;
  h_.change(); // with its facing
}

void PhoneViews::camDo(View &v, const std::string &what) {
  const auto s = v.show;
  if (!s) return;
  if (what == "torch") {
    v.torch = !v.torch;
    s->setTorch(v.torch);
    send(v, "opts", Json{{"torch", v.torch}});
    h_.change();
  } else if (what == "zoomIn") s->simple(Scrcpy::ZoomIn);
  else if (what == "zoomOut") s->simple(Scrcpy::ZoomOut);
}

Json PhoneViews::cameraOptions(const std::string &facing, const Json &size) const {
  Json cam{{"videoSource", "camera"}, {"cameraFacing", facing}, {"cameraFps", 30}, {"maxSize", camMax_ ? camMax_ : 1920}};
  const std::string &s = size.s();
  const size_t x = s.find('x');
  const auto digits = [](const std::string &d) { return d.size() >= 2 && d.size() <= 5 && std::all_of(d.begin(), d.end(), [](char c) { return c >= '0' && c <= '9'; }); };
  if (x != std::string::npos && digits(s.substr(0, x)) && digits(s.substr(x + 1))) cam.set("cameraSize", size);
  return options("camera", cam);
}

// The other camera in the same window: the phone lets go of one a moment after its session ends, and a session started before that can't
// open the other.
void PhoneViews::flip(const V &v, const std::string &facing) {
  v->facing = facing, v->error.clear();
  const int token = ++v->flips;
  const auto old = std::exchange(v->show, nullptr); // first: its end isn't the window's
  v->shown = 0;
  if (old) old->stop();
  h_.tell();
  h_.change();
  flipTry(v, facing, token, 0);
}

void PhoneViews::flipTry(const V &v, const std::string &facing, int token, int attempt) {
  clock_.after(1200 + attempt * 1000, safe([=] {
    if (v->flips != token || v->gone) return;
    start(v, cameraOptions(facing), safe([=](const Why *e) {
      if (!e) return;
      v->error = e->text;
      if (attempt < 2) return flipTry(v, facing, token, attempt + 1);
      h_.change();
    }));
  }));
}

Json PhoneViews::cameraState() const {
  const Json &set = s_["camera"]["on"];
  if (set.kind() == Json::Bool && !set) return Json{{"on", false}, {"facing", Json()}, {"error", "Camera is off on this computer: turn it on in TwinDesk’s Camera tab there"}, {"virtual", false}};
  const V v = find([](const View &v) { return v.kind == "camera" && !v.ending; });
  return Json{{"on", v != nullptr}, {"facing", v ? Json(v->facing) : Json()}, {"error", v ? v->error : ""}, {"virtual", h_.vcam && h_.vcam()}};
}

void PhoneViews::appNow(const std::string &key, const std::string &name) {
  if (const V v = find([&](const View &v) { return v.kind == "app" && v.app == key; })) {
    const bool dark = phone_()["keepPanelOff"].yes(), over = v->show && v->show->closed();
    if (!v->ending && !over && (os_ != Mac || (v->keepOff == dark && !(v->started && !v->size && !(v->show && v->show->pictured()))))) {
      front(*v);
      if (os_ == Mac && dark) resumeDark(v);
      return;
    }
    close(v->id);
  }
  // At least 2 pixels for each point; the dpi keeps the app's text as big as this computer's.
  const double scale = std::max(2.0, h_.screen().scale ? h_.screen().scale : 1.0);
  const auto [cw, ch] = chrome();
  const int w = 412, h = 860 - ch;
  const auto [dw, dh] = phoneapps::size(w * scale, h * scale);
  const double density = os_ == Windows ? (phone_()["appDensity"] ? phone_()["appDensity"].num() : 100) / 100 : 1;
  std::string title = name;
  if (title.empty()) title = app(key)["name"].s();
  if (title.empty()) title = key;
  open(Json{{"kind", "app"}, {"app", key}, {"title", title}, {"width", w + cw}, {"height", h + ch},
            {"opts", options("app", Json{{"newDisplay", std::to_string(dw) + "x" + std::to_string(dh) + "/" + std::to_string(whole(160 * scale * density))}})}});
}

// Wakes the phone (one that's unlocked answers at once), and opens the app once it's unlocked and wireless debugging is back: Xiaomi's
// drop it while locked.
void PhoneViews::openNotified(const std::string &key, const std::string &name) {
  if (key.empty() || !h_.peer()) return;
  if (os_ == Mac && phone_()["keepPanelOff"]) return openApp(key, name);
  const auto n = notified_ = std::make_shared<Notified>(Notified{key, name, clock_.now()});
  h_.send(Json{{"t", "phone.wake"}});
  clock_.after(2000, safe([this, n] { // an older app doesn't answer
    if (notified_ != n || n->answered) return;
    n->unlocked = true;
    notified();
  }));
}

void PhoneViews::notified() {
  const auto n = notified_;
  if (!n || !n->unlocked) return;
  if (clock_.now() - n->at > kNotified) return notified_.reset();
  const auto cur = h_.peer();
  const Bridge b = h_.bridge();
  if ((b.state != "ready" || b.serial.empty()) && !(cur && cur->transport == "ble" && h_.noAdb)) return;
  notified_.reset();
  std::string name;
  if (os_ == Linux) {
    const Json apps = h_.phone().apps;
    for (const Json &x : apps.list()) if (x["id"].is(n->key)) { name = x["name"].s(); break; }
  } else name = app(n->key)["name"].s();
  if (name.empty()) name = n->name;
  if (name.empty() && os_ == Mac) name = n->key;
  openApp(n->key, name);
}

void PhoneViews::screenAct(const std::string &key) {
  if (key != "rotate" && key != "screenPower") return;
  const V v = find([](const View &v) { return v.kind == "screen" && !v.ending; });
  if (!v) return;
  input(v, Json{{"t", "nav"}, {"key", key}});
  h_.change();
}

void PhoneViews::close(int id) {
  const V v = find([id](const View &v) { return v.id == id; });
  if (!v || v->gone) return;
  v->ending = true;
  v->win->close();
}

void PhoneViews::closeAway() {
  for (const V &v : std::vector<V>(views_)) if ((v->kind == "screen" || v->kind == "app" || v->kind == "camera") && !v->relay && v->usb.empty()) close(v->id);
}
void PhoneViews::closeAll() {
  if (os_ == Mac) releasePanel();
  for (const V &v : std::vector<V>(views_)) close(v->id);
}

// ---- what happens around it ----

void PhoneViews::message(const Json &m) {
  const Json &t = m["t"];
  if (t.is("phone.activeApp") && m["pkg"].kind() == Json::String) active_ = js::cut(m["pkg"].s(), 200), a11y_ = true;
  if (t.is("phone.awake")) {
    const auto n = notified_;
    if (!n) return;
    n->answered = true;
    if (!m["unlocked"]) {
      const auto cur = h_.peer();
      if (m["waiting"]) h_.popup("away", "Unlock " + (cur && contains(*cur) ? cur->name : "the phone") + " to open " + (n->name.empty() ? "the app" : n->name));
      return;
    }
    n->unlocked = true;
    notified();
  }
  const bool shut = m["open"].kind() == Json::Bool && !m["open"];
  const auto end = [this](bool all) { for (const V &v : std::vector<V>(views_)) if (all ? !hiddenKind(*v) : v->kind == "camera") close(v->id); };
  if (t.is("phone.camera")) shut ? end(false) : openCamera(Json{{"facing", m["facing"]}});
  if (t.is("phone.mirror")) shut ? end(true) : openScreen();
}

void PhoneViews::closed() {
  notified_.reset();
  active_.clear(), a11y_ = false;
  if (os_ == Mac && panel_.stale()) releasePanel();
}

void PhoneViews::bridged() {
  if (os_ == Mac && panel_.stale()) releasePanel();
  notified();
}

void PhoneViews::dropped(int id, const Json &paths) {
  const V from = find([id](const View &v) { return v.id == id; });
  const auto cur = h_.peer();
  if (!from || from->gone || paths.list().empty() || !cur) return;
  std::vector<std::string> l;
  for (const Json &p : paths.list()) {
    if (p.kind() == Json::String && absolute(p.s(), os_ == Windows) && l.size() < 1000 && !h_.ours(id, p.s())) l.push_back(p.s());
  }
  const std::string name = h_.files(l);
  if (!name.empty()) h_.popup("away", "Sending " + name + " to " + cur->name);
}

// ---- one window ----

std::pair<int, int> PhoneViews::chrome() const { return {os_ == Windows && controls() == "side" ? kPanel : 0, kBar}; }

Json PhoneViews::options(const std::string &kind, const Json &extra) const {
  const Json &ph = phone_();
  const auto yes = [&](const char *k) { return js::truthy(ph[k]); };
  // direct: Skip adbd over wireless debugging; lowLatency: the encoder's own.
  Json o{{"video", true}, {"control", true}, {"maxFps", ph["fps"] ? ph["fps"] : Json(60)}, {"videoBitRate", (ph["bitrateMbps"] ? ph["bitrateMbps"].num() : 8) * 1000000}, {"direct", yes("direct")}, {"lowLatency", yes("lowLatency")}};
  o.set("audio", kind == "screen" && yes("sound"));
  if (kind == "screen") o.set("maxSize", ph["maxSize"] ? ph["maxSize"] : Json(0));
  else o.set("flex", kind == "app");
  if (ph["engine"].is("own")) o.set("own", true); // the phone's TwinDesk, not scrcpy's server
  o.set("stayAwake", true); // an app's display doesn't end with the phone's screen
  for (const auto &[k, v] : extra.map()) o.set(k, v);
  return o;
}

PhoneViews::V PhoneViews::open(Json o) {
  const std::string kind = o["kind"].s(), usb = o["usb"].s();
  const bool native = o["native"].yes(), net = o["net"].yes(), relay = bool(o["relay"]);
  // While away a phone may keep its screen, apps and camera closed; it refuses them itself too.
  if (h_.gate && !relay && usb.empty() && (kind == "screen" || kind == "app" || kind == "camera") && !h_.gate()) return nullptr;
  if (h_.bridge().serial.empty() && kind != "netsound" && !net && !native && !relay && usb.empty()) {
    if (kind != "mic" && h_.noAdb) {
      Json w = o;
      if (!w.has("titleKey")) w.set("titleKey", "");
      if (!w.has("titleName")) w.set("titleName", "");
      if (!w.has("hidden")) w.set("hidden", false);
      w.erase("native");
      if (h_.noAdb(w)) return nullptr;
    }
    return h_.popup("home", "Set up wireless debugging on the Phone page first"), nullptr;
  }
  const V v = std::make_shared<View>();
  v->id = next_++, v->kind = kind, v->app = o["app"].s(), v->title = o["title"].s(), v->sink = o["sink"].s(), v->usb = usb;
  v->native = native, v->net = net, v->relay = o["relay"], v->hidden = bool(o["hidden"]), v->chrome = chrome();
  const int w = o["width"].i(), h = o["height"].i();
  if (kind == "app") v->shape.emplace(std::make_pair(double(w - v->chrome.first), double(h - v->chrome.second)));
  Json how{{"kind", kind}, {"title", v->title}, {"titleKey", o["titleKey"].s()}, {"titleName", o["titleName"].s()}, {"width", w}, {"height", h}, {"inside", os_ == Linux}};
  if (kind == "app") how.set("app", v->app);
  if (kind == "mic") how.set("sink", v->sink);
  if (os_ == Windows) how.set("controls", controls());
  v->win = h_.window(v->id, how);
  views_.push_back(v);
  if (os_ != Linux) send(*v, "opts", opts(*v));
  h_.change();
  if (kind == "netsound" || net || !here(v)) return v;
  start(v, o["opts"], safe([this, v](const Why *e) {
    if (!e) return;
    if (os_ == Mac && panel_.remove(v->id)) sendOpts();
    if (os_ == Mac && v->kind == "app" && v->show) v->show->stop();
    if (h_.log) h_.log("[phone] " + v->kind + " window: " + e->text);
    send(*v, "status", errorOf(*e));
  }));
  return v;
}

bool PhoneViews::window(int id, const std::string &what) {
  const V v = find([id](const View &v) { return v.id == id; });
  if (!v || v->gone) return true;
  const bool picture = v->kind == "screen" || v->kind == "camera";
  if (what == "shown") {
    if (!std::exchange(v->hidden, true)) v->win->show();
  } else if (what == "loaded") {
    if (std::exchange(v->ready, true)) return true;
    for (const auto &[to, m] : std::exchange(v->queue, {})) v->win->send(to, m);
    Json m;
    if (os_ == Linux) m = Json{{"panel", on("panel")}};
    if (v->kind == "app") m.kind() == Json::Object ? m.set("minimized", v->win->minimized()) : void(m = Json{{"minimized", v->win->minimized()}});
    if (m) v->win->send("opts", m);
  } else if (what == "focus" || what == "blur") {
    if (os_ != Mac) h_.focus();
  } else if (what == "moved") { // to or off the side that's crossed
    if (os_ == Windows) h_.focus();
    if (os_ == Linux && !v->moveTimer) v->moveTimer = clock_.after(120, safe([this, v] { v->moveTimer = 0, h_.focus(); }));
  } else if (what == "resize") {
    if (os_ == Linux && picture) resized(v);
  } else if (what == "resized") {
    if (os_ != Linux && picture) fit(*v, true);
  } else if (what == "minimize" || what == "restore" || what == "show") {
    if (v->kind == "app") send(*v, "opts", Json{{"minimized", v->win->minimized()}});
    if (v->kind == "camera" && what == "show") h_.change();
  } else if (what == "close") {
    if (v->kind != "camera" || v->ending || quitting_) return true;
    v->win->hide(); // the camera stops with Camera's switch
    h_.change();
    return false;
  } else if (what == "closed") {
    v->gone = true;
    for (int *t : {&v->moveTimer, &v->swipeTimer}) if (*t && (os_ != Linux || t == &v->moveTimer)) clock_.cancel(std::exchange(*t, 0));
    if (os_ == Mac && panel_.remove(v->id)) sendOpts();
    if (os_ != Linux && v->screenOff && v->show && !v->show->closed()) v->show->setDisplayPower(true);
    if (v->show) v->show->stop();
    h_.gone(id);
    views_.erase(std::find(views_.begin(), views_.end(), v));
    clock_.after(0, [v] {}); // its window is still saying this
    h_.change();
  }
  return true;
}

void PhoneViews::send(View &v, const std::string &what, Json m) {
  if (v.gone) return;
  if (!v.ready) return v.queue.emplace_back(what, std::move(m)), void();
  v.win->send(what, m);
}

// Linux doesn't say when a drag ends: a pause does.
void PhoneViews::resized(const V &v) {
  if (v->fitTimer) clock_.cancel(std::exchange(v->fitTimer, 0));
  const auto b = v->win->box(true);
  // Our own size, or the window manager's answer a few pixels off (borders, fractional scaling): fitting that again never ended.
  if (v->fitted && std::abs(v->fitted->first - b.w) <= kSlack && std::abs(v->fitted->second - b.h) <= kSlack) return;
  if (v->tries >= 2 && clock_.now() - v->fitAt < 500) return; // it wants another size: its size, then
  v->fitTimer = clock_.after(140, safe([this, v] { v->fitTimer = 0, fit(*v, true); }));
}

void PhoneViews::fit(View &v, bool keepHeight) {
  if (!v.size || v.gone || v.win->maximized() || v.win->full()) return;
  const bool inside = os_ != Windows;
  const int cw = inside ? 0 : v.chrome.first, ch = kBar, slack = os_ == Linux ? 2 : 1;
  const auto b = v.win->box(inside);
  const double a = double(v.size->first) / v.size->second;
  int w, h;
  if (keepHeight) h = inside ? std::max(200, b.h - ch) : b.h - ch, w = whole(h * a);
  else {
    const int l = std::max(b.w - cw, b.h - ch);
    w = a >= 1 ? l : whole(l * a), h = a >= 1 ? whole(l / a) : l;
  }
  w += cw, h += ch;
  if (std::abs(b.w - w) > slack || std::abs(b.h - h) > slack) {
    if (os_ == Linux) v.tries = clock_.now() - v.fitAt < 500 ? v.tries + 1 : 1, v.fitAt = clock_.now(), v.fitted = {w, h};
    v.win->place({b.x, b.y, w, h}, inside);
  } else v.fitted = {b.w, b.h};
  if (os_ == Mac) return v.win->ratio(a, ch);
  if (os_ == Linux) { // each is a new hint, which some window managers answer with a resize
    const double r = std::floor(double(w) / h * 1000 + 0.5) / 1000;
    if (std::exchange(v.ratio, r) == r) return;
  }
  v.win->ratio(double(w) / h, 0);
}

// ---- its picture ----

std::shared_ptr<PhoneShow> PhoneViews::make(const V &v, const Json &options, const std::string &serial) {
  Want w;
  w.kind = v->relay ? "relay" : !v->usb.empty() ? "usb" : v->native ? "native" : "adb";
  w.serial = serial, w.usb = v->usb, w.relay = v->relay, w.options = options;
  if (w.kind == "adb" && h_.bridge().via == "wifi") w.options.set("opus", true); // a tenth of raw's traffic
  const int n = ++shows_;
  ShowHooks h; // it's the window's, which mustn't be kept by it
  const auto its = [this, weak = std::weak_ptr<View>(v)](auto fn) {
    return safe([weak, fn](auto &&...a) { if (const V v = weak.lock()) fn(v, a...); });
  };
  h.waiting = its([this](const V &v) {
    constexpr const char *tap = "Tap Start on the phone to share its screen";
    if (v->native) send(*v, "status", Json{{"error", tap}, {"errorKey", tap}});
  });
  h.size = its([this](const V &v, uint32_t w, uint32_t t) {
    if (!t) return;
    v->size = {w, t};
    if (os_ != Mac) h_.focus(); // its edges hold the pointer now
    send(*v, "size", Json{{"width", w}, {"height", t}});
    if (h_.sized) h_.sized(v->id);
    const bool turns = on("autoRotate");
    if (v->kind == "app") {
      std::optional<PhoneWindow::Box> b;
      if (!v->gone && !v->win->full() && !v->win->maximized()) b = v->win->box(true);
      if (const auto to = v->shape->sized(w, t, turns, b)) v->win->place(*to, true);
    } else if (v->kind == "camera" || turns || !v->shaped) fit(*v, false);
    v->shaped = true;
  });
  h.noOpus = its([this](const V &v) { if (v->kind == "sound" || v->kind == "mic") close(v->id); }); // the bridge's next look opens it again
  h.closed = its([this, n](const V &v, const Why &why) {
    if (v->shown != n) return; // one that a flip replaced
    if (os_ != Mac) clock_.after(0, safe([this] { h_.focus(); })); // the edges cross again
    v->frame.reset();
    if (os_ == Mac && panel_.remove(v->id)) sendOpts();
    Json m{{"closed", why.text}};
    if (!why.key.empty()) m.set("closedKey", why.key);
    if (why.vars.kind() == Json::Object) m.set("closedVars", why.vars);
    send(*v, "status", m);
    if (v->kind == "camera" && why.text != "stopped") v->error = why.text, h_.change();
  });
  v->options = w.options, v->shown = n, v->hid = {};
  v->show = h_.show(v->id, *v->win, w, std::move(h));
  if (v->native) clock_.after(0, safe([this] { h_.sound(); })); // its sound, when this plays it
  return v->show;
}

void PhoneViews::start(const V &v, Json options, Done done) {
  const std::string serial = h_.bridge().serial;
  if (os_ == Mac) return beginMac(v, std::move(options), serial, std::move(done));
  if (v->native || v->relay || !v->usb.empty() || !serial.empty()) return begin(v, std::move(options), serial, std::move(done));
  // Between two serials: the next one.
  h_.waitSerial(60000, safe([this, v, options = std::move(options), done = std::move(done), flips = v->flips](const std::string &serial) {
    if (v->gone || !here(v) || v->show || v->flips != flips) return done(nullptr);
    if (!serial.empty()) return begin(v, options, serial, done);
    const Why late{"The phone connection did not come back in time.", "", Json()};
    done(&late);
  }));
}

void PhoneViews::startApp(const V &v, const std::shared_ptr<PhoneShow> &s, const std::string &serial, const std::string &maker, std::function<bool()> live) {
  phoneapps::Start a;
  a.app = v->app, a.maker = maker, a.live = std::move(live);
  for (const std::string &l : s->lines()) if (!a.display) a.display = phoneapps::displayId(l);
  a.scrcpy = [s](const std::string &app) { s->startApp(app); };
  a.shell = [this, serial](const std::string &l, int ms, Adb::Done done) { h_.shell(serial, l, ms, safe(std::move(done))); };
  a.wait = [this](int ms, std::function<void()> fn) { clock_.after(ms, safe(std::move(fn))); };
  a.fail = [this, v](const std::string &key) { send(*v, "status", Json{{"error", key}, {"errorKey", key}}); };
  if (os_ == Mac && v->keepOff) {
    a.done = safe([this, v, s, live = a.live, panel = v->panel] { darkAfterFrame(v, s, panel, live, [](bool) {}); });
  }
  phoneapps::start(std::move(a));
}

void PhoneViews::begin(const V &v, Json options, const std::string &serial, Done done) {
  const auto s = make(v, options, serial);
  const std::string via = v->native || v->relay || !v->usb.empty() ? "" : h_.bridge().via;
  s->start(safe([this, v, s, serial, via, done = std::move(done)](const Why *e) {
    if (e) return done(e);
    v->started = true;
    // An app on a phone that's asleep waited for a picture that never came. One that's awake ignores it.
    if (v->kind == "app" && !v->native) s->button(android::Wakeup);
    if (v->kind == "app") {
      clock_.after(300, safe([this, v, s, serial] {
        const auto live = [this, v, s] { return here(v) && v->show == s && !v->ending && !s->closed() && !v->gone; };
        if (live()) startApp(v, s, serial, h_.phone().info["maker"].s(), live);
      }));
    }
    send(*v, "status", Json{{"ready", true}, {"via", via.empty() ? Json() : Json(via)}});
    if (os_ == Linux) send(*v, "opts", opts(*v));
    done(nullptr);
  }));
}

// The Mac's can leave the phone dark: an app's window waits until the phone is unlocked, and the phone's panel goes off once the app has
// drawn in it.
void PhoneViews::beginMac(const V &v, Json options, const std::string &serial, Done done) {
  const bool app = v->kind == "app", dark = app && !v->native && phone_()["keepPanelOff"].yes();
  const auto owner = app && !v->native && !dark ? panel_.capture() : std::nullopt;
  v->keepOff = dark;
  if (dark) options.set("powerOn", false), options.set("keepActive", true);
  const auto s = make(v, options, serial);
  const std::string via = v->native || v->relay || !v->usb.empty() ? "" : h_.bridge().via;
  const AppPanel::Held panel = dark ? panel_.begin(v->id) : nullptr;
  v->panel = panel;
  const auto current = [this, v, s, serial] { return here(v) && v->show == s && !v->ending && !s->closed() && h_.bridge().serial == serial && !v->gone; };
  const auto live = [this, current, dark, panel] { return current() && (!dark || panel_.owns(panel)); };
  const auto unlocked = [=](std::function<void()> then) {
    const auto no = [=] {
      const Why asleep{kAsleep, kAsleep, Json()};
      done(current() ? &asleep : nullptr);
    };
    if (!panel) return void(clock_.after(0, safe(no)));
    panel_.waitUnlocked(panel, live, safe([this, v] { showUnlock(*v); }), safe([=](bool ok) { ok ? then() : no(); }));
  };
  const auto go = [=] {
    if (app && !live()) return done(nullptr);
    if (owner && !panel_.wake(*owner)) return s->stop(), done(nullptr);
    s->start(safe([=](const Why *e) {
      if (e) return done(e);
      if (app && !live()) return s->stop(), done(nullptr);
      v->started = true;
      send(*v, "status", Json{{"ready", true}, {"via", via.empty() ? Json() : Json(via)}});
      if (!app) return done(nullptr);
      if (!dark && !v->native && !owner) s->button(android::Wakeup);
      const std::string maker = h_.phone().info["maker"].s();
      clock_.after(300, safe([=] {
        if (!live()) return done(nullptr);
        const auto run = [=] {
          if (live()) startApp(v, s, serial, maker, live);
          done(nullptr);
        };
        dark ? unlocked(run) : run();
      }));
    }));
  };
  dark ? unlocked(go) : go();
}

void PhoneViews::showUnlock(View &v) { send(v, "status", Json{{"error", kAsleep}, {"errorKey", kAsleep}}); }

void PhoneViews::darkAfterFrame(const V &v, const std::shared_ptr<PhoneShow> &s, AppPanel::Held panel, AppPanel::Live live, std::function<void(bool)> done) {
  if (!live() || panel_.off()) return done(false);
  const auto display = [s]() -> std::optional<int> {
    for (const std::string &l : s->lines()) if (const auto d = phoneapps::displayId(l)) return d;
    return std::nullopt;
  };
  panel_.waitForApp(h_.bridge().serial, v->app.substr(0, v->app.find('@')), display, live, safe([=](bool ok) {
    if (!ok || !live()) return done(false);
    v->frame = panel;
    send(*v, "status", Json{{"appFrame", s->id()}}); // it says so once it has drawn the next one
    s->simple(Scrcpy::ResetVideo);
    done(true);
  }));
}

// Its window was brought to the front again.
void PhoneViews::resumeDark(const V &v) {
  const auto s = v->show;
  const auto panel = v->panel;
  const auto live = [this, v, s, panel] { return here(v) && v->show == s && !v->ending && s && !s->closed() && panel_.owns(panel); };
  if (!live()) return;
  panel_.retry(panel);
  if (!s->pictured() || v->resuming) return;
  v->frame.reset();
  v->resuming = true;
  panel_.waitUnlocked(panel, live, safe([this, v] { showUnlock(*v); }), safe([=](bool ok) {
    if (!ok) {
      if (live()) showUnlock(*v);
      v->resuming = false;
      return;
    }
    darkAfterFrame(v, s, panel, live, [=](bool did) {
      if (!did && live()) s->simple(Scrcpy::ResetVideo);
      v->resuming = false;
    });
  }));
}

void PhoneViews::panelPreferenceChanged() {
  applyOpts();
  if (!phone_()["keepPanelOff"].yes()) return;
  for (const V &v : std::vector<V>(views_)) {
    if (v->kind == "app" && !v->keepOff && ((v->show && v->show->closed()) || (v->started && !(v->show && v->show->pictured())))) openApp(v->app, v->title);
  }
}

// ---- its switches ----

Json PhoneViews::opts(const View &v) const {
  Json o{{"enterSends", on("enterSends")}, {"autoRotate", on("autoRotate")}, {"arrowSwipe", phone_()["arrowSwipe"].yes()}};
  o.set("screenOff", v.screenOff || (os_ == Mac && !v.native && (v.kind == "app" || v.kind == "screen") && panel_.off()));
  o.set("pinned", !v.gone && v.win->top());
  if (os_ == Windows) o.set("torch", v.torch);
  return o;
}
void PhoneViews::sendOpts() {
  for (const V &v : std::vector<V>(views_)) if (!hiddenKind(*v)) send(*v, "opts", opts(*v));
}
void PhoneViews::applyOpts() {
  if (os_ == Mac && !phone_()["keepPanelOff"]) panel_.release();
  sendOpts();
}
void PhoneViews::applyControls() {
  const auto c = chrome();
  for (const V &v : std::vector<V>(views_)) {
    if (hiddenKind(*v) || v->gone) continue;
    Json m{{"controls", controls()}};
    const Json more = opts(*v);
    for (const auto &[k, x] : more.map()) m.set(k, x);
    send(*v, "opts", m);
    const auto b = v->win->box(false);
    v->win->place({b.x, b.y, b.w + c.first - v->chrome.first, b.h + c.second - v->chrome.second}, false);
    v->chrome = c;
    if (v->kind == "screen") fit(*v, true);
  }
}

// ---- its keys, buttons and fingers ----

void PhoneViews::said(int id, const Json &m) {
  const V v = find([id](const View &v) { return v.id == id; });
  if (!v || v->gone || m.kind() != Json::Object || h_.rail(id, m) || m["t"].is("tray")) return;
  input(v, m);
}

void PhoneViews::input(const V &v, const Json &m) {
  const Json &t = m["t"];
  const bool phone = v->kind == "screen" || v->kind == "app";
  if (phone) { // its lock screen
    const std::string serial = v->native ? "" : h_.bridge().serial;
    phonelock::Shell sh;
    if (!serial.empty()) sh.run = [this, serial](const std::string &l, int ms, Adb::Done done) { h_.shell(serial, l, ms, safe(std::move(done))); };
    sh.wait = [this](int ms, std::function<void()> fn) { clock_.after(ms, safe(std::move(fn))); };
    if (phonelock::window(sh, v->native ? phonelock::Finger() : h_.finger(), m, safe([this, v](const Json &x) { send(*v, "status", x); }))) return;
  }
  const auto keep = [this](const char *what, Json to) { // a setting of all phones' windows
    s_.ref("phone").set(what, std::move(to));
    h_.save(phone_());
  };
  if (t.is("sidePanel") && os_ == Windows) {
    keep("controls", controls() == "side" ? "top" : "side");
    applyControls();
    return h_.change();
  }
  if (t.is("pin")) {
    const bool on = !v->win->top();
    v->win->top(on);
    return send(*v, "opts", Json{{"pinned", on}});
  }
  if (t.is("nav") && m["key"].is("rotate") && v->kind == "app" && os_ == Windows) {
    const auto b = v->win->box(false);
    const auto [cw, ch] = v->chrome;
    return v->win->place({b.x, b.y, b.h - ch + cw, b.w - cw + ch}, false);
  }
  if (t.is("h264") && os_ == Linux) {
    const auto s = v->show;
    if (!s || s->closed() || !(v->relay || !v->usb.empty()) || !h_.h264) return;
    const bool began = h_.h264(v->id, safe([this, v](const std::string &why) {
      if (v->gone || !here(v)) return;
      if (h_.log) h_.log("[phone] " + v->title + ": ffmpeg: " + why);
      static const char *const none = "Install ffmpeg to see an iPhone’s screen on this computer";
      send(*v, "status", why == "missing" ? Json{{"error", none}, {"errorKey", none}} : Json{{"error", why}});
    }));
    if (!began) return;
    if (h_.log) h_.log("[phone] " + v->title + ": no HEVC decoding here, H.264 through ffmpeg");
    return s->simple(Scrcpy::ResetVideo); // from a keyframe
  }
  if (t.is("full") && os_ != Mac) { // only the picture, black around it
    const bool on = !v->win->full();
    v->win->full(on);
    return send(*v, "opts", Json{{"full", on}});
  }
  if (t.is("panel") && os_ == Linux) {
    const bool shown = !on("panel");
    keep("panel", shown);
    for (const V &w : std::vector<V>(views_)) send(*w, "opts", Json{{"panel", shown}});
    return h_.change();
  }
  if (const Json &what = m["what"]; t.is("toggle") && (what.is("enterSends") || what.is("arrowSwipe") || what.is("autoRotate"))) {
    keep(what.c(), what.is("arrowSwipe") ? !phone_()["arrowSwipe"].yes() : !on(what.c()));
    applyOpts();
    return h_.change();
  }
  const auto s = v->show;
  if (!s || s->closed()) return;
  const bool camera = v->kind == "camera";
  // A camera's picture isn't the phone's screen: what's touched there would land on whatever that shows.
  if (camera && (t.is("touch") || t.is("scroll") || t.is("key") || t.is("text"))) return;
  if (t.is("appFrame") && os_ == Mac) {
    if (v->kind != "app" || v->ending || !v->frame || !m["capture"].is(s->id())) return;
    const auto panel = std::exchange(v->frame, nullptr);
    if (phone_()["keepPanelOff"] && !find([](const View &w) { return w.screenOff; }) && panel_.blank(panel, v->id)) sendOpts();
  } else if (t.is("touch")) { // a finger (0 or more) or the mouse (-1), on the picture
    if (!v->size || (m["action"].is(android::HoverMove) && !on("hover"))) return;
    s->touch(bits(m["action"]), std::max(-3, std::min(9, bits(m["pointer"]))), number(m["x"]), number(m["y"]), v->size->first, v->size->second, m["action"].is(android::Up) ? 0 : 1, bits(m["actionButton"]), bits(m["buttons"]));
  } else if (t.is("scroll")) {
    if (v->size) s->scroll(number(m["x"]), number(m["y"]), v->size->first, v->size->second, number(m["hs"]), number(m["vs"]), 0);
  } else if (t.is("key")) key(v, m);
  else if (t.is("text")) { // what this computer's input method made
    const std::string &x = m["text"].s();
    if (x.empty() || js::length(x) > 1000) return;
    if (latin(x)) s->text(x);
    else s->setClipboard(x, true); // Hangul, Han characters, kana: pasted there
  } else if (t.is("nav")) {
    static const std::map<std::string, int> keys{{"home", android::Home}, {"recents", android::AppSwitch}, {"power", android::Power}, {"volumeUp", android::VolumeUp}, {"volumeDown", android::VolumeDown}, {"mute", android::VolumeMute}};
    const std::string &k = m["key"].s();
    const auto at = keys.find(k);
    if (k == "back") s->backOrScreenOn(android::Down), s->backOrScreenOn(android::Up);
    else if (at != keys.end() && (k != "mute" || os_ == Windows)) s->button(at->second);
    if (k == "notifications") s->simple(Scrcpy::ExpandNotifications);
    if (k == "settings" && os_ == Windows) s->simple(Scrcpy::ExpandSettings);
    if (k == "rotate") s->simple(Scrcpy::Rotate);
    if (k == "screenPower" && phone && !v->native) { // the phone's own screen off, its picture still here
      if (os_ == Mac && !find([](const View &w) { return w.screenOff; }) && panel_.toggle()) return sendOpts();
      v->screenOff = !v->screenOff;
      s->setDisplayPower(!v->screenOff);
      send(*v, "opts", Json{{"screenOff", v->screenOff}});
    }
  } else if (t.is("resetVideo")) s->simple(Scrcpy::ResetVideo); // it left frames out
  else if (camera && os_ != Windows && t.is("cameraTorch")) v->torch = bool(m["on"]), s->setTorch(v->torch);
  else if (camera && os_ != Windows && t.is("cameraZoomIn")) s->simple(Scrcpy::ZoomIn);
  else if (camera && os_ != Windows && t.is("cameraZoomOut")) s->simple(Scrcpy::ZoomOut);
  else if (camera && (os_ == Windows ? t.is("camera") && m["what"].is("flip") : t.is("cameraSwitch"))) flip(v, v->facing == "front" ? "back" : "front");
  else if (camera && os_ == Windows && t.is("camera")) {
    if (m["what"].is("torch")) {
      v->torch = !v->torch;
      s->setTorch(v->torch);
      send(*v, "opts", Json{{"torch", v->torch}});
    } else if (m["what"].is("zoomIn")) s->simple(Scrcpy::ZoomIn);
    else if (m["what"].is("zoomOut")) s->simple(Scrcpy::ZoomOut);
  } else if (t.is("resize")) { // an app's display goes with its window
    if (v->kind != "app" || number(m["w"]) <= 50 || number(m["h"]) <= 50) return;
    const auto to = v->shape->resized(m);
    if (v->display && int(v->display->first) == to.first && int(v->display->second) == to.second) return;
    v->display = {to.first, to.second};
    s->resizeDisplay(to.first, to.second);
  } else if (t.is("swipe") && m["dir"].kind() == Json::String) swipe(v, m["dir"].s());
}

void PhoneViews::key(const V &v, const Json &m) {
  if (m["code"].kind() != Json::String) return;
  const auto s = v->show;
  const bool down = bool(m["down"]), swaps = !(s_["keys"]["swapCtrlCmd"].kind() == Json::Bool && !s_["keys"]["swapCtrlCmd"]);
  const auto other = [](const std::string &c) -> std::string {
    return c == "ControlLeft" ? "MetaLeft" : c == "ControlRight" ? "MetaRight" : c == "MetaLeft" ? "ControlLeft" : c == "MetaRight" ? "ControlRight" : c;
  };
  if (s->byPlace()) { // an iPhone's keyboard, Command where Ctrl is
    const bool swap = swaps && s->android() == (os_ == Mac);
    return s->keyCode(swap ? other(m["code"].s()) : m["code"].s(), down);
  }
  std::string code = swaps && os_ == Mac ? other(m["code"].s()) : m["code"].s();
  if (special(v, code, down)) return;
  const bool hid = phone_()["uhid"].yes();
  if (!hid) { // by what it types here, not its place on Android's QWERTY
    const auto r = v->type.window(m, code);
    if (!r.text.empty()) return s->text(r.text);
    if (r.code.empty()) return;
    code = r.code;
  }
  const auto e = v->keys.event(code, down);
  if (s->hardware() && v->hid.key(*s, hid, code, down)) return;
  if (e.keycode) s->press(down ? android::Down : android::Up, e.keycode, e.meta, m["repeat"] ? 1 : 0);
}

// Enter in a chat app, an arrow that swipes: done here, and the key and its release left out.
bool PhoneViews::special(const V &v, const std::string &code, bool down) {
  if (!down) return v->eaten.erase(code);
  if (v->eaten.count(code)) return true; // held: once
  const auto s = v->show;
  const auto enter = [&] {
    if (!on("enterSends")) return false;
    const std::string pkg = v->kind == "app" ? v->app.substr(0, v->app.find('@')) : active_, chat = phonekeys::chatOf(pkg);
    if (chat.empty() && (!phone_()["enterAll"].yes() || !a11y_ || pkg.empty())) return false;
    if (v->keys.shift()) return s->text("\n"), true;
    if (chat.empty()) return h_.send(Json{{"t", "phone.send"}, {"all", true}}), true;
    if (a11y_) return h_.send(Json{{"t", "phone.send"}}), true;
    if (chat != "instagram") return false;
    s->button(61); // Tab, then Enter on its Send
    clock_.after(40, [s] { if (!s->closed()) s->button(66); });
    return true;
  };
  const std::string dir = phonekeys::swipeOf(code, phone_()["arrowSwipe"].yes(), v->keys);
  bool done = !dir.empty();
  if (done) swipe(v, dir);
  else if (code == "Enter" || code == "NumpadEnter") done = enter();
  if (done) v->eaten.insert(code);
  return done;
}

// The finger goes the other way: down shows what's further down.
void PhoneViews::swipe(const V &v, const std::string &dir) {
  const auto s = v->show;
  if (!s || s->closed() || !v->size) return;
  if (v->swiping) return void(v->pendingSwipe = dir); // one more is kept
  const int w = int(v->size->first), h = int(v->size->second);
  const auto way = [&](double x0, double y0, double x1, double y1) { return std::array<int, 6>{whole(w * x0), whole(h * y0), whole(w * x1), whole(h * y1), w, h}; };
  std::array<int, 6> to;
  if (dir == "down") to = way(0.5, 0.78, 0.5, 0.22);
  else if (dir == "up") to = way(0.5, 0.22, 0.5, 0.78);
  else if (dir == "right") to = way(0.82, 0.5, 0.18, 0.5);
  else if (dir == "left") to = way(0.18, 0.5, 0.82, 0.5);
  else return;
  v->swiping = true;
  s->touch(android::Down, -2, to[0], to[1], w, h, 1, 0, 0);
  swipeStep(v, s, clock_.now(), to);
}

void PhoneViews::swipeStep(const V &v, const std::shared_ptr<PhoneShow> &s, int64_t from, std::array<int, 6> way) {
  v->swipeTimer = clock_.after(10, safe([=] {
    v->swipeTimer = 0;
    if (s->closed()) return v->swiping = false, v->pendingSwipe.clear();
    const double part = std::min(1.0, double(clock_.now() - from) / 160);
    const auto [x0, y0, x1, y1, w, h] = way;
    if (part < 1) {
      // Still fast when it lets go: Android flings then.
      const double at = std::pow(part, 1.15);
      s->touch(android::Move, -2, whole(x0 + (x1 - x0) * at), whole(y0 + (y1 - y0) * at), w, h, 1, 0, 0);
      return swipeStep(v, s, from, way);
    }
    s->touch(android::Up, -2, x1, y1, w, h, 0, 0, 0);
    clock_.after(30, safe([this, v] {
      v->swiping = false;
      if (const std::string next = std::exchange(v->pendingSwipe, ""); !next.empty()) swipe(v, next);
    }));
  }));
}

} // namespace td
