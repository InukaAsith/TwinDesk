// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pictures through packets that get lost, late and mixed up; and RTCP both ways, and rubbish.
#include "../rtp.h"
#include <algorithm>
#include <cstdio>
#include <random>

using namespace td::rtc;
static int bad = 0;
static void is(const std::string &what, bool ok) { printf("%s %s\n", ok ? "ok  " : "FAIL", what.c_str()), bad += !ok; }
static std::mt19937 rng(7);
static int rnd(int n) { return int(rng() % unsigned(n)); }

static Bytes picture(Codec c, bool key) { // as an encoder gives it
  Bytes o;
  const auto nal = [&](int type, size_t n) {
    o += Bytes("\0\0\0\1", 4);
    if (c == Codec::H264) put8(o, unsigned(0x60 | type));
    else put8(o, unsigned(type << 1)), put8(o, 1);
    for (size_t k = 0; k < n; k++) o += char(1 + rnd(255)); // no zeros: no start code inside
  };
  if (key) {
    if (c == Codec::H265) nal(32, 20);
    nal(c == Codec::H264 ? 7 : 33, 30), nal(c == Codec::H264 ? 8 : 34, 5), nal(c == Codec::H264 ? 5 : 19, size_t(20000 + rnd(9000)));
  } else for (int k = 1 + rnd(3); k; k--) nal(1, size_t(1 + rnd(rnd(4) ? 3000 : 1300)));
  return o;
}
static Bytes packet(int pt, bool marker, unsigned seq, uint32_t time, View body) {
  Bytes b;
  put8(b, 0x90), put8(b, unsigned(marker << 7 | pt)), put16(b, seq & 0xffff), put32(b, time), put32(b, 9);
  put16(b, 0xbede), put16(b, 1), put8(b, 0x31), put16(b, seq & 0xffff), put8(b, 0);
  return b.append(body);
}

static void through(Codec c, const std::string &name, int lose, int swap, bool resend) {
  Assembler a(c);
  std::vector<std::pair<uint32_t, Bytes>> sent, got;
  int asked = 0;
  bool wantKey = false;
  a.onFrame = [&](Assembler::Frame &&f) { got.emplace_back(f.time, std::move(f.data)); };
  a.onLost = [&] { wantKey = true, asked++; };
  std::map<uint16_t, Bytes> kept;
  std::vector<std::pair<int64_t, Bytes>> line;
  unsigned seq = 65400;
  const auto feed = [&](int64_t now) {
    for (size_t k = 0; k < line.size();) {
      if (line[k].first > now) { k++; continue; }
      const Bytes b = std::move(line[k].second);
      line.erase(line.begin() + long(k));
      Rtp p;
      if (p.parse(b)) a.add(p, now);
    }
  };
  for (int n = 0; n < 700; n++) {
    const int64_t now = n * 16;
    const Bytes f = c == Codec::Opus ? Bytes(size_t(20 + rnd(200)), char(n)) : picture(c, n == 0 || wantKey);
    wantKey = false;
    sent.emplace_back(uint32_t(n * 1440), f);
    const auto l = packetize(c, f, 1100);
    for (size_t k = 0; k < l.size(); k++) {
      const Bytes b = packet(96, k + 1 == l.size(), seq, uint32_t(n * 1440), l[k]);
      kept[uint16_t(seq++)] = b;
      if (rnd(100) >= lose || n == 0) line.emplace_back(now + (rnd(100) < swap ? rnd(12) : 0), b);
    }
    for (int64_t t = now; t < now + 16; t += 4) {
      feed(t);
      for (const uint16_t s : a.missing(t, 8)) if (resend && rnd(100) >= lose) line.emplace_back(t + 8, kept[s]);
      a.tick(t, 8);
    }
  }
  size_t k = 0, whole = 0;
  bool ok = true;
  for (const auto &g : got) { // each one whole, and in order
    while (k < sent.size() && sent[k].first != g.first) k++;
    if (k == sent.size() || sent[k].second != g.second) { ok = false; break; }
    whole++, k++;
  }
  is(name + ": " + std::to_string(whole) + " of " + std::to_string(sent.size()) + ", " + std::to_string(asked) + " new starts", ok && whole > (lose && !resend ? 60u : 690u));
}

