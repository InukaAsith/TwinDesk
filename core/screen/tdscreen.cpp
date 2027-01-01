// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The program the engine starts for a screen (engine/screens.cpp), so that capture, codecs and the window are only in
// memory while they're used. It says and is told one JSON object a line; it ends when its stdin does.
//   tdscreen monitors   {"monitors":[…]} and ends
//   tdscreen share      told {op:'share', session, key, display|x,y,w,h, width, height, fps, mbps, h265, strict, audioLabel?} and {op:'peer', ip, port};
//                       says ready (its port), live, stats, and failed {why: 'capture'|'line'}
//   tdscreen view       a window; told {op:'join', session, key, ip, port}, leave, title, front, audio {on, volume}, input {on}; says ready,
//                       showing, stats, window, focus {on}, failed, and in.* (the mouse and keys over it) while input is on
//   tdscreen portal     Wayland's screen picker, for as long as a screen is picked (linux/portal.h)
//                       Told over {look} (overlay.h) and cell {x, y, n, of}; says press {what}, drop {paths, x, y}, at {x, y, w, h, full, normal} and
//                       picture, the first one of each stream. view at=x,y,w,h: where it opens
//   tdscreen view hidden   the same, the window not there before `front`; told full {on} and top {on} too
//   tdscreen view app   another computer's app, or `view menu`, a menu of one: there once told {op:'place', first, x, y, w, h}; told most, icon
//                       too, and says place (screen.h)
//                       A Mac's apps cut out of its screen: told {op:'cuts', list: [{wid, x, y, w, h, title}]}, {op:'dress', wid, width, height, aspect,
//                       w, h, px, app, start, name, ico}, hide; says cut {wid, what: made|closed, x, y, pixels} (where it is) and app.focus {wid}
//   tdscreen take       a phone's own screen: told {op:'take', key, ip, port}; says ready, video {data} (base64, one whole picture as the
//                       phone packed it) and failed
//   tdscreen camera     a web device's camera: told rtc.offer, rtc.ice, stream.stop and {op:'camera', vcam, rotate, mirror};
//                       says rtc.answer, rtc.ice, line {state}, preview {jpeg} (base64, 12 a second) and, while vcam is
//                       on, ring {name} once and frame {n} up to 30 a second: where in it the picture is (camring.h, camout.h)
// Through WebRTC (rtc.cpp) both speak as today's windows do: share is told start, rtc2.answer, rtc2.ice, rtc.detail and
// says rtc2.offer, rtc2.ice, {status} and stats, for one session; a KDE window's and its menus' are all in the window's program,
// which is told geometry and stop too. An app's window goes through TdStream the same way: start with a key, and what it says is
// share's, with its session. view is told rtc.offer, rtc.ice, stream.stop and says rtc.answer, rtc.ice.
#include "../engine/camring.h"
#include "../engine/crypto.h"
#include "../engine/js.h"
#include "../engine/json.h"
#include "camout.h"
#include "here.h"
#include "pace.h"
#include "picture.h"
#include "rtc.h"
#include "screen.h"
#include "screensound.h"
#include "windowcapture.h"
#ifdef __linux__
#include "linux/kde.h"
#include "linux/portal.h"
#endif
#include <algorithm>
#include <atomic>
#include <deque>
#include <iostream>
#include <mutex>

using namespace td;

