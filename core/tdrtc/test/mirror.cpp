// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For chromium.js: answers one connection and sends what comes in on it back over another that it offers.
// JSON lines in and out: {who: 'in'|'out', sdp | candidate, mid, index}.
#include "../../engine/json.h"
#include "../peer.h"
#include <fcntl.h>
#include <iostream>
#include <unistd.h>

using namespace td;
using namespace td::rtc;

int main(int n, char **argv) { // loopback [RTCConfiguration]
  Loop loop;
  {
    const auto say = [](Json m) { std::cout << m.text() << std::endl; };
    std::shared_ptr<Peer> in = Peer::make(loop, {}), out = Peer::make(loop, {8000000, 500000, 20000000});
    in->loopback = out->loopback = n > 1;
    if (Json ice; n > 2 && Json::parse(argv[2], ice)) in->ice = out->ice = Ice::parse(ice);
    const std::vector<Codec> video{Codec::H265, Codec::H264}, sound{Codec::Opus};
    in->add(true, false, video), in->add(false, false, sound);
    const int64_t start = loop.now();
    int pictures = 0, keys = 0, sounds = 0;
    for (const auto &[p, who] : {std::pair{in, "in"}, {out, "out"}}) {
      p->onCandidate = [say, who = who](const std::string &c, const std::string &mid, int index) { say(Json{{"who", who}, {"candidate", c}, {"mid", mid}, {"index", index}}); };
      p->onState = [say, who = who](Peer::State s) { say(Json{{"who", who}, {"state", int(s)}}); };
    }
    in->onFrame = [&](int track, Assembler::Frame &&f) {
      if (track == 0) pictures++, keys += f.key;
      else sounds++;
      out->send(track, f.data, int64_t(f.time) * (track ? 1000 : 100) / (track ? 48 : 9));
    };
    out->onKey = [&](int track) { in->needKey(track); };
    std::string buf;
    fcntl(0, F_SETFL, O_NONBLOCK);
    loop.watch(0, false, [&](bool, bool) {
      char b[65536];
      const ssize_t got = read(0, b, sizeof b);
      if (got == 0) return loop.stop();
      if (got > 0) buf.append(b, size_t(got));
      for (size_t e; (e = buf.find('\n')) != std::string::npos; buf.erase(0, e + 1)) {
        Json m;
        if (!Json::parse(buf.substr(0, e), m)) continue;
        const auto &p = m["who"].is("in") ? in : out;
        if (m.has("candidate")) p->candidate(m["candidate"].s());
        else if (m["ask"].is("stats")) {
          const auto a = in->stats(), o = out->stats();
          say(Json{{"stats", Json{{"ms", loop.now() - start}, {"pictures", pictures}, {"keys", keys}, {"sounds", sounds}, {"rtt", o.rttMs}, {"target", o.target}, {"resent", int(o.resent)}, {"got", int(a.gotPackets)}, {"route", o.route}, {"codec", int(in->codec(0))}}}});
        } else if (m["who"].is("in")) {
          const std::string s = in->answer(m["sdp"].s());
          say(Json{{"who", "in"}, {"sdp", s}});
          out->add(true, true, {in->codec(0)}), out->add(false, true, sound);
          say(Json{{"who", "out"}, {"sdp", out->offer()}});
        } else say(Json{{"accepted", out->accept(m["sdp"].s())}});
      }
    });
    loop.run();
    loop.unwatch(0);
    in->close(), out->close();
  }
  return 0;
}
