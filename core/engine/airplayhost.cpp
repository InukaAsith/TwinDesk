// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "airplayhost.h"
#include "js.h"
#include <cmath>

namespace td {
using namespace airplay;

namespace {
Json bytes(std::string_view b) { return Json{{"$b", js::base64(b)}}; }
struct RealRx final : AirPlayHost::Rx {
  RealRx(Loop &loop, Receiver::Options o, Receiver::Hooks h) : net(loop), dacp(loop, net, h.log), rx(loop, std::move(o), std::move(h)) {}
  void start() override { rx.start(); }
  void stop() override { rx.stop(); }
  void end() override { rx.end(); }
  void allowMusic(bool on) override { rx.allowMusic = on; }
  Json view() const override { return rx.view(); }
  void remote(const Remote &to, const std::string &cmd, std::function<void(bool)> done) override { dacp.send(to, cmd, std::move(done)); }
  LoopSockets net;
  Dacp dacp;
  Receiver rx;
};
double round(double d) { return std::floor(d + 0.5); } // Math.round
} // namespace

class AirPlayHost::Thread {
public:
  Thread() {
    std::mutex m;
    std::condition_variable up;
    thread_ = std::thread([&] {
      Loop l;
      { const std::lock_guard<std::mutex> g(m); loop_ = &l; up.notify_one(); }
      l.run();
    });
    std::unique_lock<std::mutex> g(m);
    up.wait(g, [&] { return loop_ != nullptr; });
  }
  ~Thread() { // what was closed there says so to the other side first
    loop_->post([l = loop_] { l->after(50, [l] { l->stop(); }); });
    thread_.join();
  }
  Loop &loop() { return *loop_; }

private:
  Loop *loop_ = nullptr;
  std::thread thread_;
};

struct AirPlayHost::Feed {
  std::unique_ptr<Rx> rx;
  std::function<void(const Json &)> tell; // none: the page isn't ready
  Json mode, config; // config: the last codec record: a window that opens late starts with it
  bool music = false;
  std::atomic<bool> sound{true};
  std::atomic<int64_t> last{0}; // when the last packet of music came
  void send(const Json &m) const { if (tell) tell(m); }
};

AirPlayHost::AirPlayHost(Loop &loop, std::filesystem::path dir, Hooks h)
    : thread_(std::make_unique<Thread>()), clock_(loop), dir_(std::move(dir)), h_(std::move(h)),
      l_{[l = &thread_->loop()](std::function<void()> fn) { l->post(std::move(fn)); }, [&loop](std::function<void()> fn) { loop.post(std::move(fn)); },
        [l = &thread_->loop()](Receiver::Options o, Receiver::Hooks h) -> std::unique_ptr<Rx> { return std::make_unique<RealRx>(*l, std::move(o), std::move(h)); }} {}
AirPlayHost::AirPlayHost(Clock &clock, std::filesystem::path dir, Hooks h, Lanes l) : clock_(clock), dir_(std::move(dir)), h_(std::move(h)), l_(std::move(l)) {}
AirPlayHost::~AirPlayHost() {
  *here_ = false, turn_++;
  untick();
  win_.reset();
  if (feed_) l_.there([f = feed_] { f->tell = nullptr, f->rx->stop(), f->rx.reset(); });
  thread_.reset(); // while what it may still call is here
}

template <class F> auto AirPlayHost::mine(F fn) {
  return [this, fn = std::move(fn), here = here_, turn = turn_](auto... a) {
    l_.here([this, fn, here, turn, a...] { if (*here && turn == turn_) fn(a...); });
  };
}

Receiver::Hooks AirPlayHost::heard(const std::shared_ptr<Feed> &feed) {
  Feed *const f = feed.get(); // it has the receiver, which says these
  Receiver::Hooks h;
  h.session = [f, on = mine([this](const Info &i) { session(i); })](const Info &i) { f->config = Json(), f->mode = Json(), f->music = !i.mirroring, on(i); };
  h.config = [f, on = mine([this](int w, int t) { if (w && t) fit(w, t); })](const std::string &avcC, const std::string &codec, int w, int t) {
    f->config = Json{{"t", "config"}, {"codec", codec}, {"avcC", bytes(avcC)}};
    f->send(f->config), on(w, t);
  };
  h.frame = [f](const std::string &d, bool key) { if (f->tell) f->send(Json{{"t", "frame"}, {"data", bytes(d)}, {"key", key}}); };
  // ALAC (music), AAC-LC and AAC-ELD (mirroring): decoded in the window. Mirroring sound off: none.
  h.audio = [this, f](int ct, int spf, const std::string &d, int seq) {
    if (ct != 2 && ct != 4 && ct != 8) return;
    if (f->music) f->last = clock_.now();
    if (f->tell && (f->music || f->sound)) f->send(Json{{"t", "audio"}, {"ct", ct}, {"data", bytes(d)}, {"seq", seq}, {"spf", spf}});
  };
  h.volume = [f](double db) { f->send(Json{{"t", "volume"}, {"db", std::isnan(db) ? -144 : db}}); };
  h.meta = mine([this](const Meta &m) { if (now_) now_->title = m.title, now_->artist = m.artist, now_->album = m.album, h_.pushState(); });
  h.art = mine([this](const std::string &d, const std::string &) {
    if (!now_) return;
    // Small, for the pages' 56-px tile (the sender's is often 600 px and 150 KB).
    const auto put = [this, n = ++art_, here = here_](const std::string &url) { if (*here && now_ && n == art_) now_->art = url, h_.pushState(); };
    d.empty() ? put("") : h_.thumb(d, put);
  });
  h.progress = mine([this](double p, double d) { if (now_) now_->position = p, now_->duration = d, now_->at = clock_.now(), h_.pushState(); });
  h.remote = mine([this](const Remote &r) { remote_ = r; });
  h.flush = [f, on = mine([this] { if (now_) setPlaying(false); })] { if (f->music) f->last = 0, on(); };
  h.end = [f, on = mine([this] { session_.reset(), remote_.reset(), now_.reset(), untick(), close(), h_.pushState(); })] { f->config = Json(), f->mode = Json(), f->music = false, on(); };
  h.change = [f, on = mine([this](const Json &v) { view_ = v, h_.pushState(); })] { if (f->rx) on(f->rx->view()); };
  h.log = [this, here = here_](const std::string &s) { l_.here([this, here, s] { if (*here) h_.log(s); }); };
  return h;
}

void AirPlayHost::set(bool on) { on ? start() : stop(); }
void AirPlayHost::start() {
  if (feed_) return;
  auto [w, t] = h_.display();
  // Landscape, at most 1920 × 1080: what the sender scales its picture for.
  const double most = std::max({w, t, 1}), least = std::max(std::min(w, t), 1), k = std::min(1.0, 1920 / most);
  Receiver::Options o;
  o.name = h_.name(), o.dir = dir_, o.advertise = h_.advertise, o.width = int(round(most * k)), o.height = int(round(least * k));
  const Opts opts = h_.opts();
  turn_++, view_ = Json();
  feed_ = std::make_shared<Feed>();
  feed_->sound = opts.sound, feed_->last = music_;
  l_.there([f = feed_, o, music = opts.music, make = l_.make, h = heard(feed_)] { f->rx = make(o, h), f->rx->allowMusic(music), f->rx->start(); });
}
void AirPlayHost::stop() {
  close();
  now_.reset(), session_.reset(), remote_.reset(), untick();
  turn_++, view_ = Json();
  if (feed_) music_ = feed_->last;
  if (const auto f = std::exchange(feed_, nullptr)) l_.there([f] { f->tell = nullptr, f->rx->stop(), f->rx.reset(); });
  h_.pushState();
}

void AirPlayHost::tell(Json m) {
  if (feed_) l_.there([f = feed_, m = std::move(m)] { f->send(m); });
}
void AirPlayHost::session(const Info &i) {
  session_ = i, now_.reset(), art_++;
  if (!i.mirroring) now_ = Now(), now_->at = clock_.now();
  open(i);
  untick();
  if (now_) tick();
  if (h_.say) h_.say(h_.t("AirPlay", Json()), h_.t(i.mirroring ? "{name} is mirroring to this computer" : "{name} is playing on this computer", Json{{"name", i.name}}));
}
void AirPlayHost::open(const Info &i) {
  const Json mode{{"t", "mode"}, {"mirroring", i.mirroring}, {"name", i.name}, {"text", i.mirroring ? h_.t("Waiting for the picture…", Json()) : ""}};
  const std::string title = h_.t("AirPlay · {name}", Json{{"name", i.name}});
  if (win_ && mirroring_ == i.mirroring) { // as it is; a mirror window and music's hidden one are two kinds
    l_.there([f = feed_, mode] { f->mode = mode, f->send(mode); });
    win_->title(title);
    if (i.mirroring) win_->show();
    return;
  }
  l_.there([f = feed_, mode] { f->tell = nullptr, f->mode = mode; });
  win_.reset(), shape_.reset();
  mirroring_ = i.mirroring, whose_ = i.id;
  Look k;
  k.title = title, k.show = k.taskbar = i.mirroring, k.full = i.mirroring && h_.opts().full;
  win_ = h_.open(k);
}
void AirPlayHost::close() {
  if (feed_) l_.there([f = feed_] { f->tell = nullptr; });
  win_.reset();
}

void AirPlayHost::ready() {
  if (!win_ || !feed_) return;
  l_.there([f = feed_, tell = win_->teller(), full = win_->isFull()] {
    f->tell = tell;
    if (f->mode) f->send(f->mode);
    f->send(Json{{"t", "full"}, {"on", full}});
    if (f->config.kind() == Json::Object) f->send(f->config);
  });
}
// The window's buttons: full screen, and stop (the sender stops too).
void AirPlayHost::control(const std::string &cmd) {
  if (!win_) return;
  if (cmd == "full" && mirroring_) win_->full(!win_->isFull());
  if (cmd == "stop") session_ ? end() : close();
}
void AirPlayHost::size(double w, double h) { fit(w, h); }
void AirPlayHost::wentFull(bool on) { tell(Json{{"t", "full"}, {"on", on}}); }
bool AirPlayHost::key(const std::string &k) { // Esc leaves full screen, F11 goes back
  if (win_ && k == "Escape" && win_->isFull()) return win_->full(false), true;
  if (win_ && k == "F11" && mirroring_) return win_->full(!win_->isFull()), true;
  return false;
}
void AirPlayHost::closed() {
  if (!win_) return;
  close();
  if (session_ && session_->id == whose_) end(); // closed by hand while the device still mirrors: stop it there too
}
void AirPlayHost::fit(double w, double h) {
  if (!win_ || !mirroring_ || win_->isFull() || !(w > 0 && h > 0)) return;
  if (shape_ && shape_->w == w && shape_->h == h) return;
  shape_ = Box{0, 0, w, h};
  const Box area = win_->area(), b = win_->bounds();
  const double k = std::min({area.w * 0.85 / w, area.h * 0.85 / h, 1.0});
  win_->ratio(w / h);
  const double cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  win_->contentSize(int(round(w * k)), int(round(h * k)));
  const Box n = win_->bounds();
  win_->position(int(round(std::min(std::max(cx - n.w / 2, area.x), area.x + area.w - n.w))), int(round(std::min(std::max(cy - n.h / 2, area.y), area.y + area.h - n.h))));
}

// Music: playing while packets come (a pause is a FLUSH, then none); the pages hear of a change.
void AirPlayHost::setPlaying(bool on) {
  if (!now_ || now_->playing == on) return;
  const int64_t t = clock_.now();
  if (now_->playing) now_->position += double(t - now_->at) / 1000;
  now_->at = t, now_->playing = on;
  h_.pushState();
}
void AirPlayHost::tick() {
  tick_ = clock_.after(500, [this] { tick(), feed_ ? setPlaying(clock_.now() - feed_->last < 1200) : void(); });
}
void AirPlayHost::untick() { if (tick_) clock_.cancel(std::exchange(tick_, 0)); }

Json AirPlayHost::view() const {
  if (!feed_) return Json{{"on", false}, {"error", ""}, {"port", 0}, {"session", Json()}};
  if (!view_) return Json{{"on", true}, {"error", ""}, {"port", 0}, {"name", h_.name()}, {"session", Json()}}; // starting
  Json v = view_;
  if (session_) {
    Json s = session_->json();
    s.set("via", h_.via(session_->ip));
    if (now_) s.set("now", Json{{"title", now_->title}, {"artist", now_->artist}, {"album", now_->album}, {"art", now_->art}, {"playing", now_->playing}, {"position", now_->position}, {"duration", now_->duration}, {"at", now_->at}, {"control", remote_.has_value()}});
    v.set("session", s);
  } else v.set("session", Json());
  return v;
}
void AirPlayHost::end() { if (feed_) l_.there([f = feed_] { if (f->rx) f->rx->end(); }); }

// The pages' buttons for music: Previous, Play/Pause, Next back to the sender; Stop here.
void AirPlayHost::ctl(const std::string &a, std::function<void(bool)> done) {
  if (!feed_ || !session_) return done(false);
  if (a == "stop") return end(), done(true);
  const char *const cmd = a == "toggle" ? "playpause" : a == "next" ? "nextitem" : a == "prev" ? "previtem" : nullptr;
  if (!cmd || !remote_) return done(false);
  const auto back = [here = here_, lane = l_.here, done = std::move(done)](bool ok) { lane([here, done, ok] { if (*here) done(ok); }); };
  l_.there([f = feed_, to = *remote_, cmd, back] { f->rx ? f->rx->remote(to, cmd, back) : back(false); });
}
void AirPlayHost::options() {
  const Opts v = h_.opts();
  if (feed_) {
    feed_->sound = v.sound;
    l_.there([f = feed_, on = v.music] { if (f->rx) f->rx->allowMusic(on); });
    if (!v.music && musicOn()) end();
  }
  if (win_ && mirroring_) win_->full(v.full), tell(Json{{"t", "mute"}, {"on", !v.sound}});
}

} // namespace td
