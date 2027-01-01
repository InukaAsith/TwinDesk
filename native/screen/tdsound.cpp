// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The program the engine starts for sound (engine/sound.cpp): what today's hidden window is for each device
// (linux/sound-renderer.js) and with the same words, one JSON object a line, each with the `id` of the device it's about.
// One program for them all: it captures once, and what it plays itself stays out of that. It ends when its stdin does.
//   told  open, close (this device's), audio.offer, audio.answer, audio.ice, audio.stop, start-send {session, label, ice}, stop-send, stop-all, volume, route
//   told  without an id: own {outs, label} (Audio › This device: what's captured on more of its speakers too, never the default one; none: off), speakers
//   told  audio.offer and start-send with `at`, the other side's address: by the sound lane (soundlane.h), where it has one too. An offer says
//         it as `lane {port, key, ms}` beside its sdp, and is answered with {lane: true}; audio.ice {lane: {port}} is where the one that plays is.
//   told  {mic: …}: Audio › Microphone (mic.h, not Windows); says the same way, {mic: {ready}} first
//   told  {call: …}: a phone's call (mic.h, not Windows); says the same way
//   says  own {error}, speakers {outs}; of a device {ready}, audio.offer, audio.answer, audio.ice, {receiving, sending, error, info: {outs, lat}}
#include "../tdrtc/peer.h"
#include "mic.h"
#include "soundlane.h"
#include "soundouts.h"
#include <iostream>
#include <mutex>
#include <openssl/rand.h>
#include <thread>

using namespace td;

namespace {

constexpr int kFrame = 10; // ms in a packet of WebRTC's; the lane's are shorter

rtc::Peer::Limits limits() { return {400000, 200000, 1000000}; }

// This computer's sound, captured once for all who send it.
class Capture {
public:
  using Got = SoundSystem::Got;
  using Failed = std::function<void(const std::string &why)>;
  Capture(Loop &loop, SoundSystem &system) : loop_(loop), system_(system) {}

  bool add(const void *who, const std::string &what, Got got, Failed failed) {
    {
      std::lock_guard<std::mutex> l(lock_);
      users_[who] = {std::move(got), std::move(failed)};
    }
    if (stream_ && !stream_->dead()) return true;
    stream_.reset();
    const int n = ++number_;
    stream_ = system_.capture(what, [this](const float *b, size_t frames) {
      std::lock_guard<std::mutex> l(lock_);
      for (const auto &x : users_) x.second.got(b, frames);
    }, [this, n](const std::string &why) {
      loop_.post([this, n, why] {
        if (n != number_) return;
        std::map<const void *, User> l;
        {
          std::lock_guard<std::mutex> l2(lock_);
          l.swap(users_);
        }
        stream_.reset();
        for (const auto &x : l) x.second.failed(why);
      });
    });
    return bool(stream_); // false: why comes
  }
  void remove(const void *who) {
    bool last;
    {
      std::lock_guard<std::mutex> l(lock_);
      last = users_.erase(who) && users_.empty();
    }
    if (last) number_++, stream_.reset();
  }

private:
  struct User {
    Got got;
    Failed failed;
  };
  Loop &loop_;
  SoundSystem &system_;
  std::mutex lock_; // of users_
  std::map<const void *, User> users_;
  int number_ = 0;
  std::unique_ptr<SoundStream> stream_; // last: its thread uses the above
};

// The sound with one device.
class Device {
public:
  Device(Loop &loop, SoundSystem &system, Capture &capture, std::string id) : loop_(loop), capture_(capture), id_(std::move(id)), outs_(system) {
    say(Json{{"ready", true}});
  }
  ~Device() { *alive_ = false, close(recv_), outs_.stop(), close(send_); }

  void speakers() { outs_.relist(), report(); } // which there are has changed
  void told(const Json &m) {
    const Json &t = m["t"];
    if (t.is("audio.offer")) offer(m);
    else if (t.is("audio.answer")) answer(m);
    else if (t.is("audio.ice")) ice(m);
    else if (t.is("audio.stop")) closeRecv();
    else if (t.is("start-send")) startSend(m), outs_.relist(), report(); // the speakers now, while only sending (#764)
    else if (t.is("stop-send")) stopSend();
    else if (t.is("stop-all")) closeRecv(), stopSend();
    else if (t.is("volume")) outs_.volume(m["volume"]);
    else if (t.is("route")) outs_.route(m);
  }

private:
  struct Side {
    std::shared_ptr<rtc::Peer> peer;
    Json session;
    bool on = false; // receiving: playing; sending: connected
    int64_t time = -1; // receiving: the last packet's, counted on past 32 bits
    int timer = 0;
    std::unique_ptr<SoundEncoder> enc; // sending
    Json asked; // sending: start-send; receiving: the offer
    std::shared_ptr<SoundLane> lane;
    std::unique_ptr<SoundEncoder> laneEnc;
    bool laneOn = false; // it's the one in use
    std::atomic<bool> laneTo{false}, rtcTo{false}; // sending: there's someone to encode it for
    int64_t since = 0;
  };
  using SidePtr = std::shared_ptr<Side>;

