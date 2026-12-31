// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "webcap.h"
#include "child.h"
#include "js.h"
#include <cmath>

namespace td {

using S = std::string;

// ---- the programs ----

namespace {
struct Real final : WebProgram {
  std::unique_ptr<Child> child;
  std::shared_ptr<bool> alive = std::make_shared<bool>(true);
  ~Real() override { *alive = false; }
  void say(const Json &m) override { child->say(m); }
};
} // namespace

WebRun webPrograms(Loop &loop, S tdscreen, S tdsound) {
  return [&loop, tdscreen, tdsound](const S &which, std::function<void(const Json &)> said, std::function<void()> gone) -> std::unique_ptr<WebProgram> {
    auto p = std::make_unique<Real>();
    std::vector<S> command{which == "sound" ? tdsound : tdscreen};
    if (which != "sound") command.push_back(which);
    if (which == "view") command.push_back("hidden");
    // A turn later: it may be deleted in what it says.
    const auto later = [&loop, alive = p->alive](std::function<void()> fn) { loop.post([alive, fn = std::move(fn)] { if (*alive) fn(); }); };
    p->child = std::make_unique<Child>(loop, command, [later, said](const Json &m) { later([said, m] { said(m); }); }, [later, gone] { later(gone); }, 4 * 1024 * 1024);
    return p;
  };
}

// ---- capture ----

void WebCap::start(const Json &o) {
  stop();
  now_ = std::make_unique<Now>();
  const int s = now_->session = ++sessions_;
  const bool video = !o.has("video") || o["video"].yes();
  now_->opts = o, now_->opts.set("video", video);
  now_->mode = video && o["mode"].kind() == Json::String ? o["mode"].s() : "mirror", now_->dev = o["dev"];
  status("starting");
  if (!now_ || now_->session != s) return;
  if (!o["audio"].yes() || !on_.sound) return sounded("", "");
  now_->held = true;
  on_.sound(of(s, [this](const S &label, const S &error) { sounded(label, error); }));
}

void WebCap::sounded(const S &label, const S &error) {
  if (now_->opts["audio"].yes() && label.empty()) warn("no system sound" + (error.empty() ? S() : ": " + error));
  if (label.empty() && now_->held) now_->held = false; // acquire that failed holds nothing
  now_->label = label;
  if (!now_->opts["video"].yes()) return soundOnly();
  on_.display(now_->mode, now_->dev, of(now_->session, [this](const Display &d) { share(d); }));
}

void WebCap::share(const Display &d) {
  const int s = now_->session;
  if (!d || d->w <= 0 || d->h <= 0) return status("error: no screens (Screen Recording permission?)");
  const Json &o = now_->opts;
  const ScreenRect r = PcScreen::screenRect(*d, on_.wayland);
  // As getDisplayMedia has it: no higher than asked for, in the screen's own shape.
  const double w = std::round(d->w * d->scale), h = std::round(d->h * d->scale), most = o["maxH"].num(1080);
  const double k = h > most ? most / h : 1;
  const auto even = [](double v) { return std::max(2, int(std::round(v / 2)) * 2); };
  now_->program = on_.run("share", of(s, [this, s](const Json &m) { said(s, m); }), of(s, [this, s] { gone(s); }));
  if (!now_->program) return status("error: it couldn’t start");
  now_->program->say(Json{{"t", "start"}, {"session", s}, {"sourceId", d->id}, {"width", even(w * k)}, {"height", even(h * k)}, {"fps", o["fps"].num(60)}, {"mbps", o["mbps"].num(12)},
    {"codec", "h264"}, {"audio", false}, {"audioLabel", now_->label}, {"offer", Json{{"kind", "screen"}}}, {"rect", Json{{"x", r.x}, {"y", r.y}, {"w", r.w}, {"h", r.h}}}});
}

void WebCap::soundOnly() {
  const int s = now_->session;
  if (now_->label.empty()) return status("error: nothing to send");
  now_->program = on_.run("sound", of(s, [this, s](const Json &m) { heard(s, m); }), of(s, [this, s] { gone(s); }));
  if (!now_->program) return status("error: it couldn’t start");
  now_->program->say(Json{{"t", "open"}, {"id", "web"}});
  now_->program->say(Json{{"t", "start-send"}, {"id", "web"}, {"session", s}, {"label", now_->label}});
}

// tdscreen speaks as today's sender does (sender.h).
void WebCap::said(int s, const Json &m) {
  const Json &t = m["t"];
  if (t.is("rtc2.offer")) {
    on_.out(Json{{"t", "rtc.offer"}, {"session", s}, {"sdp", m["sdp"]}});
    return of(s, [this] { status("waiting for answer"); })();
  }
  if (t.is("rtc2.ice")) return on_.out(Json{{"t", "rtc.ice"}, {"session", s}, {"candidate", m["candidate"]}});
  if (m["status"].kind() != Json::String) return;
  const S st = m["status"].s(), error = m["error"].s();
  if (st == "connecting" && !now_->live) return; // its first word, before the offer went
  if (st == "live") now_->live = true;
  if (st == "ended") return status("error: capture ended");
  status(error.empty() ? st : "error: " + error);
}

void WebCap::heard(int s, const Json &m) {
  const Json &t = m["t"];
  if (t.is("audio.offer")) {
    on_.out(Json{{"t", "rtc.offer"}, {"session", s}, {"sdp", m["sdp"]}});
    return of(s, [this] { status("waiting for answer"); })();
  }
  if (t.is("audio.ice")) return on_.out(Json{{"t", "rtc.ice"}, {"session", s}, {"candidate", m["candidate"]}});
  if (!m.has("sending")) return;
  if (m["error"].kind() == Json::String && !m["error"].s().empty()) return status("error: " + m["error"].s());
  if (m["sending"].yes() == now_->live) return;
  now_->live = !now_->live;
  status(now_->live ? "live" : "disconnected");
}

void WebCap::gone(int) {
  now_->program.reset();
  status("error: capture ended");
}

void WebCap::remote(const Json &m) {
  if (!now_ || !now_->program || (m["session"].kind() != Json::Null && !m["session"].is(now_->session))) return;
  const bool sound = !now_->opts["video"].yes(), answer = m["t"].is("rtc.answer") && m["sdp"].kind() == Json::String;
  if (!answer && !(m["t"].is("rtc.ice") && js::truthy(m["candidate"]))) return;
  Json x{{"session", now_->session}};
  if (sound) x.set("id", "web");
  if (answer) x.set("t", sound ? "audio.answer" : "rtc2.answer"), x.set("sdp", m["sdp"]);
  else x.set("t", sound ? "audio.ice" : "rtc2.ice"), x.set("candidate", m["candidate"]);
  if (sound) x.set("dir", "w2m");
  now_->program->say(x);
}

void WebCap::stop() {
  if (!now_) return;
  const auto was = std::move(now_);
  was->program.reset();
  if (was->held && on_.soundOff) on_.soundOff();
  if (on_.release) on_.release(was->mode, was->dev);
  status("off");
}

} // namespace td
