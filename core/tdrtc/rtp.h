// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// RTP and RTCP (RFC 3550, 4585, 5104; transport-wide feedback as in draft-holmer-rmcat-transport-wide-cc-extensions-01),
// and H.264 (RFC 6184), H.265 (RFC 7798) and Opus (RFC 7587) in it.
#pragma once
#include "bytes.h"
#include <functional>
#include <map>
#include <vector>

namespace td::rtc {

enum class Codec { None, H264, H265, Opus };

struct Rtp {
  int pt = 0;
  bool marker = false;
  uint16_t seq = 0;
  uint32_t time = 0, ssrc = 0;
  std::map<int, Bytes> ext; // by id
  View body; // of the bytes it was read from
  bool parse(View b);
};

// A picture (Annex B: with start codes) or a sound frame, cut into bodies of at most `max` bytes.
std::vector<Bytes> packetize(Codec c, View frame, size_t max);
bool isKey(Codec c, View frame); // a picture that needs none before it

// Bodies back into frames. Says a frame when all of it is here and in its turn.
class Assembler {
public:
  struct Frame {
    Bytes data;
    uint32_t time = 0;
    bool key = false;
  };
  explicit Assembler(Codec c) : codec_(c) {}
  std::function<void(Frame &&)> onFrame;
  bool atOnce = false; // sound: each packet as it comes, also before one that's missing; who takes it puts them in order
  std::function<void()> onLost; // a picture won't be whole any more: ask for a new one. It may be said again until one comes

  void add(const Rtp &p, int64_t now);
  std::vector<uint16_t> missing(int64_t now, int rtt); // to ask for again now
  void tick(int64_t now, int rtt); // gives up on what takes too long
  bool waitsForKey() const { return needKey_; }

private:
  struct Packet {
    uint32_t time = 0;
    bool marker = false;
    Bytes body;
  };
  struct Hole {
    int64_t since = 0, asked = 0;
    int times = 0;
  };
  int64_t whole(uint16_t seq); // counted on past 65535
  void drain();
  void jump(int64_t n);
  bool open(const Packet &p, Bytes &out, bool &key); // a body into Annex B
  void lost(int64_t upTo);

  const Codec codec_;
  std::map<int64_t, Packet> waiting_;
  std::map<int64_t, Hole> holes_;
  void filled(const Hole &h, int64_t now);
  int rtt_ = 0;
  double late_ = 0; // ms a packet may come after the ones behind it on this line: not lost yet
  int64_t top_ = -1, next_ = -1; // the newest, and the first that hasn't been used
  bool needKey_ = true, begun_ = false, config_ = false; // config_: this picture brought its settings
};

// ---- RTCP ----

struct Report { // a report block
  uint32_t ssrc = 0;
  int lost = 0; // of 256
  int64_t total = 0;
  uint32_t top = 0, jitter = 0, lsr = 0, dlsr = 0;
};
struct Feedback { // transport-wide: when each packet came, in 250 µs; -1: it didn't
  uint32_t ssrc = 0;
  uint8_t count = 0;
  uint16_t base = 0;
  std::vector<int64_t> at;
};

struct RtcpOut { // builds one compound packet
  Bytes b;
  void sender(uint32_t ssrc, uint64_t ntp, uint32_t time, uint32_t packets, uint32_t bytes, const std::vector<Report> &r);
  void receiver(uint32_t ssrc, const std::vector<Report> &r);
  void name(uint32_t ssrc, const std::string &cname);
  void nack(uint32_t me, uint32_t ssrc, const std::vector<uint16_t> &l);
  void pli(uint32_t me, uint32_t ssrc);
  void feedback(uint32_t me, const Feedback &f);
  void bye(uint32_t ssrc);
};
struct RtcpIn {
  std::function<void(uint32_t ssrc, uint64_t ntp, uint32_t time)> sender;
  std::function<void(uint32_t from, const Report &)> report;
  std::function<void(uint32_t ssrc, uint16_t seq)> nack;
  std::function<void(uint32_t ssrc)> key; // PLI or FIR
  std::function<void(const Feedback &)> feedback;
  std::function<void(uint32_t ssrc)> bye;
  void read(View b) const; // as much as makes sense
};

} // namespace td::rtc