  void say(Json m) { // on the loop only
    m.set("id", id_);
    std::cout << m.text() << std::endl;
  }
  void report() { say(Json{{"receiving", recv_ && recv_->on}, {"sending", send_ && send_->on}, {"error", error_}, {"info", outs_.info()}}); }

  SidePtr make(const Json &m, const char *dir) {
    auto s = std::make_shared<Side>();
    s->session = m["session"], s->peer = rtc::Peer::make(loop_, limits());
    s->peer->ice = rtc::Ice::parse(m["ice"]);
    s->peer->onCandidate = [this, session = s->session, dir](const std::string &c, const std::string &mid, int index) {
      say(Json{{"t", "audio.ice"}, {"dir", dir}, {"session", session}, {"candidate", Json{{"candidate", c}, {"sdpMid", mid}, {"sdpMLineIndex", index}}}});
    };
    return s;
  }
  void close(SidePtr &s) {
    if (!s) return;
    if (s->timer) loop_.cancel(s->timer);
    if (s->enc) capture_.remove(s.get());
    s->lane.reset();
    if (s->peer) s->peer->close();
    s.reset();
  }

  // ---- the other computer → here ----

  void offer(const Json &m) {
    closeRecv();
    if (!join(m)) offered(m);
  }
  // By the lane. false: it can't be.
  bool join(const Json &m) {
    SoundLane::Key key;
    const Json &l = m["lane"];
    const int port = l["port"].i(), ms = l["ms"].i();
    if (port <= 0 || port > 65535 || ms < 2 || ms > 60 || m["at"].s().empty() || !laneKey(l["key"].s(), key)) return false;
    auto s = std::make_shared<Side>();
    s->session = m["session"], s->asked = m, s->since = soundClock();
    outs_.play(); // what comes is heard from the first packet on
    s->lane = std::make_shared<SoundLane>(key, [this](int64_t time, const uint8_t *b, size_t n) { outs_.feed(time, b, n); }, ms);
    if (!s->lane->to(m["at"].s(), uint16_t(port))) return s->lane.reset(), outs_.stop(), false;
    recv_ = s;
    say(Json{{"t", "audio.ice"}, {"dir", "m2w"}, {"session", s->session}, {"lane", Json{{"port", s->lane->port()}}}});
    look(s.get());
    return true;
  }
  // Is it there? Said once it is; else it's WebRTC after all.
  void look(Side *s) {
    s->timer = loop_.after(s->laneOn ? 500 : 50, [this, s] {
      const int64_t now = soundClock();
      if (!s->laneOn && s->lane->heard() <= kLaneGone) { // not its sound: nothing may be playing yet
        s->laneOn = s->on = true;
        say(Json{{"t", "audio.answer"}, {"dir", "m2w"}, {"session", s->session}, {"lane", true}});
        error_.clear();
        outs_.measure(s->lane->rtt()), report();
      } else if (!s->laneOn && now - s->since > kLaneWait * 1000) {
        const Json m = s->asked;
        closeRecv();
        if (m["sdp"].s().empty()) return; // it has no other way here
        return offered(m);
      } else if (s->laneOn && s->lane->heard() > kLaneGone) { // the one that sends begins anew
        if (std::exchange(s->on, false)) report();
      } else if (s->laneOn && now - s->since > 2000000) {
        s->since = now, s->lane->tell();
        const bool back = !std::exchange(s->on, true);
        if (outs_.measure(s->lane->rtt()) || back) report();
      }
      look(s);
    });
  }
  void offered(const Json &m) {
    recv_ = make(m, "m2w");
    Side *s = recv_.get();
    s->peer->add(false, false, {rtc::Codec::Opus});
    s->peer->onFrame = [this, s](int, rtc::Assembler::Frame &&f) {
      if (recv_.get() != s) return;
      s->time = s->time < 0 ? int64_t(f.time) + (int64_t(1) << 32) : s->time + int32_t(f.time - uint32_t(s->time));
      outs_.feed(s->time, reinterpret_cast<const uint8_t *>(f.data.data()), f.data.size());
    };
    s->peer->onState = [this, s](rtc::Peer::State x) {
      if (recv_.get() == s && (x == rtc::Peer::Failed || x == rtc::Peer::Closed)) s->on = false, report();
    };
    const std::string sdp = s->peer->answer(m["sdp"].s());
    if (sdp.empty()) {
      closeRecv();
      error_ = "{Name}’s sound: the offer can’t be used";
      return report();
    }
    outs_.play();
    s->on = true;
    measure(s);
    report();
    say(Json{{"t", "audio.answer"}, {"dir", "m2w"}, {"session", s->session}, {"sdp", sdp}});
  }
  void measure(Side *s) {
    s->timer = loop_.after(2000, [this, s] {
      measure(s);
      if (outs_.measure(s->peer->stats().rttMs)) report();
    });
  }
  void closeRecv() {
    close(recv_);
    outs_.stop();
    report();
  }

