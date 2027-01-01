// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The program the engine starts for sound (engine/sound.cpp): what today's hidden window is for each device
// (linux/sound-renderer.js) and with the same words, one JSON object a line, each with the `id` of the device it's about.
// One program for them all: it captures once, and what it plays itself stays out of that. It ends when its stdin does.
//   told  open, close (this device's), audio.offer, audio.answer, audio.ice, audio.stop, start-send {session, label, ice}, stop-send, stop-all, volume, route
//   told  without an id: own {outs, label} (Audio › This device: what's captured on more of its speakers too, never the default one; none: off), speakers
//   told  {mic: …}: Audio › Microphone (mic.h, not Windows); says the same way, {mic: {ready}} first
//   told  {call: …}: a phone's call (mic.h, not Windows); says the same way
//   says  own {error}, speakers {outs}; of a device {ready}, audio.offer, audio.answer, audio.ice, {receiving, sending, error, info: {outs, lat}}
#include "../tdrtc/peer.h"
#include "mic.h"
#include "soundouts.h"
#include <iostream>
#include <mutex>
#include <thread>

using namespace td;

namespace {

constexpr int kFrame = 20; // ms in a packet, as Chromium's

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
    s->peer->close();
    s.reset();
  }

  // ---- the other computer → here ----

  void offer(const Json &m) {
    closeRecv();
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

  void startSend(const Json &m) {
    stopSend();
    send_ = make(m, "w2m");
    Side *s = send_.get();
    const std::weak_ptr<Side> weak = send_;
    s->enc = std::make_unique<SoundEncoder>(kFrame, [this, weak](int64_t time, const uint8_t *b, size_t n) {
      loop_.post([weak, time, d = rtc::Bytes(reinterpret_cast<const char *>(b), n)] {
        if (const auto s = weak.lock(); s && s->on) s->peer->send(0, d, time * 125 / 6);
      });
    });
    const bool captured = capture_.add(s, m["label"].s(), [e = s->enc.get()](const float *b, size_t n) { e->push(b, n, soundClock()); }, [this, s, alive = alive_](const std::string &why) {
      if (!*alive || send_.get() != s) return;
      stopSend();
      error_ = "Sending this computer’s sound: " + why;
      report();
    });
    if (!captured) return;
    s->peer->add(false, true, {rtc::Codec::Opus});
    s->peer->onState = [this, s](rtc::Peer::State x) {
      if (send_.get() == s) s->on = x == rtc::Peer::Connected, report();
    };
    say(Json{{"t", "audio.offer"}, {"dir", "w2m"}, {"session", s->session}, {"sdp", s->peer->offer()}});
    error_.clear();
  }
  void answer(const Json &m) {
    if (!send_ || m["session"].text() != send_->session.text()) return;
    if (!send_->peer->accept(m["sdp"].s())) error_ = "Sending this computer’s sound: the answer can’t be used", report();
  }
  void stopSend() {
    close(send_);
    report();
  }

  void ice(const Json &m) {
    const SidePtr &s = m["dir"].is("m2w") ? recv_ : send_;
    if (s && m["session"].text() == s->session.text()) s->peer->candidate(m["candidate"]["candidate"].s());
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