namespace {

constexpr uint64_t kComeUp = 6000, kSilent = 5000; // ms: for the line to come up, and without a word on it

std::mutex g_out;
void say(const Json &m) {
  std::lock_guard<std::mutex> l(g_out);
  std::cout << m.text() << std::endl;
}

bool keyOf(const Json &m, uint8_t (&key)[32]) {
  const std::string &s = m["key"].s();
  if (s.size() != 64 || s.find_first_not_of("0123456789abcdef") != std::string::npos) return false;
  for (size_t k = 0; k < 32; k++) key[k] = uint8_t(strtoul(s.substr(k * 2, 2).c_str(), nullptr, 16));
  return true;
}

// The line: up, and still there?
struct Line {
  uint64_t since = clockUs();
  bool up = false;
  bool dead(const tds_stats &st) {
    if (st.heard_ms < 1000) up = true;
    return up ? st.heard_ms > kSilent : clockUs() - since > kComeUp * 1000;
  }
};

// What sends one picture: through TdStream, or WebRTC (rtc.cpp). For an app's window both are told start, inset and stop.
class Sending {
public:
  virtual ~Sending() = default;
  virtual void message(const Json &m) = 0;
  virtual void tick() = 0;
  virtual bool over() const = 0;
};
class RtcSending final : public Sending {
public:
  RtcSending(const Json &m, Say say, std::shared_ptr<Grab> grab = nullptr) : it_(m, std::move(say), std::move(grab)) {}
  void message(const Json &m) override { it_.message(m); }
  void tick() override { it_.tick(); }
  bool over() const override { return it_.over(); }

private:
  RtcSender it_;
};
class TdsSending final : public Sending {
public:
  // {op:'share', …}: a screen. {t:'start', session, key, …}, as WebRTC's: an app's window, and each thing it says has the session.
  TdsSending(const Json &m, Say say, std::shared_ptr<Grab> grab = nullptr) : say_(std::move(say)), session_(m["session"]) {
    uint8_t key[32];
    ShareOptions o;
    o.display = uint32_t(m["display"].num());
    o.x = m["x"].i(), o.y = m["y"].i(), o.w = m["w"].i(), o.h = m["h"].i();
    o.width = m["width"].i(), o.height = m["height"].i(), o.fps = std::clamp(m["fps"].i(60), 1, 240), o.h265 = m["h265"].yes() && !m["kdeParent"];
    o.capture = m["capture"].s(), o.colors = m["colors"].is("full");
    o.portal = m["portal"].s(), o.picked = m["sourceId"].s(); // Wayland's
    if (m["t"].is("start")) {
      o.follow = true;
      cut_ = !grab;
      if (grab) o.grab = std::move(grab), o.width = o.height = 0;
      else {
        o.window = windowcapture::source(o.picked);
        bool picked = false;
#ifdef __linux__
        picked = !o.portal.empty() && windowcapture::portal(o.picked);
#endif
        if (!o.window && !picked) {
          fail("capture", "the window isn’t there");
          return;
        }
      }
    }
    const double most = std::clamp(m["mbps"].num(20), 1.0, 500.0) * 1e6;
    if (!keyOf(m, key) || !(tds_ = tds_open(1, key, 0, o.fps, most, 1e6, most, hears()))) {
      fail("line", "no socket");
      return;
    }
    line_to_ = tds_;
    tds_here(tds_, here().c_str());
    To to(tds_);
    if (m["strict"].yes()) to.strict = true, tds_strict(tds_); // TwinDesk without Node.js
    share_ = Share::start(to, o);
    message(Json{{"t", "inset"}, {"inset", m["inset"]}});
    if (m["audioLabel"]) {
      sound_ = std::make_unique<ScreenSoundOut>(m["audioLabel"].s(), [t = tds_](int64_t, const uint8_t *d, size_t n) { tds_sound(t, d, n); });
      sound_->kbps(m["soundKbps"].i());
      if (!sound_->on()) sound_.reset();
    }
    tell({{"say", "ready"}, {"port", int(tds_port(tds_))}});
  }
  ~TdsSending() override {
    sound_.reset(), share_.reset();
    if (tds_) tds_close(tds_);
  }
  bool over() const override { return over_; }
  void message(const Json &m) override {
    if (over_) return;
    if (m["op"].is("peer") && !tds_peer(tds_, m["ip"].c(), uint16_t(m["port"].i()))) fail("line", "not an address");
    const auto side = [&](size_t k) { return std::clamp(m["inset"].at(k).i(), 0, 16384); };
    if (cut_ && m["t"].is("inset")) share_->inset(side(0), side(1), side(2), side(3));
  }
  void tick() override {
    if (!tds_ || over_) return;
    const auto line = tds_get_stats(tds_);
    if (full_.exchange(false)) share_->colors();
    const auto st = share_->stats();
    const std::string err = share_->error();
    if (!err.empty()) return fail("capture", err);
    if (line_.dead(line)) return fail("line", line_.up ? "the other side has gone" : "the line didn’t come up");
    if (!live_ && line_.up && st.encoded) live_ = true, tell({{"say", "live"}});
    if (sound_) sound_->line(line.rate);
    if (live_ && ++ticks_ % 10 == 0) {
      char to[64] = ""; // where it sends to just now: the home network, or Tailscale
      tds_where(tds_, to, sizeof to);
      tell({{"say", "stats"}, {"captured", st.captured}, {"encoded", st.encoded}, {"left", st.left}, {"encodeMs", st.encodeMs}, {"hardware", st.hardware}, {"how", st.how}, {"codec", st.codec == 2 ? "H.265" : "H.264"},
        {"mbps", line.rate / 1e6}, {"rtt", line.rtt_ms}, {"loss", line.loss}, {"restarts", double(line.restarts)}, {"paused", double(line.paused_ms)}, {"width", st.width}, {"height", st.height}, {"to", to}});
    }
  }

private:
  // What the viewer says on TdStream's own way: {"t":"pace","fps":60}, its decoder is behind (pace.h); {"t":"colors"}, it shows 4:4:4.
  tds_callbacks hears() {
    tds_callbacks cb{};
    cb.ctx = this;
    cb.message = [](void *c, const uint8_t *d, size_t n) {
      Json x;
      auto *own = static_cast<TdsSending *>(c);
      tds *t = own->line_to_;
      if (!t || !Json::parse(std::string(reinterpret_cast<const char *>(d), n), x)) return;
      if (x["t"].is("pace")) tds_fps(t, x["fps"].num());
      if (x["t"].is("colors")) own->full_ = true; // tick() passes it on
    };
    return cb;
  }
  void tell(Json m) {
    if (session_) m.set("session", session_);
    say_(m);
  }
  void fail(const char *why, const std::string &error) {
    over_ = true;
    tell({{"say", "failed"}, {"why", why}, {"error", error}});
  }
  const Say say_;
  const Json session_;
  tds *tds_ = nullptr;
  std::atomic<tds *> line_to_{nullptr}; // the same, for its own thread
  std::unique_ptr<Share> share_;
  std::unique_ptr<ScreenSoundOut> sound_;
  std::atomic<bool> full_{false};
  Line line_;
  bool live_ = false, over_ = false, cut_ = false; // cut_: its invisible border is cut off here
  int ticks_ = 0;
};
std::unique_ptr<Sending> sending(const Json &m, Say say, std::shared_ptr<Grab> grab = nullptr) {
  if (m["op"].is("share") || m["key"]) return std::make_unique<TdsSending>(m, std::move(say), std::move(grab));
  return std::make_unique<RtcSending>(m, std::move(say), std::move(grab));
}

class Sharer {
public:
  bool over() const { return one_ && one_->over(); } // not KDE's: a menu that failed leaves its window