  // ---- here → the other computer ----

  void startSend(Json m) { // m may be send_'s own
    stopSend();
    send_ = make(m, "w2m");
    Side *s = send_.get();
    s->asked = m;
    const std::weak_ptr<Side> weak = send_;
    Json lane;
    if (SoundLane::Key key; !m["at"].s().empty() && RAND_bytes(key.data(), int(key.size())) == 1) {
      auto l = std::make_shared<SoundLane>(key);
      if (l->ok()) {
        s->laneEnc = std::make_unique<SoundEncoder>(kLaneMs, [l](int64_t, const uint8_t *b, size_t n) { l->send(b, n); });
        s->laneEnc->bitrate(l->bits());
        s->lane = l, lane = Json{{"port", l->port()}, {"key", laneHex(key)}, {"ms", kLaneMs}};
      }
    }
    s->enc = std::make_unique<SoundEncoder>(kFrame, [this, weak](int64_t time, const uint8_t *b, size_t n) {
      loop_.post([weak, time, d = rtc::Bytes(reinterpret_cast<const char *>(b), n)] {
        if (const auto s = weak.lock(); s && s->on) s->peer->send(0, d, time * 125 / 6);
      });
    });
    const bool captured = capture_.add(s, m["label"].s(), [e = s->enc.get(), l = s->laneEnc.get(), s](const float *b, size_t n) {
      if (l && s->laneTo) l->push(b, n, soundClock());
      if (s->rtcTo) e->push(b, n, soundClock());
    }, [this, s, alive = alive_](const std::string &why) {
      if (!*alive || send_.get() != s) return;
      stopSend();
      error_ = "Sending this computer’s sound: " + why;
      report();
    });
    if (!captured) return;
    s->peer->add(false, true, {rtc::Codec::Opus});
    s->peer->onState = [this, s](rtc::Peer::State x) {
      if (send_.get() == s && !s->laneOn) s->on = x == rtc::Peer::Connected, report();
    };
    Json o{{"t", "audio.offer"}, {"dir", "w2m"}, {"session", s->session}, {"sdp", s->peer->offer()}};
    if (lane) o.set("lane", lane);
    say(o);
    error_.clear();
  }
  void answer(const Json &m) {
    if (!send_ || m["session"].text() != send_->session.text()) return;
    Side *const s = send_.get();
    if (m["lane"].yes() && s->lane) { // by it alone from now on
      s->laneOn = s->on = true, s->rtcTo = false;
      s->peer->close();
      watch(s);
      return report();
    }
    s->laneTo = false, s->rtcTo = true;
    if (!send_->peer->accept(m["sdp"].s())) error_ = "Sending this computer’s sound: the answer can’t be used", report();
  }
  // The lane went quiet (the other one slept, or is on another network now): offered anew, both ways.
  void watch(Side *s) {
    s->timer = loop_.after(500, [this, s] {
      if (s->lane->heard() > kLaneGone) return startSend(s->asked);
      s->laneEnc->bitrate(s->lane->bits());
      watch(s);
    });
  }
  void stopSend() {
    close(send_);
    report();
  }

  void ice(const Json &m) {
    const SidePtr &s = m["dir"].is("m2w") ? recv_ : send_;
    if (!s || m["session"].text() != s->session.text()) return;
    if (const int port = m["lane"]["port"].i(); m.has("lane")) {
      if (s == send_ && s->lane && port > 0 && port < 65536 && s->lane->to(s->asked["at"].s(), uint16_t(port))) s->laneTo = true;
      return;
    }
    if (s->peer) s->peer->candidate(m["candidate"]["candidate"].s());
  }

