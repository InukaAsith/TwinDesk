// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "webrecv.h"
#include "camring.h"
#include <condition_variable>
#include <mutex>
#include <thread>

namespace td {

using S = std::string;

namespace {
constexpr int kIdle = 60000; // ms its program stays after the last one stopped

// The speaker that's a virtual audio cable: apps take what plays there as a microphone.
bool cable(const S &name) {
  S low;
  for (const char c : name) low += char(tolower(uint8_t(c)));
  for (const char *x : {"cable input", "vb-audio", "blackhole", "loopback audio", "soundflower", "virtual cable", "twindesk microphone"}) if (low.find(x) != S::npos) return true;
  return false;
}
} // namespace

// 1.4 MB thirty times a second: copied beside the loop. The newest only, when that's slower than they come.
struct WebRecv::Frames {
  Frames(Loop &loop, std::unique_ptr<CamRing> r, std::function<void(S)> f) : loop_(loop), ring_(std::move(r)), out_(std::move(f)), thread_([this] { run(); }) {}
  ~Frames() {
    *alive_ = false;
    {
      std::lock_guard<std::mutex> l(m_);
      over_ = true;
    }
    wake_.notify_one();
    thread_.join();
  }
  void take(int n) {
    if (n < 0 || n >= CamRing::kPlaces) return;
    {
      std::lock_guard<std::mutex> l(m_);
      n_ = n;
    }
    wake_.notify_one();
  }

private:
  void run() {
    for (;;) {
      int n;
      {
        std::unique_lock<std::mutex> l(m_);
        wake_.wait(l, [&] { return over_ || n_ >= 0; });
        if (over_) return;
        n = std::exchange(n_, -1);
      }
      auto b = std::make_shared<S>(reinterpret_cast<const char *>(ring_->place(n)), CamRing::kFrame);
      loop_.post([alive = alive_, this, b] { if (*alive) out_(std::move(*b)); });
    }
  }
  Loop &loop_;
  const std::unique_ptr<CamRing> ring_;
  const std::function<void(S)> out_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  std::mutex m_;
  std::condition_variable wake_;
  int n_ = -1;
  bool over_ = false;
  std::thread thread_; // last
};

WebRecv::WebRecv(Loop &loop, Hooks h) : loop_(loop), on_(std::move(h)) {}
WebRecv::~WebRecv() {
  *alive_ = false;
  for (Side *s : {&cam_, &mic_, &scr_}) loop_.cancel(s->idle);
}

WebRecv::Side *WebRecv::side(const S &kind) { return kind == "cam" ? &cam_ : kind == "mic" ? &mic_ : kind == "scr" ? &scr_ : nullptr; }

void WebRecv::from(const Json &dev, const Json &m, const Json &allow) {
  const S t = m["t"].s(), id = dev["id"].s(), name = dev["name"].s();
  const size_t dot = t.find('.');
  const S kind = t.substr(0, dot), what = dot == S::npos ? "" : t.substr(dot + 1);
  Side *s = side(kind);
  if (!s) return;
  if (what == "offer") {
    if (kind == "scr") opts_ = allow;
    else if (const S why = on_.allowed ? on_.allowed(kind) : ""; !why.empty()) return on_.out(id, Json{{"t", kind + ".state"}, {"status", "error: " + why}});
    if (!s->dev.empty() && s->dev != id) on_.out(s->dev, Json{{"t", kind + ".state"}, {"status", "off"}, {"why", name + " took over"}});
    s->dev = id, s->status = "connecting", s->name = name;
    const int session = s->session = ++sessions_;
    on_.change();
    if (s->session == session && s->dev == id) offer(kind, m);
    return;
  }
  if (s->dev != id) return;
  if (what == "stop") return stop(kind);
  if (what != "ice" || !s->program || !m["candidate"]) return;
  if (kind == "mic") s->program->say(Json{{"t", "audio.ice"}, {"id", "web"}, {"dir", "m2w"}, {"session", s->session}, {"candidate", m["candidate"]}});
  else s->program->say(Json{{"t", "rtc.ice"}, {"session", s->session}, {"candidate", m["candidate"]}});
}

void WebRecv::offer(const S &kind, const Json &m) {
  Side &s = *side(kind);
  loop_.cancel(s.idle), s.idle = 0;
  if (!s.program) {
    s.there = false;
    s.program = on_.run(kind == "cam" ? "camera" : kind == "mic" ? "sound" : "view", [this, kind](const Json &x) { said(kind, x); }, [this, kind] { gone(kind); });
    if (!s.program) return failed(kind, "error: it couldn’t start");
    if (kind == "mic") s.program->say(Json{{"t", "open"}, {"id", "web"}});
    if (kind == "cam" && set_) camera(set_);
  }
  if (kind == "scr") s.program->say(Json{{"op", "title"}, {"title", s.name}});
  if (m["sdp"].kind() != Json::String) return failed(kind, "error: no offer");
  // Without it the line would come up and show nothing.
  if (const S &sdp = m["sdp"].s(); kind != "mic" && sdp.find("m=video") != S::npos && sdp.find("H264/90000") == S::npos) return failed(kind, "error: This browser can’t send H.264 video");
  if (kind == "mic") s.program->say(Json{{"t", "audio.offer"}, {"id", "web"}, {"session", s.session}, {"sdp", m["sdp"]}});
  else s.program->say(Json{{"t", "rtc.offer"}, {"session", s.session}, {"sdp", m["sdp"]}, {"codecs", "h264"}});
}

void WebRecv::state(const S &kind, const S &status, const S *out) {
  Side &s = *side(kind);
  const S dev = s.dev;
  s.status = status;
  if (out) s.out = *out;
  if (kind == "scr" && status == "live" && !s.there && s.program) {
    s.there = true;
    s.program->say(Json{{"op", "front"}});
    options(opts_);
  }
  if (!dev.empty()) on_.out(dev, Json{{"t", kind + ".state"}, {"status", status}, {"out", s.out}});
  on_.change();
}

void WebRecv::said(const S &kind, const Json &m) {
  Side &s = *side(kind);
  const Json &t = m["t"], &say = m["say"];
  if (say.is("ring")) {
    frames_.reset();
    if (auto r = CamRing::open(m["name"].s(), false); r && on_.frame) frames_ = std::make_unique<Frames>(loop_, std::move(r), on_.frame);
    return;
  }
  if (say.is("frame")) return frames_ ? frames_->take(m["n"].i(-1)) : void();
  if (say.is("preview")) return on_.preview && !s.dev.empty() ? on_.preview(js::unbase64(m["jpeg"].s())) : void();
  if (say.is("window")) return m["what"].is("closed") ? windowClosed() : void();
  if (kind == "mic" && m.has("receiving")) {
    const S error = m["error"].kind() == Json::String ? m["error"].s() : "";
    if (s.dev.empty()) return;
    if (!m["receiving"].yes()) {
      if (s.status == "live") state(kind, "failed");
      else if (!error.empty()) {
        const size_t at = error.find("{Name}");
        state(kind, "error: " + (at == S::npos ? error : error.substr(0, at) + s.name + error.substr(at + 6)));
        stop(kind), s.program.reset(); // it would say so again
      }
      return;
    }
    if (s.status == "live") return;
    S out, id;
    for (const Json &o : m["info"]["outs"].list()) if (id.empty() && cable(o["name"].s())) id = o["id"].s(), out = o["name"].s();
    Json to = Json::List{};
    to.push(Json{{"id", id}, {"vol", 1}, {"delay", 0}});
    s.program->say(Json{{"t", "route"}, {"id", "web"}, {"outs", to}, {"volume", 1}, {"sync", 0}, {"buffer", 0}});
    return state(kind, "live", &out);
  }
  if (s.dev.empty() || !m["session"].is(s.session)) return;
  if (t.is("rtc.answer") || t.is("audio.answer")) return on_.out(s.dev, Json{{"t", kind + ".answer"}, {"sdp", m["sdp"]}});
  if (t.is("rtc.ice") || t.is("audio.ice")) return on_.out(s.dev, Json{{"t", kind + ".ice"}, {"candidate", m["candidate"]}});
  if (say.is("line")) {
    const S st = m["state"].is("connected") ? "live" : m["state"].s();
    if (m["error"].kind() == Json::String && !m["error"].s().empty()) return failed(kind, "error: " + m["error"].s());
    if (st == "closed") return;
    if (kind == "scr" && st == "failed") return failed(kind, st); // as its window does it: over
    state(kind, st);
  }
}

// It's over, and the page hears so.
void WebRecv::failed(const S &kind, const S &status) {
  const S dev = side(kind)->dev;
  state(kind, status);
  if (side(kind)->dev != dev) return;
  stop(kind);
  if (kind == "scr" && !dev.empty()) on_.out(dev, Json{{"t", "scr.state"}, {"status", "off"}, {"out", ""}});
}

void WebRecv::windowClosed() {
  const S dev = scr_.dev;
  if (!dev.empty()) on_.out(dev, Json{{"t", "scr.state"}, {"status", "off"}, {"why", "Closed on the computer"}});
  stop("scr");
}

// It ended by itself.
void WebRecv::gone(const S &kind) {
  Side &s = *side(kind);
  s.program.reset();
  if (kind == "cam") frames_.reset();
  if (s.dev.empty()) return;
  if (kind == "scr") return windowClosed();
  failed(kind, "error: it stopped");
}

void WebRecv::options(const Json &a) {
  opts_ = a;
  if (!scr_.program || !scr_.there) return;
  scr_.program->say(Json{{"op", "top"}, {"on", js::truthy(a["scrTop"])}});
  scr_.program->say(Json{{"op", "full"}, {"on", js::truthy(a["scrFull"])}});
  scr_.program->say(Json{{"op", "audio"}, {"on", !a["scrSound"].is(false)}, {"volume", 1}});
}
void WebRecv::show() {
  if (scr_.program && !scr_.dev.empty()) scr_.there = true, scr_.program->say(Json{{"op", "front"}});
}
void WebRecv::camera(const Json &set) {
  set_ = set;
  if (cam_.program) cam_.program->say(Json{{"op", "camera"}, {"vcam", set["vcam"]}, {"rotate", set["rotate"]}, {"mirror", set["mirror"]}});
}

void WebRecv::stopDevice(const S &id) {
  for (const char *k : {"cam", "mic", "scr"}) if (side(k)->dev == id) stop(k);
}
void WebRecv::stopAll() {
  for (const char *k : {"cam", "mic", "scr"}) stop(k);
}
void WebRecv::stop(const S &kind) {
  Side *s = side(kind);
  if (!s || s->dev.empty()) return;
  const S dev = std::exchange(s->dev, "");
  s->status = "off", s->session = ++sessions_;
  if (kind == "scr") s->program.reset(), s->there = false;
  else if (s->program) {
    s->program->say(kind == "mic" ? Json{{"t", "audio.stop"}, {"id", "web"}} : Json{{"t", "stream.stop"}});
    idle(kind);
  }
  // A turn later: the page shows only the first word on why, and the window's comes after this.
  if (kind != "scr") loop_.post([this, alive = alive_, dev, m = Json{{"t", kind + ".state"}, {"status", "off"}, {"out", s->out}}] { if (*alive) on_.out(dev, m); });
  on_.change();
}
void WebRecv::idle(const S &kind) {
  Side &s = *side(kind);
  loop_.cancel(s.idle);
  s.idle = loop_.after(kIdle, [this, kind, alive = alive_] {
    if (!*alive) return;
    Side &x = *side(kind);
    x.idle = 0;
    if (!x.dev.empty()) return;
    x.program.reset();
    if (kind == "cam") frames_.reset();
  });
}

S WebRecv::holder(const S &kind) const { return side(kind) ? side(kind)->dev : ""; }

Json WebRecv::view() const {
  Json v;
  for (const char *k : {"cam", "mic", "scr"}) {
    const Side &s = *side(k);
    Json x{{"status", s.status}, {"dev", s.dev.empty() ? Json() : Json(s.dev)}};
    if (S(k) == "mic" || !s.out.empty()) x.set("out", s.out);
    if (!s.name.empty()) x.set("name", s.name);
    v.set(k, x);
  }
  return v;
}

WebHub::Receiver WebRecv::receiver() {
  WebHub::Receiver r;
  r.from = [this](const Json &d, const Json &m, const Json &a) { from(d, m, a); };
  r.stopAll = [this] { stopAll(); };
  r.stopDevice = [this](const S &id) { stopDevice(id); };
  r.stop = [this](const S &k) { stop(k); };
  r.holder = [this](const S &k) { return holder(k); };
  r.options = [this](const Json &a) { options(a); };
  r.view = [this] { return view(); };
  return r;
}

} // namespace td
