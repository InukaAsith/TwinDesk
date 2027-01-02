// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "screens.h"
#include <utility>
#include "crypto.h"
#include "screencodec.h"
#include <cstdlib>
#include <cstring>

namespace td {

namespace {
bool whole(const Json &v, double least, double most) { return v.kind() == Json::Number && v.num() == std::floor(v.num()) && v.num() >= least && v.num() <= most; }
bool port(const Json &m) { return whole(m["port"], 1, 65535); }
bool session(const Json &m) { return whole(m["session"], 1, 1e9); }
} // namespace

// Wayland: `tdscreen portal` (core/screen/linux/portal.h) asks which screen to share. What was picked is known by it for
// as long as it runs: until TwinDesk quits, for every device, as linux/pcscreen.js keeps `picked`.
struct Screens::Portal : std::enable_shared_from_this<Screens::Portal> {
  using Sources = std::function<void(std::vector<PcScreen::Source>)>;
  Loop &loop;
  const std::string program;
  const std::shared_ptr<PcScreen::Picked> picked = std::make_shared<PcScreen::Picked>();
  std::unique_ptr<Child> child;
  std::string at;
  std::map<int, Sources> asked;
  int last = 0;
  Portal(Loop &l, std::string p) : loop(l), program(std::move(p)) {}

  static std::shared_ptr<Portal> here(Loop &loop, const std::string &program) {
    static std::weak_ptr<Portal> one;
    const char *kind = getenv("XDG_SESSION_TYPE");
    if (!kind || strcmp(kind, "wayland")) return nullptr;
    auto p = one.lock();
    if (!p || &p->loop != &loop) one = p = std::make_shared<Portal>(loop, program);
    return p;
  }

