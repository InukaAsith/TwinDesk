// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "screens.h"
#include "crypto.h"

namespace td {

namespace {
bool whole(const Json &v, double least, double most) { return v.kind() == Json::Number && v.num() == std::floor(v.num()) && v.num() >= least && v.num() <= most; }
bool port(const Json &m) { return whole(m["port"], 1, 65535); }
bool session(const Json &m) { return whole(m["session"], 1, 1e9); }
} // namespace

Screens::Screens(Loop &loop, std::string program, Hooks hooks)
    : loop_(loop), program_(std::move(program)), on_(std::move(hooks)),
#ifdef __APPLE__
      pcScreen_(loop, pcScreenHooks(), std::make_shared<PcScreen::Picked>(), false),
#else
      pcScreen_(loop, pcScreenHooks(), std::make_shared<PcScreen::Picked>(), false), // Wayland needs the portal first
#endif
      screen_(screenHooks()) {
  findMonitors();
}

Screens::~Screens() { *alive_ = false; }

void Screens::findMonitors() {
  if (finder_) return;
  finder_ = std::make_unique<Child>(loop_, std::vector<std::string>{program_, "monitors"}, [this](const Json &m) {
    if (!m["say"].is("monitors")) return;
    displays_.clear();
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
    });
  });
}

bool Screens::ours(const Json &m) {
  const std::string &t = m["t"].s();
  for (const char *p : {"tds.", "screen.", "stream.", "in."}) if (t.compare(0, strlen(p), p) == 0) return true;
  return false;
}

void Screens::welcome() {
  pcScreen_.welcome();
  screen_.welcome();
  pcScreen_.sendState();
}

void Screens::closed() {
  viewerGone();
  pcScreen_.closed();
  screen_.closed(on_.peerName());
}

void Screens::message(const Json &m) {
  const Json &t = m["t"];
  if (t.is("tds.offer")) return offer(m);
  if (t.is("tds.answer")) {
    if (sharer_ && port(m) && m["session"].is(sending_)) sharer_->say({{"op", "peer"}, {"ip", on_.address()}, {"port", m["port"]}});
    return;
  }
  if (t.is("tds.leave")) {
    if (sending_ && m["session"].is(sending_)) ended(sending_, "failed", "The other device doesn’t get the picture");
    return;
  }
  if (t.is("tds.stop")) {
    if (watched_ && m["session"].is(watched_)) viewerGone();
    return;
  }
  pcScreen_.message(m);
  screen_.message(m, on_.peerName());
}

Json Screens::view() const {
  return Json{{"share", pcScreen_.view()}, {"watch", screen_.view()}, {"out", out_}, {"in", in_}, {"window", window_.shown}};
}

// ---- the sharer ----

PcScreen::Hooks Screens::pcScreenHooks() {
  PcScreen::Hooks h;
  h.connected = on_.connected, h.transport = on_.transport, h.peerOs = on_.peerOs, h.send = on_.send, h.config = on_.config, h.log = on_.log;
  h.inputAllowed = [this] { return !on_.inputAllowed || on_.inputAllowed(); };
  h.inputRelease = [this] { if (on_.inputRelease) on_.inputRelease(); };
  h.input = [this](const Json &m, const ScreenRect &r) { if (on_.input) on_.input(m, r); };
  h.displays = [this] { return displays_; };
  h.sources = [this](std::function<void(std::vector<PcScreen::Source>)> fn) {
    std::vector<PcScreen::Source> all;
    for (const auto &d : displays_) all.push_back({d.id, d.label, d.id});
    fn(all);
  };
  h.sound = [](std::function<void(std::string, std::string)> fn) { fn("", ""); }; // the piece `sound`
  h.soundOff = [] {};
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
  return h;
}

int Screens::start(const PcScreen::Start &o) {
  const int s = sending_ = ++counter_;
  live_ = false;
  out_ = Json();
  if (!on_.tds()) { // an older TwinDesk, a phone or a browser: WebRTC, the piece `share-rtc`
    loop_.post([this, alive = alive_, s] { if (*alive) ended(s, "failed", "The other device has no TdStream"); });
    return s;
  }
  const std::string key = randomHex(32);
  sharer_ = std::make_unique<Child>(loop_, std::vector<std::string>{program_, "share"},
    [this, s, key, w = o.width, h = o.height](const Json &m) {
      if (m["say"].is("ready") && port(m)) return on_.send({{"t", "tds.offer"}, {"session", s}, {"port", m["port"]}, {"key", key}, {"width", w}, {"height", h}});
      sharerSaid(s, m);
    },
    [this, s, alive = alive_] { // it ended by itself: the capture broke
      loop_.post([this, s, alive] { if (*alive) ended(s, live_ ? "ended" : "failed", "Capturing: it stopped"); });
    });
  Json m{{"op", "share"}, {"key", key}, {"width", o.width}, {"height", o.height}, {"fps", o.fps}, {"mbps", o.mbps}, {"h265", true},
    {"x", o.rect.x}, {"y", o.rect.y}, {"w", o.rect.w}, {"h", o.rect.h}};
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
    out_ = m;
    pcScreen_.senderStats(s, m);
  } else if (m["say"].is("failed")) {
    const bool capture = m["why"].is("capture");
    const std::string error = capture ? "Capturing: " + m["error"].s() : m["error"].s();
    loop_.post([this, alive = alive_, s, error, over = capture && live_] { if (*alive) ended(s, over ? "ended" : "failed", error); });
  }
}