  void line(const std::string &text) {
    Json m;
    if (!Json::parse(text, m)) return;
    if (kde(m)) return;
    if (one_) one_->message(m);
    else if (m["t"].is("start") || m["op"].is("share")) one_ = sending(m, say);
  }
  void tick() {
    if (one_) return one_->tick();
#ifdef __linux__
    for (const auto &[s, r] : windows_) r->tick();
#endif
  }

private:
#ifdef __linux__
  // KDE's windows: sender.js kdeFeeds.
  bool kde(const Json &m) {
    const int s = m["session"].i();
    const Json &t = m["t"];
    if (t.is("start") && m["kdeWindow"] && !one_) {
      if (!feeds_) feeds_ = std::make_unique<kde::Feeds>([](int session, const std::string &why) { say({{"session", session}, {"status", "failed"}, {"error", why}}); });
      if (windows_.count(s)) return true;
      const auto grab = feeds_->start(s, m["kdeCapture"].s(), m["kdeWindow"].s(), m["kdeParent"].i(), m["fps"].i());
      windows_[s] = sending(m, [this](const Json &x) {
        if (x["status"].is("live") || x["say"].is("live")) feeds_->live(x["session"].i());
        if (x["videoSent"].yes() || x["say"].is("live")) feeds_->sent(x["session"].i());
        say(x);
      }, grab);
      return true;
    }
    const auto w = windows_.find(s);
    if (w == windows_.end()) return feeds_ != nullptr;
    if (t.is("geometry")) feeds_->geometry(s, m["info"]);
    else if (t.is("stop")) feeds_->stop(s), windows_.erase(w);
    else w->second->message(m);
    return true;
  }