int main() {
  for (const auto &[c, n] : {std::pair{Codec::H264, std::string("H.264")}, {Codec::H265, "H.265"}, {Codec::Opus, "Opus"}}) {
    through(c, n, 0, 0, false), through(c, n + ", mixed up", 0, 40, false), through(c, n + ", 5% lost and sent again", 5, 20, true), through(c, n + ", 2% lost for good", 2, 20, false);
  }
  is("which picture stands alone", isKey(Codec::H264, picture(Codec::H264, true)) && !isKey(Codec::H264, picture(Codec::H264, false)) && isKey(Codec::H265, picture(Codec::H265, true)) && !isKey(Codec::H265, picture(Codec::H265, false)));

  bool ok = true;
  for (int n = 0; n < 3000 && ok; n++) {
    Feedback f, g;
    f.ssrc = 5, f.base = uint16_t(rng()), f.count = uint8_t(n);
    int64_t t = 1000000 + rnd(100000);
    for (int k = 1 + rnd(300); k; k--) f.at.push_back(rnd(100) < 10 * rnd(5) ? -1 : t += rnd(3) ? rnd(40) : rnd(900) - 100);
    if (std::all_of(f.at.begin(), f.at.end(), [](int64_t x) { return x < 0; })) f.at.push_back(t);
    std::vector<uint16_t> l, back;
    for (int k = 0, s = rnd(65536); k < 40; k++) l.push_back(uint16_t(s += 1 + rnd(5)));
    RtcpOut o;
    Report r{77, 12, 345, 678, 9, 10, 11}, q;
    uint32_t pli = 0, bye = 0, time = 0;
    o.sender(1, 0x1122334455667788, 99, 3, 4, {r}), o.name(1, "abc"), o.nack(1, 2, l), o.pli(1, 3), o.feedback(1, f), o.bye(8);
    RtcpIn in;
    in.sender = [&](uint32_t, uint64_t ntp, uint32_t x) { time = ntp == 0x1122334455667788 ? x : 0; };
    in.report = [&](uint32_t, const Report &x) { q = x; };
    in.nack = [&](uint32_t, uint16_t s) { back.push_back(s); };
    in.key = [&](uint32_t s) { pli = s; };
    in.feedback = [&](const Feedback &x) { g = x; };
    in.bye = [&](uint32_t s) { bye = s; };
    in.read(o.b);
    ok = g.at == f.at && g.base == f.base && g.count == f.count && back == l && pli == 3 && bye == 8 && time == 99 && q.ssrc == 77 && q.total == 345 && q.dlsr == 11;
    for (int k = 0; k < 30; k++) { // changed and cut
      Bytes x = o.b;
      for (int j = 1 + rnd(4); j; j--) x[size_t(rnd(int(x.size())))] = char(rng());
      x.resize(size_t(rnd(int(x.size()) + 1)));
      in.read(x);
    }
  }
  is("RTCP", ok);
  { // sound at once: what comes after a lost packet isn't held back, each is given once, also the late one
    Assembler a(Codec::Opus);
    a.atOnce = true;
    std::vector<uint32_t> got;
    a.onFrame = [&](Assembler::Frame &&f) { got.push_back(f.time); };
    const auto add = [&](unsigned n) {
      const Bytes b = packet(96, false, n, n, Bytes(20, 'x'));
      Rtp p;
      if (p.parse(b)) a.add(p, n);
    };
    for (const unsigned n : {1, 2, 4, 5, 3, 5, 3, 6}) add(n);
    is("sound at once", got == std::vector<uint32_t>{1, 2, 4, 5, 3, 6});
  }
  for (const Codec c : {Codec::H264, Codec::H265, Codec::Opus}) {
    Assembler a(c);
    for (int n = 0; n < 60000; n++) {
      Bytes b = packet(96, rnd(3) == 0, unsigned(rnd(50) ? n : rnd(65536)), uint32_t(n / 3), Bytes(size_t(rnd(12)), char(rng())));
      for (int j = rnd(4); j; j--) b[size_t(rnd(int(b.size())))] = char(rng());
      b.resize(size_t(rnd(3) ? int(b.size()) : rnd(int(b.size()) + 1)));
      Rtp p;
      if (p.parse(b)) a.add(p, n);
      if (n % 5 == 0) a.missing(n, 10), a.tick(n, 10);
    }
  }
  is("rubbish", true);
  puts(bad ? "some failed" : "all ok");
  return bad != 0;
}