// PcScreen decides what comes next: again in a while, or not.
void Screens::ended(int s, const std::string &status, const std::string &error) {
  if (s != sending_) return;
  if (on_.log) on_.log("TdStream " + std::to_string(s) + " " + status + ": " + error);
  if (error.compare(0, 10, "Capturing:") == 0) findMonitors(); // the screen may have another size now
  pcScreen_.sender(s, status, error);
}

void Screens::stop(int s, bool tell) {
  if (s != sending_) return;
  const bool began = bool(sharer_); // else it was never offered: an older one isn't told of it either
  sending_ = 0, live_ = false;
  sharer_.reset();
  out_ = Json();
  if (began && tell && on_.connected()) on_.send({{"t", "tds.stop"}, {"session", s}});
}

// ---- the viewer ----

Screen::Hooks Screens::screenHooks() {
  Screen::Hooks h;
  h.connected = on_.connected, h.send = on_.send;
  h.change = [this] { if (on_.change) on_.change(); };
  h.window = [this] { return window_; };
  h.open = [this] { openWindow(); };
  h.hide = [this] { // the program goes with its window
    if (watched_) on_.send({{"t", "tds.leave"}, {"session", watched_}});
    watched_ = 0, in_ = Json();
    viewer_.reset();
    window_ = {};
    screen_.stop(on_.peerName());
    screen_.windowChanged();
  };
  h.title = [this](const std::string &t) { title_ = t, sayTitle(); };
  h.size = [this] {
    for (const auto &d : displays_) if (d.primary) return std::make_pair(int(d.w), int(d.h));
    return std::make_pair(0, 0);
  };
  return h;
}

void Screens::sayTitle() {
  if (viewer_) viewer_->say({{"op", "title"}, {"title", title_}});
}

void Screens::openWindow() {
  if (viewer_) return viewer_->say({{"op", "front"}});
  viewer_ = std::make_unique<Child>(loop_, std::vector<std::string>{program_, "view"}, [this](const Json &m) { viewerSaid(m); }, [this, alive = alive_] {
    loop_.post([this, alive, was = viewer_.get()] { if (*alive && viewer_ && viewer_.get() == was) screen_.windowClosed(); });
  });
  window_ = {true, false, false}; // shown when it says so
  title_ = on_.peerName().empty() ? "TwinDesk" : on_.peerName();
  sayTitle();
}

void Screens::viewerSaid(const Json &m) {
  const Json &say = m["say"];
  if (say.is("window")) {
    if (m["what"].is("closed")) return loop_.post([this, alive = alive_, was = viewer_.get()] { if (*alive && viewer_ && viewer_.get() == was) screen_.windowClosed(); });
    if (m["what"].is("failed")) return; // the program ends too
    window_.shown = true, window_.minimized = m["what"].is("minimized");
    return screen_.windowChanged();
  }
  if (!watched_ || !m["session"].is(watched_)) return; // of one before
  if (say.is("ready") && port(m)) on_.send({{"t", "tds.answer"}, {"session", watched_}, {"port", m["port"]}});
  else if (say.is("showing")) screen_.onInfo("Shared screen", m["width"].i(), m["height"].i(), on_.peerName());
  else if (say.is("stats")) {
    in_ = m;
    screen_.stats(m);
    if (on_.change) on_.change();
  } else if (say.is("failed")) {
    if (on_.log) on_.log("TdStream from there " + std::to_string(watched_) + ": " + m["error"].s());
    on_.send({{"t", "tds.leave"}, {"session", watched_}, {"why", m["error"]}});
    viewerGone();
  }
}

void Screens::offer(const Json &m) {
  if (!session(m) || !port(m) || !isHex(m["key"].s(), 64)) return;
  if (!viewer_) return on_.send({{"t", "tds.leave"}, {"session", m["session"]}}); // closed meanwhile
  watched_ = m["session"].i(), in_ = Json();
  viewer_->say({{"op", "join"}, {"session", watched_}, {"key", m["key"]}, {"ip", on_.address()}, {"port", m["port"]}});
}

// The picture has ended; the window waits for the next one.
void Screens::viewerGone() {
  if (!watched_) return;
  watched_ = 0, in_ = Json();
  if (viewer_) viewer_->say({{"op", "leave"}});
  screen_.stop(on_.peerName());
}

} // namespace td