  std::unique_ptr<kde::Feeds> feeds_;
  std::map<int, std::unique_ptr<Sending>> windows_; // KDE's, by session: they speak to the feeds until they're gone
#else
  bool kde(const Json &) { return false; }
#endif
  std::unique_ptr<Sending> one_;
};

class Viewer {
public:
  explicit Viewer(bool hidden, View::Kind kind = View::Screen, const Rect4 &at = {}) : app_(kind != View::Screen), view_(View::make(true, "TwinDesk", hidden, kind, at)) {
    view_->onPress([](const std::string &id) { say({{"say", "press"}, {"what", id}}); });
    view_->onDrop([](const std::vector<std::string> &paths, double x, double y) {
      Json l = Json::List{};
      for (const auto &p : paths) l.push(p);
      say({{"say", "drop"}, {"paths", l}, {"x", x < 0 ? Json() : Json(x)}, {"y", y < 0 ? Json() : Json(y)}});
    });
    view_->onAt([](const View::At &a) {
      say({{"say", "at"}, {"x", a.now.x}, {"y", a.now.y}, {"w", a.now.w}, {"h", a.now.h}, {"full", a.full}, {"normal", Json{{"x", a.normal.x}, {"y", a.normal.y}, {"w", a.normal.w}, {"h", a.normal.h}}}});
    });
    view_->onPlace([](const View::Place &p) {
      say({{"say", "place"}, {"x", p.x}, {"y", p.y}, {"w", p.w}, {"h", p.h}, {"left", p.left}, {"top", p.top}, {"right", p.right}, {"bottom", p.bottom}, {"min", p.min}, {"last", p.last}, {"window", std::to_string(p.window)}});
    });
    view_->onWindow([this](const char *what) {
      say({{"say", "window"}, {"what", what}});
      if (!strcmp(what, "failed")) over_ = true;
    });
    view_->onHand([](const Hand &h) { // as today's window says it
      if (h.pen) {
        const PenInk &i = h.ink;
        Json m{{"t", h.what == Hand::Down ? "in.md" : h.what == Hand::Up ? "in.mu" : "in.mm"}, {"x", h.x}, {"y", h.y}}, pen{{"p", i.p}, {"tx", i.tx}, {"ty", i.ty}, {"tw", i.tw}, {"c", i.c}, {"er", i.er}, {"bar", i.bar}};
        if (i.out) pen.set("out", true);
        if (h.what != Hand::Move) m.set("b", h.button);
        m.set("pen", pen);
        return say(m);
      }
      switch (h.what) {
        case Hand::Move: return say({{"t", "in.mm"}, {"x", h.x}, {"y", h.y}});
        case Hand::Down: return say({{"t", "in.md"}, {"x", h.x}, {"y", h.y}, {"b", h.button}});
        case Hand::Up: return say({{"t", "in.mu"}, {"x", h.x}, {"y", h.y}, {"b", h.button}});
        case Hand::Wheel: return say({{"t", "in.wh"}, {"dx", h.x}, {"dy", h.y}});
        case Hand::KeyDown:
          if (h.mods >= 0) return say({{"t", "in.kd"}, {"code", h.code}, {"mods", h.mods}}); // one whose key-up never came is let go of there
          return say({{"t", "in.kd"}, {"code", h.code}});
        case Hand::KeyUp: return say({{"t", "in.ku"}, {"code", h.code}});
        case Hand::Focus: case Hand::Blur: return say({{"say", "focus"}, {"on", h.what == Hand::Focus}});
      }
    });
    view_->onCut([](int64_t wid, const char *what, const View::Room &r) {
      if (!strcmp(what, "focus")) return say({{"t", "app.focus"}, {"wid", double(wid)}});
      say({{"say", "cut"}, {"wid", double(wid)}, {"what", what}, {"x", r.x}, {"y", r.y}, {"pixels", r.pixels}});
    });
    view_->decoded = [this](uint32_t at, int w, int h) {
      bool first, began;
      done(at);
      {
        std::lock_guard<std::mutex> l(m_);
        pictures_++;
        began = std::exchange(blank_, false);
        first = !waiting_ ? false : w_ != w || h_ != h;
        if (first) w_ = w, h_ = h;
      }
      if (began) say({{"say", "picture"}});
      if (first && !rtc_) say({{"say", "showing"}, {"session", session_.load()}, {"width", w}, {"height", h}});
    };
  }
  ~Viewer() { leave(); }
  bool over() const { return over_; }