  Loop &loop_;
  Capture &capture_;
  const std::string id_;
  SoundOuts outs_;
  SidePtr recv_, send_;
  std::string error_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// This computer's sound on more of its own speakers: today's shared/own-sound-renderer.js. Each has its own volume and delay.
class Own {
public:
  Own(SoundSystem &system, Capture &capture) : system_(system), capture_(capture), outs_(system) {}
  ~Own() { *alive_ = false, off(); }

  void route(const Json &m) {
    want_ = m["outs"], label_ = m["label"].s();
    if (want_.list().empty()) return off();
    look();
    if (enc_) return;
    outs_.play();
    enc_ = std::make_unique<SoundEncoder>(10, [this](int64_t time, const uint8_t *b, size_t n) { outs_.feed(time, b, n); });
    const bool captured = capture_.add(this, label_, [e = enc_.get()](const float *b, size_t n) { e->push(b, n, soundClock()); }, [this, alive = alive_](const std::string &why) {
      if (!*alive) return;
      off();
      std::cout << Json{{"t", "own"}, {"error", why}}.text() << std::endl;
    });
    (void)captured; // not: why comes
  }
  void look() { // which there are, and which is the default one, may have changed
    if (want_.kind() != Json::Array) return;
    const auto all = system_.speakers();
    Json outs = Json::List{};
    for (const Json &o : want_.list()) if (std::any_of(all.begin(), all.end(), [&](const Speaker &s) { return !s.def && !s.id.empty() && o["id"].is(s.id.c_str()); })) outs.push(o);
    outs_.route(Json{{"outs", outs}, {"sync", 0}});
    if (enc_) outs_.relist();
  }

private:
  void off() {
    capture_.remove(this);
    outs_.stop();
    enc_.reset();
  }
  SoundSystem &system_;
  Capture &capture_;
  SoundOuts outs_;
  Json want_;
  std::string label_;
  std::unique_ptr<SoundEncoder> enc_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

struct Program {
  Loop &loop;
  std::map<std::string, std::unique_ptr<Device>> devices;
  std::unique_ptr<SoundSystem> system = SoundSystem::make([this] { loop.post([this] { changed(); }); });
  Capture capture{loop, *system};
  std::unique_ptr<Own> own;
#ifndef _WIN32
  std::unique_ptr<MicPeer> mic;
  std::unique_ptr<CallVoice> call;
#endif
  bool tells = false; // the speakers were asked for
  explicit Program(Loop &l) : loop(l) {}
  ~Program() {
#ifndef _WIN32
    mic.reset(), call.reset();
#endif
    own.reset(), devices.clear();
  }

  void changed() {
    for (const auto &d : devices) d.second->speakers();
    if (own) own->look();
#ifndef _WIN32
    if (mic) mic->changed();
    if (call) call->changed();
#endif
    if (tells) speakers();
  }
  void speakers() {
    SoundOuts o(*system);
    o.relist();
    std::cout << Json{{"t", "speakers"}, {"outs", o.info()["outs"]}}.text() << std::endl;
  }

  void line(const std::string &text) {
    Json m;
    if (!Json::parse(text, m)) return;
    const std::string id = m["id"].s();
#ifndef _WIN32
    if (m.has("mic")) {
      const auto say = [](const Json &m) { std::cout << Json{{"mic", m}}.text() << std::endl; };
      if (!mic) mic = MicPeer::make(loop, *system, say), say(Json{{"ready", true}});
      return mic->told(m["mic"]);
    }
    if (m.has("call")) {
      if (!call) call = CallVoice::make(loop, *system, [](const Json &m) { std::cout << Json{{"call", m}}.text() << std::endl; });
      return call->told(m["call"]);
    }
#endif
    if (m["t"].is("speakers")) return tells = true, speakers();
    if (m["t"].is("own")) {
      if (!own) own = std::make_unique<Own>(*system, capture);
      return own->route(m);
    }
    if (m["t"].is("open") && !devices.count(id)) devices[id] = std::make_unique<Device>(loop, *system, capture, id);
    else if (m["t"].is("close")) devices.erase(id);
    else if (const auto d = devices.find(id); d != devices.end()) d->second->told(m);
  }
};

} // namespace

int main() {
  SoundSystem::known();
  Loop loop;
  auto p = std::make_unique<Program>(loop);
  std::thread in([&] {
    for (std::string l; std::getline(std::cin, l);) loop.post([&, l] { p->line(l); });
    loop.stop();
  });
  loop.run();
  in.join();
  p.reset();
  return 0;
}
