// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "rtc.h"
#include "windowcapture.h"
#include "picture.h"

namespace td {

namespace {

constexpr int kFull = 30; // ms of pictures on their way out: the next one waits, and is then the screen as it is

rtc::Peer::Limits limits(double mbps) { // as sender-renderer.js withBitrate()
  const double max = mbps * 1e6;
  // The most is for the estimate of the link, not the picture (next(), below).
  return {int(max * 0.6), int(max * 0.2), int(std::min(max * 4, 2e9))};
}
double megabits(const Json &m) { return std::clamp(m["mbps"].num(20), 1.0, 500.0); }
const char *name(rtc::Codec c) { return c == rtc::Codec::H265 ? "H265" : c == rtc::Codec::H264 ? "H264" : ""; }
const char *name(rtc::Peer::State s) {
  static const char *const names[] = {"new", "connecting", "connected", "disconnected", "failed", "closed"};
  return names[s];
}
Json candidate(const char *t, const Json &session, const std::string &c, const std::string &mid, int index) {
  return Json{{"t", t}, {"session", session}, {"candidate", Json{{"candidate", c}, {"sdpMid", mid}, {"sdpMLineIndex", index}}}};
}
double tenth(double v) { return std::round(v * 10) / 10; }

} // namespace

void RtcThread::end() {
  if (!thread_.joinable()) return;
  loop.post([this] { peer->close(), loop.stop(); });
  thread_.join();
}

// ---- the sharer ----

RtcSender::RtcSender(const Json &m, Say say, std::shared_ptr<Grab> grab)
    : say_(std::move(say)), session_(m["session"].i()), mbps_(megabits(m)), fps_(std::clamp(m["fps"].i(60), 1, 240)), width_(std::clamp(m["width"].i(), 0, 16384)),
      height_(std::clamp(m["height"].i(), 0, 16384)), window_(m["offer"]["kind"].is("window")), cut_(window_ && !grab),
      codec_(m["codec"].is("h265") && !m["kdeParent"] && Share::h265() ? "h265" : "h264"), // without an H.265 encoder here it's H.264
      rate_(int(mbps_ * 1e6 * 0.6)), w_(width_), h_(height_), line_(limits(mbps_)) {
  const Json &d = m["detailSource"], &r = m["rect"];
  sizes_ = screencodec::detailSizes(d["width"].num(), d["height"].num(), width_, height_);
  auto &p = *line_.peer;
  p.ice = rtc::Ice::parse(m["ice"]);
  p.showAtOnce = !m["steady"].yes(); // Playback › Steady: no "show it now" on the frames
  p.add(true, true, {codec_ == "h265" ? rtc::Codec::H265 : rtc::Codec::H264});
  p.onCandidate = [this](const std::string &c, const std::string &mid, int index) { say_(candidate("rtc2.ice", session_, c, mid, index)); };
  p.onState = [this](rtc::Peer::State s) {
    live_ = s == rtc::Peer::Connected;
    report(live_ ? "live" : name(s));
  };
  p.onKey = [this](int) { needKey_ = true; };
  p.onRate = [this](int bits) { rate_ = bits; };

  if (m["audioLabel"]) { // this computer's sound; without it if it can't be captured
    sound_ = std::make_unique<ScreenSoundOut>(m["audioLabel"].s(), [this](int64_t time, const uint8_t *d, size_t n) {
      line_.loop.post([this, time, b = rtc::Bytes(reinterpret_cast<const char *>(d), n)] {
        if (live_) line_.peer->send(1, b, time * 125 / 6);
      });
    });
    if (sound_->on()) p.add(false, true, {rtc::Codec::Opus});
    else sound_.reset();
  }

  ShareOptions o;
  o.display = uint32_t(strtoul(m["sourceId"].c(), nullptr, 10)); // a Mac's
  o.x = r["x"].i(), o.y = r["y"].i(), o.w = r["w"].i(), o.h = r["h"].i();
  o.width = width_, o.height = height_, o.fps = fps_, o.h265 = codec_ == "h265";
  o.capture = m["capture"].s();
  o.portal = m["portal"].s(), o.picked = m["sourceId"].s(); // Wayland's
  if (window_) { // "window:<its number>:0"; KDE's comes as it is, with no largest size
    const std::string id = m["sourceId"].s();
    o.follow = true;
    if (grab) o.grab = std::move(grab), o.width = o.height = 0;
    else {
      o.window = windowcapture::source(id);
      bool picked = false;
#ifdef __linux__
      picked = !o.portal.empty() && windowcapture::portal(id);
#endif
      if (!o.window && !picked) {
        over_ = true;
        report("failed", "Capturing: the window isn’t there");
        return;
      }
    }
  }
  share_ = Share::start(this, o);
  if (m["inset"].list().size() == 4) message(Json{{"t", "inset"}, {"inset", m["inset"]}});

  Json offer = m["offer"];
  offer.set("t", "rtc2.offer"), offer.set("session", session_), offer.set("sdp", p.offer()), offer.set("kind", sound_ && m["offer"]["kind"].is("screen") ? Json("screen+audio") : m["offer"]["kind"]);
  if (!sizes_.empty()) {
    Json all = Json::List{};
    for (const auto &s : sizes_) all.push(Json{{"width", s.width}, {"height", s.height}});
    offer.set("detail", Json{{"baseline", height_}, {"fps", fps_}, {"sizes", all}});
  }
  say_(offer); // its candidates come after it
  report("connecting");
  line_.begin();
}

RtcSender::~RtcSender() {
  sound_.reset(), share_.reset();
  line_.end();
}

void RtcSender::report(const std::string &status, const std::string &error) { say_(Json{{"session", session_}, {"status", status}, {"error", error}}); }

void RtcSender::message(const Json &m) {
  if (over_) return;
  const Json &t = m["t"];
  if (t.is("rtc2.answer")) {
    line_.loop.post([this, sdp = m["sdp"].s()] {
      if (given_) return;
      given_ = true;
      if (!line_.peer->accept(sdp)) report("failed", "{Name}’s answer: it can’t be used"), over_ = true;
    });
  } else if (t.is("rtc2.ice")) {
    line_.loop.post([this, c = m["candidate"]["candidate"].s()] { line_.peer->candidate(c); });
  } else if (t.is("inset")) {
    const auto side = [&](size_t k) { return std::clamp(m["inset"].at(k).i(), 0, 16384); };
    if (cut_) share_->inset(side(0), side(1), side(2), side(3));
  } else if (t.is("rtc.detail") && m["height"].kind() == Json::Number) {
    const double h = m["height"].num();
    if (h == 0) return w_ = width_, h_ = height_, share_->size(w_, h_);
    for (const auto &s : sizes_) if (s.height == h) return w_ = s.width, h_ = s.height, share_->size(w_, h_);
  }
}

void RtcSender::tick() {
  if (over_) return;
  if (live_) wasLive_ = true;
  const std::string err = share_->error();
  if (!err.empty()) {
    over_ = true;
    return wasLive_ ? report("ended", window_ ? "The captured window went away" : "The captured monitor went away") : report("failed", "Capturing: " + err);
  }
  if (++ticks_ % 10 == 0) stats();
}

// Once a second, as on the Mac: picture, fps, bitrate (and what the network allows), encoder.
void RtcSender::stats() {
  const auto s = share_->stats();
  line_.loop.post([this, s, w = s.width ? s.width : w_, h = s.height ? s.height : h_] {
    const auto l = line_.peer->stats();
    const uint64_t now = clockUs();
    const double secs = last_.at ? double(now - last_.at) / 1e6 : 0;
    const bool sent = l.sentPackets > 0 && s.encoded > 0;
    say_(Json{{"session", session_}, {"videoSent", sent}, {"fps", secs > 0 ? int(std::round(double(s.encoded - last_.encoded) / secs)) : 0}, {"width", sent ? w : 0}, {"height", sent ? h : 0},
      {"mbps", secs > 0 ? tenth(double(l.sentBytes - last_.bytes) * 8 / secs / 1e6) : 0.0}, {"targetMbps", std::min(mbps_, tenth(l.target / 1e6))}, {"encoder", ""}, {"codec", name(line_.peer->codec(0))},
      {"encodeMs", tenth(s.encodeMs)}, {"hw", s.hardware}, {"how", s.how}, {"dropped", s.left}, {"rttMs", live_ ? Json(l.rttMs) : Json()}, {"captured", s.captured}, {"encoded", s.encoded}});
    last_ = {l.sentBytes, s.encoded, now};
  });
}

// Every frame matters more than the last bit of sharpness: under pressure the encoder lowers quality, and what can't
// leave yet isn't encoded.
bool RtcSender::next(size_t &bytes, uint32_t &refs) {
  if (!live_ || coming_ || given_ms_ - (int64_t(clockUs()) - givenAt_) / 1000 > kFull) return false;
  bytes = size_t(std::max(1.0, std::min(mbps_ * 1e6, double(rate_.load())) / 8 / fps_));
  refs = needKey_ ? 0 : id_;
  return true;
}

uint32_t RtcSender::push(uint64_t at, bool key, const uint8_t *data, size_t len) {
  if (len <= kHead) return 0;
  if (key) needKey_ = false;
  coming_++;
  auto b = std::make_shared<rtc::Bytes>(reinterpret_cast<const char *>(data + kHead), len - kHead);
  line_.loop.post([this, b, at] {
    if (!line_.peer->send(0, *b, int64_t(at))) needKey_ = true;
    given_ms_ = line_.peer->waiting(), givenAt_ = int64_t(clockUs());
    coming_--;
  });
  return ++id_;
}

// ---- the viewer ----

RtcViewer::RtcViewer(View &view, ScreenSoundIn &sound, const Json &m, const std::string &pacing, Say say) : say_(std::move(say)), session_(m["session"]), pacing_(pacing), line_(rtc::Peer::Limits{}) {
  auto &p = *line_.peer;
  p.ice = rtc::Ice::parse(m["ice"]);
  p.showAtOnce = pacing_ != "steady";
  show_ = [this, &view](Held &h) {
    if (!view.frame(h.data.data(), h.data.size(), h.at)) refused_++, line_.peer->needKey(0);
  };
  if (m["codecs"].is("h264")) p.add(true, false, {rtc::Codec::H264}); // a browser offers whatever it can, and H.265 isn't decoded everywhere
  else p.add(true, false, {rtc::Codec::H265, rtc::Codec::H264}); // the sender decides
  p.add(false, false, {rtc::Codec::Opus}); // where the sharer has sound with it
  p.onCandidate = [this](const std::string &c, const std::string &mid, int index) { say_(candidate("rtc.ice", session_, c, mid, index)); };
  p.onState = [this](rtc::Peer::State s) { say_(Json{{"say", "line"}, {"session", session_}, {"state", name(s)}}); };
  p.onFrame = [this, &sound](int track, rtc::Assembler::Frame &&f) {
    if (track == 1) {
      soundTime_ = soundTime_ < 0 ? int64_t(f.time) + (int64_t(1) << 32) : soundTime_ + int32_t(f.time - uint32_t(soundTime_));
      return sound.push(soundTime_, reinterpret_cast<const uint8_t *>(f.data.data()), f.data.size());
    }
    std::vector<uint8_t> b;
    b.reserve(kHead + f.data.size());
    putHead(b, line_.peer->codec(0) == rtc::Codec::H265 ? H265 : H264, f.key, 1, 1); // its size is in the picture itself
    b.insert(b.end(), f.data.begin(), f.data.end());
    keys_ += f.key;
    Held h{0, std::move(b), uint32_t(uint64_t(f.time) * 100 / 9)};
    if (pacing_ != "smooth" && pacing_ != "steady") return show_(h);
    const int64_t now = int64_t(clockUs());
    const bool first = pictureTime_ < 0;
    pictureTime_ = first ? int64_t(f.time) : pictureTime_ + int32_t(f.time - uint32_t(pictureTime_));
    const int64_t past = now - pictureTime_ * 100 / 9;
    early_ = first || past - early_ > 2000000 ? past : std::min(past, early_ + 50); // the two clocks may drift apart
    if (!first) uneven_ += (double(std::abs(past - pastWas_)) - uneven_) / 16;
    pastWas_ = past;
    const int64_t room = pacing_ == "smooth" ? 16000 : std::min<int64_t>(200000, 10000 + int64_t(uneven_ * 4));
    h.due = std::max(held_.empty() ? 0 : held_.back().due, early_ + pictureTime_ * 100 / 9 + room);
    held_.push_back(std::move(h));
    paced();
  };
  const std::string sdp = p.answer(m["sdp"].s());
  if (!sdp.empty()) say_(Json{{"t", "rtc.answer"}, {"session", session_}, {"sdp", sdp}});
  else say_(Json{{"say", "line"}, {"session", session_}, {"state", "failed"}, {"error", "Could not start the video"}});
  line_.begin();
}

void RtcViewer::paced() { // what's due is shown, in order
  while (!held_.empty() && held_.front().due <= int64_t(clockUs()) + 500) {
    Held h = std::move(held_.front());
    held_.pop_front(), show_(h);
  }
  if (held_.empty() || std::exchange(waits_, true)) return;
  line_.loop.after(int(std::max<int64_t>(1, (held_.front().due - int64_t(clockUs())) / 1000)), [this, alive = alive_] { if (*alive) waits_ = false, paced(); });
}

void RtcViewer::ice(const Json &m) {
  line_.loop.post([this, c = m["candidate"]["candidate"].s()] { line_.peer->candidate(c); });
}

void RtcViewer::stats(int width, int height, int shown, const View::How &how) {
  line_.loop.post([this, width, height, shown, how] {
    const auto l = line_.peer->stats();
    const uint64_t now = clockUs();
    const double secs = last_.at ? double(now - last_.at) / 1e6 : 0;
    if (line_.peer->codec(0) != rtc::Codec::None)
      say_(Json{{"say", "stats"}, {"session", session_}, {"width", width}, {"height", height}, {"fps", shown}, {"mbps", secs > 0 ? tenth(double(l.gotBytes - last_.bytes) * 8 / secs / 1e6) : 0.0},
        {"codec", name(line_.peer->codec(0))}, {"rttMs", l.rttMs}, {"refused", refused_},
        {"decoder", how.decoder}, {"hw", how.hardware}, {"decodeMs", how.ms}, {"lost", l.lost}, {"nack", l.nacks}, {"pli", l.plis}, {"dropped", refused_}, {"keyframes", keys_}});
    last_ = {l.gotBytes, now};
  });
}

} // namespace td