  void line(const std::string &text) {
    Json m;
    if (!Json::parse(text, m)) return;
    const Json &op = m["op"], &t = m["t"];
    if (t.is("rtc.offer")) offer(m);
    else if (t.is("rtc.ice")) {
      if (watching_ && m["session"].is(session_)) watching_->ice(m);
    } else if (t.is("stream.stop")) leave(), view_->clear();
    else if (op.is("join")) join(m);
    else if (op.is("leave")) leave(), view_->clear();
    else if (op.is("title")) view_->title(m["title"].s());
    else if (op.is("front")) view_->front();
    else if (op.is("full")) view_->full(m["on"].yes());
    else if (op.is("top")) view_->top(m["on"].yes());
    else if (op.is("input")) view_->input(m["on"].yes());
    else if (op.is("place")) view_->place(m["x"].i(), m["y"].i(), m["w"].i(), m["h"].i(), m["first"].yes());
    else if (op.is("most")) view_->most(m["w"].i(), m["h"].i());
    else if (op.is("icon")) view_->icon(m["w"].i(), m["h"].i(), js::unbase64(m["px"].s()), m["app"].s());
    else if (op.is("hide")) view_->hide();
    else if (op.is("over")) view_->over(m["look"]), view_->generate(m["look"]["framegen"].yes());
    else if (op.is("cell")) view_->cell(m["x"].i(), m["y"].i(), m["n"].i(), m["of"].i(1));
    else if (op.is("cuts")) {
      std::vector<View::Cut> l;
      for (const Json &c : m["list"].list()) l.push_back({int64_t(c["wid"].num()), c["x"].num(), c["y"].num(), c["w"].num(), c["h"].num(), c["title"].s()});
      view_->cuts(l);
    } else if (op.is("dress")) {
      const auto wid = int64_t(m["wid"].num());
      view_->look(wid, {m["w"].i(), m["h"].i(), js::unbase64(m["px"].s()), m["app"].s(), m["start"].s(), m["name"].s(), m["ico"].s()});
      view_->dress(wid, m["width"].num(), m["height"].num(), m["aspect"].num());
    }
    else if (op.is("audio")) sound_.volume(m["on"].yes(), m["volume"].num(1));
  }
  void tick() {
    if (rtc_) {
      if (++ticks_ % 10) return;
      std::lock_guard<std::mutex> l(m_);
      return watching_->stats(w_, h_, std::exchange(pictures_, 0), view_->how());
    }
    if (!tds_) return;
    const auto line = tds_get_stats(tds_);
    if (line_.dead(line)) {
      say({{"say", "failed"}, {"session", session_.load()}, {"error", line_.up ? "the other side has gone" : "the line didn’t come up"}});
      leave(), view_->clear();
      return;
    }
    if (++ticks_ % 10) return;
    std::lock_guard<std::mutex> l(m_);
    if (waiting_ && w_) say({{"say", "stats"}, {"session", session_.load()}, {"fps", pictures_}, {"refused", refused_}, {"width", w_}, {"height", h_},
      {"codec", codec_ == H265 ? "H.265" : "H.264"}, {"mbps", std::round(double(bytes_.exchange(0)) * 8 / 1e5) / 10}, {"keyframes", keys_.load()}, {"dropped", refused_}, {"decoder", view_->how().decoder}, {"hw", view_->how().hardware}, {"decodeMs", view_->how().ms}});
    pictures_ = 0;
  }

private:
  // How long the decoder takes with each picture, and so how many it manages (pace.h).
  void came(uint32_t at) {
    std::lock_guard<std::mutex> l(paceM_);
    const uint64_t now = clockUs();
    pace_.in(now), under_.emplace_back(at, now);
    if (under_.size() > 600) under_.pop_front();
  }
  void done(uint32_t at) {
    std::lock_guard<std::mutex> l(paceM_); // held to the end: leave() closes the line only without it
    const auto it = std::find_if(under_.begin(), under_.end(), [&](const auto &u) { return u.first == at; });
    if (it == under_.end()) return;
    const int fps = pace_.out(clockUs(), it->second);
    under_.erase(under_.begin(), it + 1);
    if (fps < 0 || !says_) return;
    const std::string m = Json{{"t", "pace"}, {"fps", fps}}.text();
    tds_message(says_, reinterpret_cast<const uint8_t *>(m.data()), m.size());
  }
  void join(const Json &m) {
    leave(), view_->clear();
    uint8_t key[32];
    session_ = m["session"].i();
    tds_callbacks cb{};
    cb.ctx = this;
    cb.frame = [](void *c, uint32_t, uint32_t, uint32_t at, const uint8_t *d, size_t n) {
      auto *v = static_cast<Viewer *>(c);
      v->bytes_ += n;
      if (n > 1) v->codec_ = d[0], v->keys_ += d[1] != 0;
      v->came(at);
      if (v->view_->frame(d, n, at)) return;
      if (tds *t = v->rx_) tds_key(t);
      std::lock_guard<std::mutex> l(v->m_);
      v->refused_++;
    };
    cb.sound = [](void *c, uint32_t n, const uint8_t *d, size_t len) { static_cast<Viewer *>(c)->sound_.push(int64_t(n) * kScreenSoundMs * kSoundRate / 1000, d, len); };
    {
      std::lock_guard<std::mutex> l(m_);
      waiting_ = blank_ = true, w_ = h_ = pictures_ = refused_ = 0;
    }
    if (!keyOf(m, key) || !(tds_ = tds_open(0, key, 0, 0, 0, 0, 0, cb)) || (rx_ = tds_, !tds_peer(tds_, m["ip"].c(), uint16_t(m["port"].i())))) {
      leave();
      return say({{"say", "failed"}, {"session", session_.load()}, {"error", "no socket"}});
    }
    line_ = {};
    bytes_ = keys_ = 0;
    {
      std::lock_guard<std::mutex> l(paceM_);
      says_ = tds_;
    }
    tds_here(tds_, here().c_str());
#ifdef __linux__
    if (!app_) { // the whole picture: what's cut out of it, and what others get of it, is 4:2:0
      const std::string can = Json{{"t", "colors"}}.text();
      tds_message(tds_, reinterpret_cast<const uint8_t *>(can.data()), can.size());
    }
#endif
    if (app_) view_->input(true);
    say({{"say", "ready"}, {"session", session_.load()}, {"port", int(tds_port(tds_))}});
  }
  void offer(const Json &m) {
    leave(), view_->clear();
    session_ = m["session"].i();
    {
      std::lock_guard<std::mutex> l(m_);
      waiting_ = blank_ = true, w_ = h_ = pictures_ = refused_ = 0;
    }
    if (app_) view_->input(true);
    rtc_ = true;
    watching_ = std::make_unique<RtcViewer>(*view_, sound_, m, m["steady"].yes() ? "steady" : m["pacing"].s(), say);
  }
  void leave() {
    if (app_) view_->input(false);
    watching_.reset(), rtc_ = false;
    {
      std::lock_guard<std::mutex> l(paceM_);
      says_ = nullptr, pace_ = {}, under_.clear();
    }
    if (tds_) tds_close(tds_); // after it no callback runs
    tds_ = nullptr, rx_ = nullptr;
    sound_.end();
    std::lock_guard<std::mutex> l(m_);
    waiting_ = false;
  }

