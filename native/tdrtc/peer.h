// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdRTC: a WebRTC connection of our own, for older TwinDesks, phones and browsers. Encoded pictures (H.264, H.265) and
// sound (Opus) go in and come out; encoding, decoding and showing them are native/screen's. No data channels: we have none.
//   ICE (RFC 8445): every address here with every one there, the best that works; DTLS-SRTP (RFC 5764); one socket for all.
// Runs on the engine's loop. Nothing it calls is called from inside a call to it, except where it says so.
#pragma once
#include "../engine/loop.h"
#include "bwe.h"
#include "relay.h"
#include "sdp.h"
#include "srtp.h"
#include "stun.h"
#include <deque>
#include <openssl/ssl.h>

namespace td::rtc {

class Peer : public std::enable_shared_from_this<Peer> {
public:
  enum State { New, Connecting, Connected, Disconnected, Failed, Closed };
  struct Limits { int start = 6000000, least = 300000, most = 40000000; }; // bits a second
  struct Stats {
    int rttMs = 0, target = 0, received = 0; // target: what the line takes, by our estimate
    double loss = 0;
    uint64_t sentBytes = 0, sentPackets = 0, resent = 0, gotBytes = 0, gotPackets = 0;
    uint64_t nacks = 0, plis = 0; // asked for: packets, and pictures of their own
    int64_t lost = 0; // of the pictures coming in
    std::string route; // "192.168.1.2:4000 192.168.1.3:5000"
  };

  static std::shared_ptr<Peer> make(Loop &loop, Limits limits);
  ~Peer();

  // What it says. All from the loop, never from inside a call.
  std::function<void(const std::string &candidate, const std::string &mid, int index)> onCandidate;
  std::function<void(State)> onState;
  std::function<void(int track, Assembler::Frame &&)> onFrame;
  std::function<void(int track)> onKey; // the other side needs a picture that stands alone
  std::function<void(int bits)> onRate; // send about this much from now on

  // Tracks, in order; before offer() or answer(). codecs: the ones to use, best first.
  int add(bool video, bool sends, std::vector<Codec> codecs);
  bool soundAtOnce = true; // onFrame has a sound packet as it comes, not in order: SoundPlayout sorts them (Assembler::atOnce)
  bool showAtOnce = true; // pictures say "show me now" (Playback › Steady: false)
  Ice ice; // before offer() or answer(): relays, and whether only those
  bool loopback = false; // also 127.0.0.1: a test on one machine
  std::string offer();
  std::string answer(const std::string &offer); // "": can't
  bool accept(const std::string &answer);
  void candidate(const std::string &c); // what it doesn't know is left out
  // One frame; micros: when it was taken. false: not sent: not connected, not wanted there, or it needs a picture that stands
  // alone first (onKey says so).
  bool send(int track, View frame, int64_t micros);
  int waiting() const; // ms until all that was given has left: over some 30, better not to encode the next picture yet
  void needKey(int track); // ask the other side for a picture that stands alone
  Codec codec(int track) const; // agreed on; None: this track isn't used
  void close();
  State state() const { return state_; }
  Stats stats() const;

private:
  struct Track {
    bool video = false, sends = false;
    std::vector<Codec> want;
    std::string mid;
    int index = -1, pt = -1, feedbackId = 0, delayId = 0;
    Codec codec = Codec::None;
    bool nack = false;
    // Sending.
    uint32_t ssrc = 0, packets = 0, bytes = 0, lastTime = 0, start = 0;
    uint16_t seq = 0;
    int64_t lastMicros = 0, resentKey = 0;
    bool needsKey = false; // some were thrown away
    struct Sent { Bytes packet; int64_t at; };
    std::map<uint16_t, Sent> sent; // as they went out: one sent again is the same packet
    // Receiving.
    uint32_t from = 0;
    std::unique_ptr<Assembler> in;
    int64_t expected = 0, got = 0, expectedWas = 0, gotWas = 0, top = -1, first = -1, transit = 0, askedKey = 0, srAt = 0;
    double jitter = 0;
    uint32_t sr = 0;
  };
  struct Sock {
    int fd = -1;
    Address at;
    uint32_t priority = 0;
    std::shared_ptr<Relay> relay; // through it: no socket of its own
  };
  struct Pair {
    size_t sock = 0;
    Address remote;
    uint64_t priority = 0;
    int64_t asked = -1000000, answered = 0;
    int rtt = 0;
    bool nominated = false;
  };
  struct Asked { size_t pair; int64_t at; bool use; };
  struct Queued { Bytes packet; int track; bool again, first; }; // first: of a picture
  struct SslFree {
    void operator()(SSL *s) const { SSL_free(s); }
    void operator()(SSL_CTX *c) const { SSL_CTX_free(c); }
  };

