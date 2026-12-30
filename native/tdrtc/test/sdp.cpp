// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Descriptions: one of ours survives being written and read; damaged ones and damaged candidates never do harm.
#include "../peer.h"
#include <cstdio>
#include <random>

using namespace td;
using namespace td::rtc;

int main() {
  Loop loop;
  int bad = 0, taken = 0;
  const auto check = [&](bool ok, const char *what) { if (!ok) bad++, printf("FAIL %s\n", what); };
  const auto peer = [&](bool sends) {
    auto p = Peer::make(loop, {});
    p->add(true, sends, {Codec::H265, Codec::H264}), p->add(false, sends, {Codec::Opus});
    return p;
  };
  const auto a = peer(true);
  const std::string offer = a->offer();
  Description d, e;
  check(d.parse(offer) && d.media.size() == 2 && d.media[0].video && d.media[0].formats.size() == 4 && d.media[0].sends && !d.media[0].receives && d.media[0].ssrc && d.media[1].formats.size() == 1, "our offer, read");
  check(e.parse(d.text(1, "x")) && e.fingerprint == d.fingerprint && e.media[0].formats.size() == 4 && e.media[0].ext == d.media[0].ext, "written again");
  const auto b = peer(false);
  const std::string answer = b->answer(offer);
  check(b->codec(0) == Codec::H265 && b->codec(1) == Codec::Opus, "the best codec both have");
  check(a->accept(answer) && a->codec(0) == Codec::H265 && a->codec(1) == Codec::Opus, "the answer is taken");
  check(!a->accept(answer), "only once");
  { // no H.265 there
    std::string o = offer;
    for (size_t k; (k = o.find("H265")) != std::string::npos;) o.replace(k, 4, "XXXX");
    const auto c = peer(false);
    check(!c->answer(o).empty() && c->codec(0) == Codec::H264, "H.264 when that is all");
  }
  check(peer(true)->answer(offer).empty(), "two that only send have nothing to say");
  std::mt19937 r{std::random_device{}()};
  for (int k = 0; k < 4000; k++) {
    std::string s = k % 2 ? offer : answer;
    for (int n = 1 + int(r() % 6); n--;) {
      const size_t at = r() % s.size(), len = std::min<size_t>(r() % 40, s.size() - at);
      switch (r() % 4) {
      case 0: s[at] = char(r()); break;
      case 1: s.erase(at, len); break;
      case 2: s.insert(at, s.substr(r() % s.size(), len)); break;
      default: s.insert(at, std::to_string(r())); break;
      }
      if (s.empty()) s = "v";
    }
    if (d.parse(s)) taken++, e.parse(d.text(1, "x"));
    if (k % 40 == 0) peer(false)->answer(s), [&] { const auto p = peer(true); p->offer(), p->accept(s); }();
    Candidate c;
    std::string x = "candidate:1 1 udp 2113937151 192.168.1.4 50000 typ host generation 0";
    x[r() % x.size()] = char(r()), c.parse(x), c.parse(View(x).substr(0, r() % x.size()));
  }
  Candidate c;
  check(c.parse("candidate:1 1 udp 2113937151 192.168.1.4 50000 typ host generation 0") && c.ip == "192.168.1.4" && c.port == 50000 && c.priority == 2113937151u, "a candidate");
  check(!c.parse("candidate:1 1 tcp 1 192.168.1.4 9 typ host tcptype active") && !c.parse("candidate:1 1 udp 1 0a1b.local 5 typ host"), "not for us");
  printf("%d of 4000 damaged ones still made sense\n%s\n", taken, bad ? "FAIL" : "all ok");
  return bad != 0;
}
