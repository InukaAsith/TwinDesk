// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../mic.h"
#include "../../tdrtc/peer.h"
#include <algorithm>

namespace td {

namespace {

// A device id of the app before this one is Chromium's own: 64 digits that say nothing here. The default one then.
std::string known(const std::string &id) { return id == "default" || (id.size() == 64 && id.find_first_not_of("0123456789abcdef") == std::string::npos) ? "" : id; }

class Peers final : public MicPeer {
public:
  Peers(Loop &loop, SoundSystem &system, std::function<void(const Json &)> say) : loop_(loop), system_(system), say_(std::move(say)) { list(); }
  ~Peers() override { *alive_ = false, closeRecv(), stopSend(); }

  void told(const Json &m) override {
    const Json &t = m["t"];
    if (t.is("mic.offer")) offer(m);
    else if (t.is("mic.answer")) {
      if (send_ && m["session"].text() == send_->session.text() && !send_->peer->accept(m["sdp"].s())) error_ = "This microphone: the answer can’t be used", report();
    } else if (t.is("mic.ice")) {
      const auto &s = m["to"].is("recv") ? recv_ : send_;
      if (s && m["session"].text() == s->session.text()) s->peer->candidate(m["candidate"]["candidate"].s());
    } else if (t.is("stop-recv")) closeRecv(), report();
    else if (t.is("start-send")) startSend(m);
    else if (t.is("stop-send")) stopSend(), report();
    else if (t.is("devices")) {
      input_ = known(m["input"].s()), output_ = known(m["output"].s()), virtual_ = !m["virtual"].s().empty();
      changed();
    }
  }
  void changed() override {
    if (send_ && send_->source && send_->source->dead()) { // it's gone; the default one goes on with the next
      stopSend(), error_ = "This microphone: it went";
    }
    list();
    if (recv_) route();
    report();
  }

private:
  struct Side {
    std::shared_ptr<rtc::Peer> peer;
    Json session;
    bool on = false;
    int64_t time = -1;
    std::shared_ptr<SoundPlayout> playout; // receiving
    std::shared_ptr<SoundEncoder> enc; // sending, and what fills it
    std::shared_ptr<Voice> voice;
    std::unique_ptr<SoundStream> speakers, source; // the threads that use the above
  };
  using SidePtr = std::shared_ptr<Side>;

  void list() { outputs_ = system_.outputs(), inputs_ = system_.microphones(); }
  void report() {
    const auto all = [](const std::vector<Speaker> &l) {
      Json o = Json::List{};
      for (const Speaker &s : l) o.push(Json{{"id", s.id}, {"label", s.name}});
      return o;
    };
    say_(Json{{"state", Json{{"sending", send_ && send_->on}, {"receiving", recv_ && recv_->on}, {"error", error_.empty() ? outError_ : error_}, {"outError", outError_}, {"into", into_}, {"inputs", all(inputs_)}, {"outputs", all(outputs_)}}}});
  }
  SidePtr make(const Json &m, const char *to) {
    auto s = std::make_shared<Side>();
    s->session = m["session"], s->peer = rtc::Peer::make(loop_, {400000, 200000, 1000000});
    s->peer->ice = rtc::Ice::parse(m["ice"]);
    s->peer->onCandidate = [this, session = s->session, to](const std::string &c, const std::string &mid, int index) {
      say_(Json{{"t", "mic.ice"}, {"session", session}, {"to", to}, {"candidate", Json{{"candidate", c}, {"sdpMid", mid}, {"sdpMLineIndex", index}}}});
    };
    return s;
  }

  // ---- the other computer's microphone, here ----

