// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmic.h"
#include "jstext.h"

namespace td {

AppMic::AppMic(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)) {
  if (h_.selected) tick();
  load();
}

AppMic::~AppMic() { *alive_ = false, p_.loop.cancel(timer_); }

std::string AppMic::with() const {
  if (route_) return route_->target();
  const auto c = p_.peer();
  return c ? c->deviceId : "";
}

void AppMic::load() {
  const Json a = p_.settings()["audio"];
  if (mic_ || !(a["micSend"].yes() || a["micReceive"].yes())) return;
  Mic::Hooks m;
  m.cfg = [this] { return p_.settings()["audio"]; };
  m.connected = [this] { return !with().empty(); };
  m.send = [this](const Json &x) { route_ ? void(route_->send(x)) : p_.tell(x); };
  m.ice = [this] { return h_.ice(with()); };
  m.change = [this] { p_.push(); };
  m.open = [this] { open(); };
  m.close = [this] { // not at once: it may be what's being heard
    p_.loop.post([p = std::shared_ptr<Child>(std::move(program_)), w = std::shared_ptr<Pages::Page>(std::move(page_))] {});
  };
  m.toWin = [this](const Json &x) { tell(x); };
  m.pactl = h_.pactl;
  m.soon = [this](std::function<void()> f) { p_.loop.post(std::move(f)); };
  if (h_.selected) {
    m.current = [this] { return with(); };
    m.sticky = [this](const std::string &id) { route_->sticky(id); };
    MicRoute::Hooks r;
    const auto os = [this](const std::string &id) -> std::string {
      if (!p_.peers) return "";
      for (const AppPeer &x : p_.peers()) if (x.deviceId == id) return x.os.empty() ? "win" : x.os;
      return "";
    };
    r.connected = [os](const std::string &id) { return !os(id).empty(); };
    r.phone = [os](const std::string &id) { return os(id) == "ios" || os(id) == "android"; };
    r.selected = h_.selected;
    r.send = [this](const std::string &id, const Json &x) { p_.to(id, x); };
    r.welcome = [this] { mic_->welcome(); };
    r.closed = [this] { mic_->closed(); };
    r.leave = [this] { mic_->leave(); };
    r.message = [this](const Json &x) { mic_->message(x); };
    route_ = std::make_unique<MicRoute>(std::move(r));
  }
#ifdef _WIN32
  const Mic::Os os = Mic::Windows;
#elif defined(__APPLE__)
  const Mic::Os os = Mic::Mac;
  m.ask = [this](std::function<void(bool)> done) { microphoneAllowed(p_.window, std::move(done)); };
#else
  const Mic::Os os = Mic::Linux;
#endif
  mic_ = std::make_unique<Mic>(std::move(m), os);
  if (!route_) return mic_->apply(true);
  const std::string id = follows_ ? follows_->id : peer_.id;
  route_->inputPeer(id, bool(follows_)), route_->refresh();
  if (route_->target().empty()) mic_->apply(true); // else its welcome was that
}

void AppMic::apply() {
  load();
  if (mic_) mic_->apply();
}

void AppMic::welcome(const std::string &) {
  if (route_) route_->refresh();
  else if (mic_) mic_->welcome();
}

void AppMic::closed(const std::string &id) {
  if (peer_.pending || !peer_.id.empty()) peer_.forget(id);
  if (route_) route_->down(id), route_->refresh();
  else if (mic_) mic_->closed();
}

void AppMic::selected() {
  if (route_) route_->refresh();
}

bool AppMic::message(const std::string &from, const Json &m) {
  if (m["t"].s().rfind("mic.", 0) != 0) return false;
  if (route_) route_->heard(from, m);
  else if (mic_) mic_->message(m);
  return true;
}

// Once a second: whose mouse is here, or whose this one's went to (mesh-shadow.js). A new one counts after a while.
void AppMic::tick() {
  timer_ = p_.loop.after(1000, [this] { tick(); });
  const auto now = h_.crossing();
  const double t = double(p_.loop.now());
  const Json a = p_.settings()["audio"];
  if (now) peer_.note(now->first, now->second, t);
  if (a["micFollow"].yes()) {
    if (!follows_) follows_ = std::make_unique<InputPeer>(), follows_->take(peer_.id);
    follows_->dwell = a["micFollowMs"].kind() == Json::Number ? std::clamp(a["micFollowMs"].num(), 0.0, 10000.0) : 2000;
    if (now) follows_->note(now->first, now->second, t);
  } else follows_.reset();
  if (route_) route_->inputPeer(follows_ ? follows_->id : peer_.id, bool(follows_));
}

void AppMic::open() {
#ifdef _WIN32
  Pages::Want o; // hidden: it only carries sound
  o.page = p_.app / ".." / "shared" / "mic.html", o.preload = p_.app / ".." / "shared" / "preload-mic.js";
  o.at = {0, 0, 200, 100}, o.taskbar = false, o.autoplay = true;
  Pages::Heard x;
  x.said = [this](const std::string &channel, const Json &v) {
    if (channel == "mic-ready") mic_->ready();
    else if (channel == "mic-out") mic_->fromWin(v.at(0));
    else if (channel == "mic-state") mic_->fromWin(Json{{"state", v.at(0)}});
  };
  x.happened = [this](const std::string &what, const Json &) {
    if (what == "closed" && mic_) mic_->gone(), page_.reset();
  };
  page_ = p_.pages.open(o, std::move(x));
#else
  program_ = std::make_unique<Child>(p_.loop, std::vector<std::string>{p_.tdsound}, [this](const Json &x) {
    const Json &m = x["mic"];
    if (m["ready"].yes()) mic_->ready();
    else if (m.kind() == Json::Object) mic_->fromWin(m);
  }, [this] { mic_->gone(), program_.reset(); });
  program_->say(Json{{"mic", Json{{"t", "open"}}}});
#endif
}

void AppMic::tell(const Json &m) {
  if (program_) program_->say(Json{{"mic", m}});
  if (page_) page_->tell("mic", m);
}

void AppMic::stop() {
  p_.loop.cancel(timer_), timer_ = 0;
  if (mic_) mic_->shutdown();
}

} // namespace td