  void pick(Sources fn) {
    if (!child) child = std::make_unique<Child>(loop, std::vector<std::string>{program, "portal"}, [this](const Json &m) {
      const auto a = asked.find(m["n"].i());
      if (!m["say"].is("picked") || a == asked.end()) return;
      const Sources fn = std::move(a->second);
      asked.erase(a);
      if (m["id"].s().empty()) return fn({});
      at = m["at"].s();
      fn({{m["id"].s(), m["name"].s(), ""}});
    }, [this] {
      loop.post([me = weak_from_this()] { // not inside the Child's own call
        const auto p = me.lock();
        if (!p) return;
        p->child.reset(), p->picked->clear(); // what was picked was its
        for (auto &[n, fn] : std::exchange(p->asked, {})) fn({});
      });
    });
    asked[++last] = std::move(fn);
    child->say({{"op", "pick"}, {"n", last}});
  }
};

Screens::Hooks Screens::tagged(Hooks h, int ch) { // shared/screen-ch.js
  if (ch > 0) h.send = [was = h.send, ch](const Json &m) { Json x = m; x.set("ch", ch), was(x); };
  return h;
}

Screens::Screens(Loop &loop, std::string program, Hooks hooks, Which which)
    : loop_(loop), program_(std::move(program)), on_(tagged(std::move(hooks), which.ch)), portal_(Portal::here(loop, program_)), sender_(senderHooks()),
#ifdef __APPLE__
      pcScreen_(loop, pcScreenHooks(), std::make_shared<PcScreen::Picked>(), false, which.ch),
#else
      pcScreen_(loop, pcScreenHooks(), portal_ ? portal_->picked : std::make_shared<PcScreen::Picked>(), portal_ != nullptr, which.ch),
#endif
      screen_(screenHooks(), which.self, which.ch == 0) {
  findMonitors();
}

void Screens::source(Json &m, const std::string &id) const {
  if (portal_ && id.compare(0, 7, "portal:") == 0) m.set("sourceId", id), m.set("portal", portal_->at);
}

Screens::~Screens() { *alive_ = false; }

void Screens::findMonitors(std::function<void()> then) {
  if (finder_) return then ? foundNext_.push_back(std::move(then)) : void(); // it may have looked before what changed
  if (then) found_.push_back(std::move(then));
  finder_ = std::make_unique<Child>(loop_, std::vector<std::string>{program_, "monitors"}, [this](const Json &m) {
    if (!m["say"].is("monitors")) return;
    displays_.clear(), knows_ = true;
    for (const auto &d : m["monitors"].list()) {
      ScreenDisplay x;
      x.id = d["id"].s(), x.label = d["label"].s();
      x.x = d["x"].num(), x.y = d["y"].num(), x.w = d["w"].num(), x.h = d["h"].num(), x.scale = d["scale"].num(1), x.hz = d["hz"].num();
      x.internal = d["internal"].yes(), x.primary = d["primary"].yes();
      if (x.w > 0 && x.h > 0) displays_.push_back(x);
    }
  }, [this] {
    loop_.post([this, alive = alive_] { // not inside the Child's own call
      if (!*alive) return;
      finder_.reset();
      pcScreen_.displaysChanged();
      screen_.policy(); // it tells our size
      for (const auto &f : std::exchange(found_, {})) if (*alive) f();
      if (*alive && !finder_ && !foundNext_.empty()) found_ = std::exchange(foundNext_, {}), findMonitors();
    });
  });
}

bool Screens::ours(const Json &m) {
  const std::string &t = m["t"].s();
  for (const char *p : {"tds.", "screen.", "stream.", "in.", "rtc.", "rtc2."}) if (t.compare(0, strlen(p), p) == 0) return true;
  return false;
}

void Screens::welcome() {
  noTds_ = windowsTds_ = wantsRtc_ = false, broke_ = 0;
  pcScreen_.welcome();
  screen_.welcome();
  pcScreen_.sendState();
}

void Screens::closed() {
  viewerGone();
  sender_.closed();
  pcScreen_.closed();
  screen_.closed(on_.peerName());
  look_.gone(), relook();
}

PcScreen::Config Screens::config() const {
  PcScreen::Config c = on_.config();
  if (wantsRtc_) c.webrtc = true;
  return c;
}

void Screens::message(const Json &m, const void *ws) {
  const Json &t = m["t"];
  if (t.is("screen.policy")) wantsRtc_ = m["webrtc"].yes();
  if (t.is("screen.field")) { // after a tap there: whether its keyboard is to come up
    if (on_.field && pcScreen_.mode() != "off" && on_.inputAllowed && on_.inputAllowed()) on_.field([this, alive = alive_, n = m["n"]](bool text) {
      if (*alive && on_.connected()) on_.send({{"t", "screen.field"}, {"n", n}, {"text", text}});
    });
    return;
  }
  if (t.is("tds.offer")) return offer(m);
  if (t.is("tds.answer") || t.is("tds.leave")) {
    if (const auto w = windows_.find(m["session"].i()); w != windows_.end() && !w->second.key.empty()) {
      const int s = w->first;
      if (m["n"] && !m["n"].is(w->second.n)) return; // of the try before
      if (t.is("tds.answer")) return port(m) ? w->second.child->say({{"op", "peer"}, {"session", s}, {"ip", on_.address()}, {"port", m["port"]}}) : void();
      if (m["why"]) return windowAgain(s, m["why"].s());
      toWin(Json{{"t", "stop"}, {"session", s}}); // it's closed there
      return on_.windowState ? on_.windowState(s, "failed", "") : void();
    }
  }
  if (t.is("tds.answer")) {
    if (sharer_ && port(m) && m["session"].is(sending_)) sharer_->say({{"op", "peer"}, {"ip", on_.address()}, {"port", m["port"]}});
    return;
  }
  if (t.is("tds.leave")) {
    if (sending_ && m["session"].is(sending_)) ended(sending_, "failed", "The other device doesn’t get the picture", m["why"].is("webrtc") ? (wantsRtc_ = true) : m["why"] && noWay(live_));
    return;
  }
  if (t.is("tds.stop")) {
    if (watched_ && m["session"].is(watched_)) viewerGone();
    return;
  }
  if (t.is("rtc.offer") || t.is("rtc.ice")) return relay(m);
  if (t.is("stream.stop")) viewerGone();
  sender_.message(m, ws);
  pcScreen_.message(m);
  if (t.is("stream.info")) audio_ = m["audio"].yes(), applyAudio(), look_.info(m["name"].kind() == Json::String ? m["name"].s() : "Shared screen"), relook();
  screen_.message(m, on_.peerName());
  if (t.is("screen.state")) look_.remote(screen_.view()["remote"]), relook();
}

Json Screens::view() const {
  return Json{{"share", pcScreen_.view()}, {"watch", screen_.view()}, {"out", out_}, {"in", in_}, {"window", window_.shown}};
}

Json Screens::engine() const {
  if (!out_["encoder"].s().empty()) return Json{{"codec", out_["codec"]}, {"encoder", out_["encoder"]}};
  return in_ ? Json{{"codec", in_["codec"]}, {"encoder", watched_ ? "TdStream" : "WebRTC"}} : Json();
}

// ---- the sharer ----

PcScreen::Hooks Screens::pcScreenHooks() {
  PcScreen::Hooks h;
#ifdef __APPLE__
  h.touch = false;
#endif
  h.connected = on_.connected, h.transport = on_.transport, h.peerOs = on_.peerOs, h.send = on_.send, h.config = [this] { return config(); }, h.log = on_.log, h.state = on_.state;
  h.inputAllowed = [this] { return !on_.inputAllowed || on_.inputAllowed(); };
  h.inputRelease = [this] { if (on_.inputRelease) on_.inputRelease(); };
  h.input = [this](const Json &m, const ScreenRect &r) { if (on_.input) on_.input(m, r); };
  h.displays = [this] { return displays_; };
  h.sources = [this](std::function<void(std::vector<PcScreen::Source>)> fn) {
    if (portal_) return portal_->pick(fn);
    std::vector<PcScreen::Source> all;
    for (const auto &d : displays_) all.push_back({d.id, d.label, d.id});
    fn(all);
  };
  h.sound = [this](std::function<void(std::string, std::string)> fn) {
    if (on_.sound) on_.sound(fn);
    else fn("", "");
  };
  h.soundOff = [this] { if (on_.soundOff) on_.soundOff(); };
  h.change = [this] {
    pcScreen_.sendState();
    if (on_.change) on_.change();
  };
  h.start = [this](const PcScreen::Start &o) { return start(o); };
  h.stop = [this](int s, bool tell) { stop(s, tell); };
  // No virtual monitor yet: Extend is Mirror.
  h.virtualState = [] { return PcScreen::Virtual{false, true, "", false, {}}; };
  h.addMode = [](int, int) { return false; };
  h.virtualOn = [](bool, std::function<void(std::optional<PcScreen::Monitor>)> fn) { fn({}); };
  h.virtualFind = [](std::function<void(std::optional<PcScreen::Monitor>)> fn) { fn({}); };
  h.virtualSize = [](const PcScreen::Monitor &, int, int, std::function<void()> fn) { fn(); };
  if (on_.popup) h.popup = on_.popup;
  if (!on_.extend) return h;
  on_.extend(h);
  // Our list of the monitors comes from a program: looked at again before anyone goes by it.
  h.virtualOn = [this, was = h.virtualOn](bool on, std::function<void(std::optional<PcScreen::Monitor>)> fn) {
    was(on, [this, alive = alive_, fn](std::optional<PcScreen::Monitor> m) {
      if (*alive) findMonitors([fn, m] { fn(m); });
    });
  };
  h.virtualSize = [this, was = h.virtualSize](const PcScreen::Monitor &m, int w, int ht, std::function<void()> fn) {
    was(m, w, ht, [this, alive = alive_, fn] { if (*alive) findMonitors(fn); });
  };
  return h;
}

int Screens::start(const PcScreen::Start &o) {
  live_ = false;
  out_ = Json();
  if (noTds_ || !on_.tds() || config().webrtc) { // an older TwinDesk, a phone or a browser, no way for TdStream, or chosen so: WebRTC
    rect_ = o.rect;
    Json opts{{"sourceId", o.sourceId}, {"width", o.width}, {"height", o.height}, {"detailSource", o.detailWidth > 0 ? Json{{"width", o.detailWidth}, {"height", o.detailHeight}} : Json()},
      {"mbps", o.mbps}, {"fps", o.fps}, {"steady", o.steady}, {"audio", false}, {"audioLabel", o.audioLabel}, {"capture", on_.config().capture}, {"offer", Json{{"kind", "screen"}, {"width", o.width}, {"height", o.height}}}};
    sending_ = 0;
    return sender_.start(opts);
  }
  const int s = sending_ = sender_.number();
  size_ = {o.width, o.height}, fps_ = o.fps, told_ = 0;
  const std::string key = randomHex(32);
  const bool audio = !o.audioLabel.empty();
  sharer_ = std::make_unique<Child>(loop_, std::vector<std::string>{program_, "share"},
    [this, s, key, audio, w = o.width, h = o.height](const Json &m) {
      if (m["say"].is("ready") && port(m)) return on_.send({{"t", "tds.offer"}, {"session", s}, {"port", m["port"]}, {"key", key}, {"width", w}, {"height", h}, {"audio", audio}});
      sharerSaid(s, m);
    },
    [this, s, alive = alive_] { // it ended by itself: the capture broke
      loop_.post([this, s, alive] { if (*alive) ended(s, live_ ? "ended" : "failed", "Capturing: it stopped"); });
    });
  Json m{{"op", "share"}, {"key", key}, {"width", o.width}, {"height", o.height}, {"fps", o.fps}, {"mbps", o.mbps}, {"h265", screencodec::mode(on_.config().codec) != "h264"}, {"capture", on_.config().capture}, {"strict", true},
    {"x", o.rect.x}, {"y", o.rect.y}, {"w", o.rect.w}, {"h", o.rect.h}};
  if (audio) m.set("audioLabel", o.audioLabel), m.set("soundKbps", on_.config().soundKbps);
  if (!on_.config().colors.empty()) m.set("colors", on_.config().colors);
  source(m, o.sourceId);
#ifdef __APPLE__
  m.set("display", strtod(o.sourceId.c_str(), nullptr));
#endif
  sharer_->say(m);
  return s;
}

void Screens::sharerSaid(int s, const Json &m) {
  if (s != sending_) return;
  if (m["say"].is("live")) {
    live_ = true;
    pcScreen_.sender(s, "live", "");
  } else if (m["say"].is("stats")) {
    stats(s, m);
    pcScreen_.senderStats(s, out_);
  } else if (m["say"].is("failed")) {
    const bool capture = m["why"].is("capture");
    const bool other = !capture && noWay(live_);
    const std::string error = capture ? "Capturing: " + m["error"].s() : m["error"].s();
    loop_.post([this, alive = alive_, s, error, other, over = capture && live_] { if (*alive) ended(s, over ? "ended" : "failed", error, other); });
  }
}

// As the page shows them (tdsend.js), and in the log what a freeze or a poor picture came from.
void Screens::stats(int s, const Json &m) {
  const Json was = out_;
  const auto more = [&](const char *k) { return m[k].num() - was[k].num(); };
  out_ = m;
  out_.set("session", s), out_.set("encoder", "TdStream"), out_.set("hw", m["hardware"]), out_.set("dropped", m["left"]), out_.set("mbps", std::round(m["mbps"].num() * 10) / 10), out_.set("rttMs", std::round(m["rtt"].num() * 10) / 10);
  out_.set("fps", was ? more("encoded") : double(fps_)), out_.set("width", size_.first), out_.set("height", size_.second);
  if (!on_.log) return;
  char b[240];
  if (!was) minute_ = {loop_.now(), m};
  if (!was) {
    snprintf(b, sizeof b, "TdStream %d: %s in %s%s%s, %dx%d, %.1f ms a picture, %.1f ms there and back", s, m["codec"].s().c_str(), m["hardware"].yes() ? "hardware" : "software", m["how"].s().empty() ? "" : ", by ", m["how"].c(), size_.first, size_.second, m["encodeMs"].num(), m["rtt"].num());
    on_.log(b);
  } else if ((more("restarts") > 0 || more("paused") > 0) && ++told_ <= 200) {
    snprintf(b, sizeof b, "TdStream %d: %.0f new starts, paused for %.0f ms, %.1f Mbps, %.1f%% lost, %.1f ms there and back", s, more("restarts"), more("paused"), m["mbps"].num(), m["loss"].num() * 100, m["rtt"].num());
    on_.log(b);
  }
  // Once a minute how it goes, so that one that slows down by and by shows where.
  const double gone = double(loop_.now() - minute_.first) / 1000;
  if (gone < 60) return;
  const auto each = [&](const char *k) { return (m[k].num() - minute_.second[k].num()) / gone; };
  snprintf(b, sizeof b, "TdStream %d: the last minute %.0f of %.0f pictures a second sent, %.1f ms a picture, %.1f Mbps, %.1f%% lost, %.1f ms there and back", s, each("encoded"), each("captured"), m["encodeMs"].num(), m["mbps"].num(), m["loss"].num() * 100, m["rtt"].num());
  on_.log(b);
  minute_ = {loop_.now(), m};
}

// A line that never came up won't the next time. One that broke gets another try; twice within a minute, it isn't to be relied on.
// Several windows' lines break at once: that's one time.
bool Screens::noWay(bool live) {
  const int64_t now = loop_.now(), last = broke_;
  if (noTds_) return true;
  if (live && last && now - last < 3000) return false;
  if (live) broke_ = now;
  if (live && (!last || now - last > 60000)) return false;
  if (on_.log) on_.log("TdStream doesn’t get through here: WebRTC from now on");
  return noTds_ = true;
}

// PcScreen decides what comes next: again in a while, or not.
void Screens::ended(int s, const std::string &status, const std::string &error, bool otherWay) {
  if (s != sending_) return;
  if (on_.log) on_.log("TdStream " + std::to_string(s) + " " + status + ": " + error);
  if (error.compare(0, 10, "Capturing:") == 0) findMonitors(); // the screen may have another size now
  if (otherWay && !live_) return pcScreen_.otherWay(s); // WebRTC now
  pcScreen_.sender(s, status, error);
  if (otherWay) pcScreen_.apply(); // nothing to wait for
}

void Screens::stop(int s, bool tell) {
  if (sender_.live(s)) return out_ = Json(), sender_.stop(s, tell);
  if (s != sending_) return;
  sending_ = 0, live_ = false;
  sharer_.reset();
  out_ = Json();
  if (tell && on_.connected()) on_.send({{"t", "tds.stop"}, {"session", s}});
}

// ---- apps' windows, as the screen: TdStream, and WebRTC where it finds no way ----

int Screens::window(const Json &opts) {
  if (!windowsTds_ || noTds_ || !on_.tds() || config().webrtc) return sender_.start(opts);
  const int s = sender_.start(opts, 0, false);
  toWin(windowStart(s, opts));
  return s;
}
Json Screens::windowStart(int s, const Json &opts) {
  Json m = opts;
  m.set("t", "start"), m.set("session", s), m.set("key", randomHex(32)), m.set("strict", true);
  m.set("h265", screencodec::mode(on_.config().codec) != "h264");
  return m;
}
void Screens::windowSaid(int s, const Json &m) {
  const auto w = windows_.find(s);
  if (w == windows_.end() || w->second.key.empty()) return;
  Sending &x = w->second;
  const Json &say = m["say"];
  if (say.is("ready") && port(m)) {
    on_.send({{"t", "tds.offer"}, {"kind", "window"}, {"wid", x.opts["offer"]["wid"]}, {"session", s}, {"n", x.n}, {"port", m["port"]}, {"key", x.key}});
    if (on_.windowState) on_.windowState(s, "connecting", "");
  } else if (say.is("live")) {
    x.live = true;
    if (on_.log) on_.log("TdStream " + std::to_string(s) + " live: a window");
    if (on_.windowState) on_.windowState(s, "live", "");
  } else if (say.is("stats")) {
    if (on_.windowStats) on_.windowStats(s, m);
  } else if (say.is("failed")) {
    if (!m["why"].is("capture")) return windowAgain(s, m["error"].s());
    if (on_.windowState) on_.windowState(s, x.live ? "ended" : "failed", "Capturing: " + m["error"].s());
  }
}
void Screens::windowAgain(int s, const std::string &why) {
  const auto w = windows_.find(s);
  if (w == windows_.end()) return;
  Json opts = w->second.opts;
  opts.erase("key");
  const bool other = noWay(w->second.live);
  if (on_.log) on_.log("TdStream " + std::to_string(s) + ", a window, failed: " + why);
  toWin(Json{{"t", "stop"}, {"session", s}});
  if (!sender_.live(s)) return;
  other ? void(sender_.start(opts, s)) : toWin(windowStart(s, opts));
}

// Through WebRTC. One program for each session, from its start to its stop.
Sender::Hooks Screens::senderHooks() {
  Sender::Hooks h;
  h.connected = on_.connected, h.send = on_.send, h.peerOs = on_.peerOs, h.screenSocket = on_.screenSocket, h.ice = on_.ice;
  h.codec = [this] { return on_.config().codec; };
  h.toWin = [this](const Json &m) { toWin(m); };
  h.state = [this](int s, const std::string &status, const std::string &error) {
    if (app(s)) return on_.windowState ? on_.windowState(s, status, error) : void();
    if (on_.log) on_.log("WebRTC " + std::to_string(s) + " " + status + (error.empty() ? "" : ": " + error));
    if (error.compare(0, 10, "Capturing:") == 0 || status == "ended") findMonitors();
    pcScreen_.sender(s, status, error);
  };
  h.stats = [this](int s, const Json &m) {
    if (app(s)) return on_.windowStats ? on_.windowStats(s, m) : void();
    out_ = m;
    out_.set("encoder", "tdRTC");
    pcScreen_.senderStats(s, out_);
  };
  return h;
}

void Screens::toWin(const Json &m) {
  const int s = m["session"].i();
  if (m["t"].is("stop")) {
    const auto w = windows_.find(s);
    if (w == windows_.end()) return;
    if (w->second.child.use_count() > 1) w->second.child->say(m); // others of its app go on in it
    return void(windows_.erase(w));
  }
  if (m["t"].is("start")) {
    // What it says comes a turn later: it may end the session, and with it the Child that is speaking.
    const auto n = std::make_shared<int>(0); // which program; when it ends, every session in it did
    const auto from = [this, n, alive = alive_](const Json &x) { loop_.post([this, n, alive, x] {
      const auto w = *alive ? windows_.find(x["session"].i()) : windows_.end();
      if (w == windows_.end() || w->second.number != *n) return; // the session goes on in another by now
      x["say"] ? windowSaid(w->first, x) : sender_.fromWin(x);
    }); };
    Json x = m;
    source(x, m["sourceId"].s());
    const bool app = m["offer"]["kind"].is("window");
    if (const auto over = windows_.find(m["kdeParent"].i()); m["kdeWindow"] && over != windows_.end()) windows_[s] = over->second;
    else {
      windows_[s] = {std::make_shared<Child>(loop_, std::vector<std::string>{program_, "share"}, from, [this, from, n] {
        for (const auto &[k, w] : windows_) if (w.number == *n) from(Json{{"session", k}, {"status", "ended"}, {"error", "Capturing: it stopped"}});
      }), app, *n = ++children_};
    }
    Sending &now = windows_[s];
    now.key = m["key"].s(), now.n = ++tries_, now.live = false, now.opts = m; // a menu's has its window's until here
    if (m["kdeWindow"]) x.set("kdeCapture", on_.kdeCapture ? on_.kdeCapture() : "");
    if (!app) x.set("rect", Json{{"x", rect_.x}, {"y", rect_.y}, {"w", rect_.w}, {"h", rect_.h}});
    return windows_[s].child->say(x);
  }
  if (const auto w = windows_.find(s); w != windows_.end()) w->second.child->say(m);
}
bool Screens::app(int s) const {
  const auto w = windows_.find(s);
  return w != windows_.end() && w->second.app;
}

// ---- the viewer ----

Screen::Hooks Screens::screenHooks() {
  Screen::Hooks h;
  h.connected = on_.connected, h.send = on_.send;
  h.change = [this] { input(), relook(); if (on_.change) on_.change(); };
  h.window = [this] { return window_; };
  h.open = [this] { openWindow(); };
  h.apps = [this] { return on_.apps && on_.apps(); };
  h.hide = [this] { // the program goes with its window, if no app there needs it
    keep();
    if (!viewer_ || !on_.apps || !on_.apps()) return endViewer();
    viewer_->say({{"op", "hide"}});
    quiet_ = true, window_ = {true, false, false};
    screen_.windowChanged();
  };
  h.title = [this](const std::string &t) { title_ = t, sayTitle(); };
  h.size = [this] {
    const Json m = on_.monitor ? on_.monitor(at_) : Json();
    const auto even = [](const Json &v) { return int(std::floor(v.num() / 2 + 0.5)) * 2; };
    if (m) return std::make_pair(even(m["w"]), even(m["h"]));
    for (const auto &d : displays_) if (d.primary) return std::make_pair(int(d.w), int(d.h));
    return std::make_pair(0, 0);
  };
#ifdef _WIN32
  h.full = [this]() -> std::optional<Screen::Hooks::Full> {
    const Json m = window_.shown && at_["full"].yes() && on_.monitor ? on_.monitor(at_) : Json();
    if (!m) return {};
    return Screen::Hooks::Full{int(m["width"].num()) / 2 * 2, int(m["height"].num()) / 2 * 2, m["scale"].num(1)};
  };
#endif
  h.place = on_.place, h.follows = on_.follows, h.webrtc = on_.viaRtc;
  return h;
}

void Screens::keep() {
  if (viewer_ && !quiet_ && at_ && !window_.minimized && !at_["full"].yes() && on_.closing) on_.closing(at_);
}

void Screens::endViewer() {
  letGo(), touch_ = false;
  at_ = Json();
  const bool counted = look_.numbers(); // F9 stays for the next window
  look_.fresh(), look_.numbers(counted), looked_.clear(), dropShown_++;
  if (watched_) on_.send({{"t", "tds.leave"}, {"session", watched_}});
  watched_ = 0, watching_ = in_ = Json();
  viewer_.reset();
  window_ = {}, quiet_ = false;
  if (std::exchange(has_, false) && on_.front) on_.front();
  if (on_.place) on_.place("");
  screen_.stop(on_.peerName());
  screen_.windowChanged();
}

void Screens::cuts(const Json &list) {
  cuts_ = list;
  if (viewer_) viewer_->say({{"op", "cuts"}, {"list", cuts_}});
}
void Screens::ensureHidden() {
  if (!viewer_) openWindow(true);
}
void Screens::appsChanged() {
  if (quiet_ && !(on_.apps && on_.apps())) return loop_.post([this, alive = alive_] { if (*alive && quiet_ && !(on_.apps && on_.apps())) endViewer(); });
  screen_.windowChanged();
}

void Screens::sayTitle() {
  if (viewer_) viewer_->say({{"op", "title"}, {"title", title_}});
}

// Screen sound: played only when the other side shares it with the screen; local volume.
void Screens::applyAudio() {
  if (!viewer_) return;
  const Json p = on_.playing ? on_.playing() : Json{{"on", true}, {"volume", 1}};
  viewer_->say({{"op", "audio"}, {"on", audio_ && p["on"].yes()}, {"volume", p["volume"]}});
}

void Screens::openWindow(bool quiet) {
  if (viewer_) {
    viewer_->say({{"op", "front"}});
    if (std::exchange(quiet_, false)) {
      window_ = {true, true, false}, screen_.windowChanged();
      if (on_.full && on_.full()) full(true);
    }
    return;
  }
  quiet_ = quiet;
  std::vector<std::string> view{program_, "view"};
  if (quiet) view.push_back("hidden");
  if (const Json b = on_.bounds ? on_.bounds() : Json(); b) view.push_back("at=" + Json::number(b["x"].num()) + "," + Json::number(b["y"].num()) + "," + Json::number(b["w"].num()) + "," + Json::number(b["h"].num()));
  viewer_ = std::make_unique<Child>(loop_, view, [this](const Json &m) { viewerSaid(m); }, [this, alive = alive_] {
    loop_.post([this, alive, was = viewer_.get()] { if (*alive && viewer_ && viewer_.get() == was) screen_.windowClosed(); });
  });
  window_ = {true, false, false}; // shown when it says so
  touch_ = false;
  title_ = on_.peerName().empty() ? "TwinDesk" : on_.peerName();
  sayTitle();
  look_.remote(screen_.view()["remote"]), look_.opened(on_.connected() ? on_.peerName() : "", screen_.view()["remote"]);
  relook();
  applyAudio();
  if (!cuts_.list().empty()) cuts(Json(cuts_));
}

void Screens::relook() {
  if (!viewer_ || !on_.t) return;
  Json l = look_.over(on_.t, on_.looks ? on_.looks() : Json(), in_);
  if (l["wait"] && on_.tds && on_.tds() && !(on_.viaRtc && on_.viaRtc())) { // the picture will come over TdStream
    Json w = l["wait"];
    w.set("by", on_.t("Powered by", Json())), l.set("wait", std::move(w));
  }
  if (const Json m = on_.monitor ? on_.monitor(at_) : Json(); m) l.set("scale", m["scale"]);
  const std::string text = l.text();
  if (text != looked_) looked_ = text, viewer_->say({{"op", "over"}, {"look", l}});
}
// What was sent last stays there for 6 seconds.
void Screens::dropped(const Json &v) {
  const std::string last = v["last"].text();
  if (!v["current"] && last == lastDrop_) return;
  lastDrop_ = last;
  if (!viewer_) return;
  look_.files(Json{{"current", v["current"]}, {"last", v["last"]}}, on_.peerName());
  relook();
  const int n = ++dropShown_;
  if (!v["current"] && v["last"]) loop_.after(6000, [this, n, alive = alive_] { if (*alive && n == dropShown_) look_.files(Json(), ""), relook(); });
}
void Screens::pressed(const std::string &what) {
  if (what == "numbers") return look_.numbers(!look_.numbers()), relook();
  if (what == "close") return screen_.windowClosed();
  if (what == "extend" || what == "mirror") return screen_.control({}, what);
  if (what == "stop") return screen_.control(false), screen_.close(); // nothing left to watch
  if (what == "fg" && on_.framegen) on_.framegen(!(on_.looks ? on_.looks()["framegen"].yes() : false));
}

// Our mouse and keys over the shown screen (windows/screen.js): while it's on, the other side takes them, and they aren't crossing.
void Screens::input() {
  const Json v = screen_.view();
  const bool on = viewer_ && v["state"].is("on") && v["input"].yes() && (!on_.mayTouch || on_.mayTouch());
  if (on == touch_) return;
  touch_ = on;
  if (!on) letGo();
  if (viewer_) viewer_->say({{"op", "input"}, {"on", on}});
}
void Screens::touched(const Json &m) {
  if (!touch_) return; // it was on its way
  const std::string &t = m["t"].s();
  if (t == "in.kd") keys_.insert(m["code"].s());
  else if (t == "in.ku") keys_.erase(m["code"].s());
  else if (t == "in.md") buttons_.insert(m["b"].i());
  else if (t == "in.mu") buttons_.erase(m["b"].i());
  if (m["x"].kind() == Json::Number) last_ = {m["x"].num(), m["y"].num()};
  on_.send(m);
}
void Screens::letGo() {
  if (on_.connected()) {
    for (const auto &c : keys_) on_.send({{"t", "in.ku"}, {"code", c}});
    for (const int b : buttons_) on_.send({{"t", "in.mu"}, {"x", last_.first}, {"y", last_.second}, {"b", b}});
  }
  keys_.clear(), buttons_.clear();
}

void Screens::viewerSaid(const Json &m) {
  const Json &say = m["say"];
  if (say.is("window")) {
    if (m["what"].is("closed")) return loop_.post([this, alive = alive_, was = viewer_.get()] { if (*alive && viewer_ && viewer_.get() == was) screen_.windowClosed(); });
    if (m["what"].is("failed")) return; // the program ends too
    if (quiet_) return;
    const bool first = !std::exchange(window_.shown, true);
    window_.minimized = m["what"].is("minimized");
    if (first && on_.full && on_.full()) full(true);
    return screen_.windowChanged();
  }
  if (say.is("focus")) {
    if (std::exchange(has_, m["on"].yes()) != has_ && on_.front) on_.front();
    if (on_.focus && screen_.view()["state"].is("on")) on_.focus(m["on"].yes());
    return;
  }
  if (say.is("at")) {
    at_ = m;
    return quiet_ ? void() : screen_.windowChanged();
  }
  if (say.is("press")) return loop_.post([this, alive = alive_, what = m["what"].s(), was = viewer_.get()] { if (*alive && viewer_ && viewer_.get() == was) pressed(what); });
  if (say.is("drop")) {
    std::vector<std::string> l;
    for (const Json &p : m["paths"].list()) if (p.kind() == Json::String) l.push_back(p.s());
    if (!l.empty() && on_.drop) on_.drop(l, m["x"].kind() == Json::Number && m["y"].kind() == Json::Number ? Json{{"x", m["x"]}, {"y", m["y"]}} : Json());
    return;
  }
  if (say.is("picture")) return look_.picture(), relook();
  if (say.is("cut")) return on_.cut ? on_.cut(m) : void();
  if (m["t"].is("app.focus")) return on_.send(m);
  if (m["t"].s().rfind("in.", 0) == 0) return touched(m);
  if (watching_.kind() == Json::Number && m["session"].kind() == Json::Number && m["session"].num() == watching_.num()) {
    if (m["t"].is("rtc.answer") || m["t"].is("rtc.ice")) return on_.send(m);
    if (say.is("line")) look_.line(m["state"].s()), relook();
    if (say.is("line") && on_.log) on_.log("WebRTC from there " + watching_.text() + " " + m["state"].s() + (m["error"] ? ": " + m["error"].s() : ""));
    if (say.is("stats")) {
      in_ = m;
      screen_.stats(m);
      if (on_.change) on_.change();
    }
    return;
  }
  if (!watched_ || !m["session"].is(watched_)) return; // of one before
  if (say.is("ready") && port(m)) on_.send({{"t", "tds.answer"}, {"session", watched_}, {"port", m["port"]}});
  else if (say.is("showing")) screen_.message(Json{{"t", "stream.info"}, {"name", "Shared screen"}, {"width", m["width"]}, {"height", m["height"]}, {"audio", audio_}}, on_.peerName());
  else if (say.is("stats")) {
    in_ = m;
    screen_.stats(m);
    if (on_.change) on_.change();
  } else if (say.is("failed")) {
    if (on_.log) on_.log("TdStream from there " + std::to_string(watched_) + ": " + m["error"].s());
    on_.send({{"t", "tds.leave"}, {"session", watched_}, {"why", m["error"]}});
    viewerGone();
    look_.offer(), look_.line("failed"), relook(); // the next one comes at once
  }
}

void Screens::offer(const Json &m) {
  if (!session(m) || !port(m) || !isHex(m["key"].s(), 64)) return;
  if (!viewer_) return on_.send({{"t", "tds.leave"}, {"session", m["session"]}}); // closed meanwhile
  if (on_.viaRtc && on_.viaRtc()) return on_.send({{"t", "tds.leave"}, {"session", m["session"]}, {"why", "webrtc"}}); // it didn't take it from our screen.policy
  watched_ = m["session"].i(), watching_ = in_ = Json(), audio_ = m["audio"].yes();
  applyAudio();
  look_.offer(), relook();
  viewer_->say({{"op", "join"}, {"session", watched_}, {"key", m["key"]}, {"ip", on_.address()}, {"port", m["port"]}});
}

// rtc.offer and rtc.ice for the window. Closed meanwhile: it isn't shown, and our screen.policy has said so.
void Screens::relay(const Json &m) {
  if (!viewer_ || !session(m)) return;
  if (m["t"].is("rtc.ice")) {
    if (watching_.kind() == Json::Number && m["session"].num() == watching_.num()) viewer_->say(m);
    return;
  }
  if (m["sdp"].kind() != Json::String) return;
  watched_ = 0, watching_ = m["session"], in_ = Json();
  look_.offer(), relook();
  viewer_->say(Json{{"t", "rtc.offer"}, {"session", watching_}, {"sdp", m["sdp"]}, {"ice", m["ice"]}, {"steady", on_.config().steady}, {"pacing", on_.looks ? on_.looks()["pacing"] : Json()}});
}

// The picture has ended; the window waits for the next one.
void Screens::viewerGone() {
  if (!watched_ && watching_.kind() == Json::Null) return;
  watched_ = 0, watching_ = in_ = Json();
  if (viewer_) viewer_->say({{"t", "stream.stop"}});
  look_.peer(on_.peerName()), look_.stop();
  relook();
  screen_.stop(on_.peerName());
}

} // namespace td