  const bool app_; // another computer's app, not its screen: input goes with the session
  ScreenSoundIn sound_;
  std::unique_ptr<RtcViewer> watching_; // through WebRTC
  std::atomic<bool> rtc_{false};
  tds *tds_ = nullptr;
  std::atomic<tds *> rx_{nullptr};
  std::atomic<int> session_{0};
  std::atomic<bool> over_{false};
  Line line_;
  int ticks_ = 0;
  std::mutex m_;
  std::mutex paceM_;
  Pace pace_;
  tds *says_ = nullptr; // the line, while it's open
  std::deque<std::pair<uint32_t, uint64_t>> under_; // in the decoder: its stamp, and when it came
  std::atomic<uint64_t> bytes_{0}, keys_{0}; // TdStream's, as the next
  std::atomic<uint8_t> codec_{0};
  bool blank_ = false; // no picture of it yet
  bool waiting_ = false; // in a session: its pictures count
  int w_ = 0, h_ = 0, pictures_ = 0, refused_ = 0;
  std::unique_ptr<View> view_; // last: its thread uses all of the above
};

// A phone's own screen (engine/phonetake.h): its pictures as they come, for the engine.
class Taker {
public:
  ~Taker() { if (tds_) tds_close(tds_); }
  bool over() const { return over_; }
  void line(const std::string &text) {
    Json m;
    uint8_t key[32];
    if (!Json::parse(text, m)) return;
    if (m["op"].is("tell") && tds_) { // to the phone; one that's lost goes the other way too
      const std::string b = js::unbase64(m["data"].s());
      tds_message(tds_, reinterpret_cast<const uint8_t *>(b.data()), b.size());
      return;
    }
    if (!m["op"].is("take") || tds_) return;
    tds_callbacks cb{};
    cb.frame = [](void *, uint32_t, uint32_t, uint32_t, const uint8_t *d, size_t n) {
      say({{"say", "video"}, {"data", js::base64(std::string_view(reinterpret_cast<const char *>(d), n))}});
    };
    if (!keyOf(m, key) || !(tds_ = tds_open(0, key, 0, 0, 0, 0, 0, cb)) || !tds_peer(tds_, m["ip"].c(), uint16_t(m["port"].i()))) return fail("no socket");
    line_ = {};
    tds_here(tds_, here().c_str());
    say({{"say", "ready"}, {"port", int(tds_port(tds_))}});
  }
  void tick() {
    if (!tds_ || over_) return;
    if (line_.dead(tds_get_stats(tds_))) fail(line_.up ? "the other side has gone" : "the line didn’t come up");
  }

private:
  void fail(const char *why) { over_ = true, say({{"say", "failed"}, {"error", why}}); }
  tds *tds_ = nullptr;
  Line line_;
  bool over_ = false;
};

// A web device's camera: shared/web/webrecv-renderer.js with vcam-feed.js.
class Camera {
public:
  Camera() : view_(View::make(false, "")) {
    view_->pixels = [this](const Pixels &p) { picture(p); };
  }
  ~Camera() { watching_.reset(); }
  void line(const std::string &text) {
    Json m;
    if (!Json::parse(text, m)) return;
    const Json &t = m["t"];
    if (t.is("rtc.offer")) {
      watching_.reset(), view_->clear();
      session_ = m["session"];
      watching_ = std::make_unique<RtcViewer>(*view_, none_, m, "", say);
    } else if (t.is("rtc.ice")) {
      if (watching_ && m["session"].text() == session_.text()) watching_->ice(m);
    } else if (t.is("stream.stop")) watching_.reset(), view_->clear();
    else if (m["op"].is("camera")) {
      std::lock_guard<std::mutex> l(m_);
      vcam_ = m["vcam"].yes(), mirror_ = m["mirror"].yes();
      const int r = m["rotate"].i();
      rotate_ = r == 90 || r == 180 || r == 270 ? r : 0;
    }
  }

private:
  void picture(const Pixels &p) { // on the decoder's thread
    if (p.w < 2 || p.h < 2) return;
    bool vcam, mirror;
    int rotate;
    {
      std::lock_guard<std::mutex> l(m_);
      vcam = vcam_, mirror = mirror_, rotate = rotate_;
    }
    const uint64_t now = clockUs();
    if (vcam && now - frame_ >= 1000000 / 30 - 3000) {
      frame_ = now;
      if (!ring_ && !tried_) {
        const std::string name = "td-cam-" + randomHex(8);
        tried_ = true, ring_ = CamRing::open(name, true);
        if (ring_) say({{"say", "ring"}, {"name", name}});
      }
      if (ring_) {
        at_ = (at_ + 1) % CamRing::kPlaces;
        camout::frame(p, rotate, mirror, ring_->place(at_));
        say({{"say", "frame"}, {"n", at_}});
      }
    }
    if (now - preview_ >= 80000) preview_ = now, say({{"say", "preview"}, {"jpeg", js::base64(camout::preview(p, rotate, mirror))}});
  }

