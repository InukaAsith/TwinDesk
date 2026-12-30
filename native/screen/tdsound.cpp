// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The program the engine starts for sound with one device (engine/sound.cpp), as today's hidden window is
// (linux/sound-renderer.js) and with the same words, one JSON object a line. It ends when its stdin does.
//   told  audio.offer, audio.answer, audio.ice, audio.stop, start-send {session, label, ice}, stop-send, stop-all, volume, route
//   says  {ready}, audio.offer, audio.answer, audio.ice, {receiving, sending, error, info: {outs, lat}}
#include "../tdrtc/peer.h"
#include "soundouts.h"
#include <iostream>
#include <thread>

using namespace td;

namespace {

constexpr int kFrame = 20; // ms in a packet, as Chromium's

void say(const Json &m) { std::cout << m.text() << std::endl; } // on the loop only
rtc::Peer::Limits limits() { return {400000, 200000, 1000000}; }

class Program {
public:
  explicit Program(Loop &loop) : loop_(loop), system_(SoundSystem::make([this] { loop_.post([this] { outs_.relist(), report(); }); })), outs_(*system_) {}

  void line(const std::string &text) {
    Json m;
    if (!Json::parse(text, m)) return;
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
  void end() { closeRecv(), stopSend(); }

private:
  struct Side {
    std::shared_ptr<rtc::Peer> peer;
    Json session;
    bool on = false; // receiving: playing; sending: connected
    int64_t time = -1; // receiving: the last packet's, counted on past 32 bits
    int timer = 0;
    std::unique_ptr<SoundEncoder> enc; // sending
    std::unique_ptr<SoundStream> capture; // last: its thread uses the above
  };
  using SidePtr = std::shared_ptr<Side>;

  void report() { say(Json{{"receiving", recv_ && recv_->on}, {"sending", send_ && send_->on}, {"error", error_}, {"info", outs_.info()}}); }

  SidePtr make(const Json &m, const char *dir) {
    auto s = std::make_shared<Side>();
    s->session = m["session"], s->peer = rtc::Peer::make(loop_, limits());
    s->peer->onCandidate = [session = s->session, dir](const std::string &c, const std::string &mid, int index) {
      say(Json{{"t", "audio.ice"}, {"dir", dir}, {"session", session}, {"candidate", Json{{"candidate", c}, {"sdpMid", mid}, {"sdpMLineIndex", index}}}});
    };
    return s;
  }
  void close(SidePtr &s) {
    if (!s) return;
    if (s->timer) loop_.cancel(s->timer);
    s->capture.reset();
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
    s->capture = system_->capture(m["label"].s(), [e = s->enc.get()](const float *b, size_t n) { e->push(b, n, soundClock()); }, [this, weak](const std::string &why) {
      loop_.post([this, weak, why] {
        if (const auto s = weak.lock(); !s || s != send_) return;
        stopSend();
        error_ = "Sending this computer’s sound: " + why;
        report();
      });
    });
    if (!s->capture) return; // why comes
    s->peer->add(false, true, {rtc::Codec::Opus});
    s->peer->onState = [this, s](rtc::Peer::State x) {
      if (send_.get() == s) s->on = x == rtc::Peer::Connected, report();
    };
    say(Json{{"t", "audio.offer"}, {"dir", "w2m"}, {"session", s->session}, {"sdp", s->peer->offer()}});
    error_.clear();
  }
  void answer(const Json &m) {
    if (!send_ || !send_->capture || m["session"].text() != send_->session.text()) return;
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
  std::unique_ptr<SoundSystem> system_;
  SoundOuts outs_;
  SidePtr recv_, send_;
  std::string error_;
};

} // namespace

int main() {
  Loop loop;
  auto p = std::make_unique<Program>(loop);
  std::thread in([&] {
    for (std::string l; std::getline(std::cin, l);) loop.post([&, l] { p->line(l); });
    loop.stop();
  });
  loop.post([] { say(Json{{"ready", true}}); });
  loop.run();
  in.join();
  p->end();
  p.reset();
  return 0;
}