  void offer(const Json &m) {
    closeRecv();
    recv_ = make(m, "send");
    Side *const s = recv_.get();
    s->playout = std::make_shared<SoundPlayout>();
    s->peer->add(false, false, {rtc::Codec::Opus});
    s->peer->onFrame = [this, s](int, rtc::Assembler::Frame &&f) {
      if (recv_.get() != s) return;
      s->time = s->time < 0 ? int64_t(f.time) + (int64_t(1) << 32) : s->time + int32_t(f.time - uint32_t(s->time));
      s->playout->push(s->time, reinterpret_cast<const uint8_t *>(f.data.data()), f.data.size(), soundClock());
    };
    s->peer->onState = [this, s](rtc::Peer::State x) {
      if (recv_.get() == s && (x == rtc::Peer::Failed || x == rtc::Peer::Closed)) s->on = false, report();
    };
    const std::string sdp = s->peer->answer(m["sdp"].s());
    if (sdp.empty()) {
      closeRecv();
      error_ = "The other microphone: the offer can’t be used";
      return report();
    }
    error_.clear(), at_.clear();
    s->on = true;
    route();
    say_(Json{{"t", "mic.answer"}, {"session", s->session}, {"sdp", sdp}});
    report();
  }
  void closeRecv() {
    loop_.cancel(again_), again_ = 0;
    out_.reset(), at_.clear();
    if (recv_) recv_->peer->close();
    recv_.reset();
  }
  // Where it plays: the output picked, else the TwinDesk microphone's, else a virtual cable, else the default one.
  void route(int go = 0) {
    loop_.cancel(again_), again_ = 0;
    const Speaker *d = nullptr;
    const auto find = [&](auto is) { for (const Speaker &s : outputs_) if (!d && is(s)) d = &s; };
    if (!output_.empty()) find([&](const Speaker &s) { return s.id == output_; });
    if (virtual_) find([](const Speaker &s) { return s.id == "twindesk_mic"; });
    find([](const Speaker &s) {
      for (const char *k : {"CABLE Input", "VB-Audio", "BlackHole", "Loopback Audio", "Soundflower", "Virtual Cable"}) if (s.name.find(k) != std::string::npos) return true;
      return false;
    });
    const std::string id = d ? d->id : "";
    if (out_ && !out_->dead() && at_ == "=" + id) return;
    out_.reset();
    const auto pull = [p = recv_->playout](float *b, size_t n, int64_t after) { p->pull(b, n, soundClock(), after); };
    out_ = system_.play(id, pull);
    at_ = "=" + id, into_ = d && out_ ? d->name : "", outError_ = d && !out_ ? "Output " + d->name + ": it can’t be opened" : "";
    if (out_) return;
    if (go < 2) again_ = loop_.after(300, [this, go] { again_ = 0, route(go + 1), report(); }); // a device just back, or busy
    else if (d) out_ = system_.play("", pull);
  }

  // ---- this computer's microphone, there ----

  void startSend(const Json &m) {
    stopSend();
    send_ = make(m, "recv");
    Side *const s = send_.get();
    const std::string id = known(m["device"].s());
    const auto fail = [this](const std::string &why) { stopSend(), error_ = "This microphone: " + why, report(); };
    if (!id.empty() && std::none_of(inputs_.begin(), inputs_.end(), [&](const Speaker &x) { return x.id == id; })) return fail("it isn’t there");
    if (inputs_.empty()) return fail("no microphone");
    const std::weak_ptr<Side> weak = send_;
    s->enc = std::make_shared<SoundEncoder>(10, [this, weak](int64_t time, const uint8_t *b, size_t n) {
      loop_.post([weak, time, d = rtc::Bytes(reinterpret_cast<const char *>(b), n)] {
        if (const auto s = weak.lock(); s && s->on) s->peer->send(0, d, time * 125 / 6);
      });
    });
    s->voice = std::make_shared<Voice>([e = s->enc](const float *b, size_t n, int64_t) { e->push(b, n, soundClock()); });
    s->speakers = system_.listen("", true, [v = s->voice](const float *b, size_t n, int64_t at) { v->played(b, n, at); }, [](const std::string &) {});
    s->source = system_.listen(id, false, [v = s->voice](const float *b, size_t n, int64_t at) { v->heard(b, n, at); }, [this, s, fail, alive = alive_](const std::string &why) {
      loop_.post([this, s, fail, alive, why] { if (*alive && send_.get() == s) fail(why); });
    });
    if (!s->source) return; // why comes
    s->peer->add(false, true, {rtc::Codec::Opus});
    s->peer->onState = [this, s](rtc::Peer::State x) {
      if (send_.get() == s) s->on = x == rtc::Peer::Connected, report();
    };
    say_(Json{{"t", "mic.offer"}, {"session", s->session}, {"sdp", s->peer->offer()}});
    error_.clear();
    report();
  }
  void stopSend() {
    if (!send_) return;
    send_->source.reset(), send_->speakers.reset();
    send_->peer->close();
    send_.reset();
  }

  Loop &loop_;
  SoundSystem &system_;
  const std::function<void(const Json &)> say_;
  std::vector<Speaker> inputs_, outputs_;
  std::string input_, output_, error_, into_, outError_, at_;
  bool virtual_ = false;
  int again_ = 0;
  SidePtr recv_, send_;
  std::unique_ptr<SoundStream> out_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace

std::unique_ptr<MicPeer> MicPeer::make(Loop &loop, SoundSystem &system, std::function<void(const Json &)> say) { return std::make_unique<Peers>(loop, system, std::move(say)); }

} // namespace td