  std::mutex m_;
  bool vcam_ = false, mirror_ = false;
  int rotate_ = 0;
  uint64_t frame_ = 0, preview_ = 0; // the decoder's, as the next
  bool tried_ = false;
  int at_ = 0;
  std::unique_ptr<CamRing> ring_;
  Json session_;
  ScreenSoundIn none_;
  std::unique_ptr<View> view_; // its thread uses all of the above
  std::unique_ptr<RtcViewer> watching_; // last: it speaks to the view
};

} // namespace

int main(int argc, char **argv) {
  const std::string what = argc > 1 ? argv[1] : "";
  prepareProgram();
  if (what == "monitors") {
    Json all = Json::List{};
    bool first = true;
    for (const auto &m : monitors()) all.push({{"id", m.id}, {"label", m.label}, {"x", m.x}, {"y", m.y}, {"w", m.w}, {"h", m.h}, {"scale", m.scale}, {"hz", m.hz}, {"internal", m.internal}, {"primary", std::exchange(first, false)}});
    say({{"say", "monitors"}, {"monitors", all}});
  } else if (what == "share") {
    Sharer s;
    runProgram([&](const std::string &l) { s.line(l); }, [&] { s.tick(); }, [&] { return s.over(); });
  } else if (what == "view") {
    const std::string how = argc > 2 ? argv[2] : "";
    Rect4 at; // at=x,y,w,h: where it opens
    for (int k = 2; k < argc; k++) if (sscanf(argv[k], "at=%d,%d,%d,%d", &at.x, &at.y, &at.w, &at.h) != 4) continue;
    Viewer v(how == "hidden", how == "app" ? View::App : how == "menu" ? View::Menu : View::Screen, at);
    runProgram([&](const std::string &l) { v.line(l); }, [&] { v.tick(); }, [&] { return v.over(); });
#ifdef __linux__
  } else if (what == "portal") {
    return runPortal();
#endif
  } else if (what == "take") {
    Taker t;
    runProgram([&](const std::string &l) { t.line(l); }, [&] { t.tick(); }, [&] { return t.over(); });
  } else if (what == "camera") {
    Camera c;
    runProgram([&](const std::string &l) { c.line(l); }, [] {}, [] { return false; });
  } else {
    std::cerr << "tdscreen monitors | share | view | take | camera\n";
    return 2;
  }
  return 0;
}