  Peer(Loop &loop, Limits limits);
  void later(std::function<void()> fn); // on the loop, if this is still here
  void say(State s);
  void gather();
  void relayed(const std::shared_ptr<Relay> &r, const Address &at);
  void told(size_t sock, const char *type, const Address &base); // our candidate, to the other side
  void out(size_t sock, const Address &to, View b);
  void packet(size_t sock, const Address &from, View b);
  Description describe() const;
  bool remote(const Description &d);
  // ICE
  size_t pair(size_t sock, const Address &remote, uint32_t priority);
  void ask(size_t pair, bool use);
  void choose(size_t pair);
  void incoming(size_t sock);
  void onStun(size_t sock, const Address &from, View b);
  void checks();
  void raw(View b);
  // DTLS
  void startDtls();
  void dtls(View b);
  void handshake();
  static BIO_METHOD *bio();
  // RTP
  void onRtp(Bytes &&b);
  void onRtcp(Bytes &&b);
  void pump();
  double pace() const; // bytes a µs
  void drop();
  void put(Queued &&q);
  void rtcp(Bytes b);
  void beat(); // every 10 ms while connected
  void reports(int64_t now);
  void onFeedback(const Feedback &f);
  void wantKey(Track &t);

  Loop &loop_;
  State state_ = New;
  const std::string ufrag_, pwd_, cname_;
  const uint64_t id_, tie_;
  const uint32_t me_;
  std::string theirUfrag_, theirPwd_, theirPrint_;
  bool controlling_ = false, client_ = false, gathered_ = false, described_ = false;
  std::vector<Track> tracks_;
  std::vector<Media> lines_; // the description's, ours
  std::vector<Sock> socks_;
  std::vector<Pair> pairs_;
  std::vector<std::shared_ptr<Relay>> relays_;
  std::vector<Candidate> early_, theirs_; // theirs_: for a way of ours that comes later
  std::map<Bytes, Asked> asked_;
  size_t chosen_ = size_t(-1);
  int64_t heard_ = 0, began_ = 0;
  int check_ = 0, beat_ = 0, pump_ = 0, dtlsTimer_ = 0;
  std::unique_ptr<SSL_CTX, SslFree> ctx_;
  std::unique_ptr<SSL, SslFree> ssl_;
  std::deque<Bytes> dtlsIn_;
  bool shook_ = false;
  std::unique_ptr<Srtp> out_, in_;
  // Sending
  Bwe bwe_;
  int told_ = 0;
  std::deque<Queued> queue_;
  size_t queued_ = 0;
  double credit_ = 0;
  int64_t pumped_ = 0;
  uint16_t wide_ = 0;
  std::map<uint16_t, Ack> wideSent_;
  // Receiving
  std::map<int64_t, int64_t> wideGot_; // number, counted on -> when (µs)
  int64_t wideTop_ = -1, wideNext_ = -1, feedbackAt_ = 0, reportAt_ = 0;
  uint8_t feedbacks_ = 0;
  uint32_t wideFrom_ = 0;
  Stats stats_;
};

} // namespace td::rtc
