// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Two tdRTC peers with only a relay between them: relay <RTCConfiguration as JSON> through that one (relay.js: today's),
// relay without: through the engine's own, then with a wrong password, one that says nonsense, and one that goes away.
#include "../../engine/turn.h"
#include "../peer.h"
#include <chrono>
#include <cstdio>
#include <random>

using namespace td;
using namespace td::rtc;

static int64_t us() { return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
static int bad = 0;

// both: each has the relay; else only the one that offers, as a computer that shares to a phone.
static void run(const char *name, const Json &ice, bool both, bool works, std::function<void()> half = {}) {
  Loop loop;
  {
    auto a = Peer::make(loop, {20000000, 500000, 40000000}), b = Peer::make(loop, {});
    a->ice = Ice::parse(ice);
    if (both) b->ice = Ice::parse(ice);
    b->loopback = !both;
    const int v = a->add(true, true, {Codec::H264}), s = a->add(false, true, {Codec::Opus});
    b->add(true, false, {Codec::H264}), b->add(false, false, {Codec::Opus});
    int others = 0, sent = 0, got = 0, wrong = 0, heard = 0;
    a->onCandidate = [&](const std::string &c, const std::string &, int) { others += c.find(" typ relay ") == std::string::npos, b->candidate(c); };
    b->onCandidate = [&](const std::string &c, const std::string &, int) { others += both && c.find(" typ relay ") == std::string::npos, a->candidate(c); };
    std::map<int, Bytes> was;
    int64_t up = 0, late = 0, gone = 0;
    std::map<int, int64_t> when;
    b->onState = [&](Peer::State x) {
      if (x == Peer::Connected && !up) up = us();
      if (x == Peer::Disconnected && !gone) gone = us();
    };
    b->onFrame = [&](int t, Assembler::Frame &&f) {
      if (t) return void(heard++);
      const int n = f.data.size() > 9 ? (uint8_t(f.data[5]) - 1) | (uint8_t(f.data[6]) - 1) << 7 : -1;
      if (!was.count(n) || was[n] != f.data) wrong++;
      else got++, late = std::max(late, us() - when[n]);
    };
    bool key = true;
    a->onKey = [&](int) { key = true; };
    std::mt19937 r(7);
    const int64_t t0 = us();
    std::function<void()> tick = [&] {
      loop.after(16, tick);
      if (a->state() != Peer::Connected) return;
      Bytes o;
      const auto nal = [&](int t, size_t len) {
        o += Bytes("\0\0\0\1", 4), put8(o, unsigned(0x60 | t)), put8(o, unsigned((sent & 127) + 1)), put8(o, unsigned((sent >> 7) + 1));
        while (len--) o += char(1 + r() % 255);
      };
      if (key) nal(7, 20), nal(8, 4), nal(5, 100000);
      else nal(1, 30000);
      was[sent] = o, when[sent] = us();
      if (a->send(v, o, us())) sent++, key = false;
      a->send(s, Bytes(80, 'x'), us());
    };
    const std::string answer = b->answer(a->offer());
    if (answer.empty() || !a->accept(answer)) wrong++;
    tick();
    if (half) loop.after(1500, half);
    loop.after(works ? 3000 : 2000, [&] { loop.stop(); });
    if (half) loop.after(8000, [&] { loop.stop(); });
    loop.run();
    const bool ok = !wrong && !others && (works ? up && got > sent - 6 && sent > 100 && heard > 100 && late < 100000 : !up);
    printf("%s %s: %s in %d ms, %d of %d pictures, %d sounds, %d wrong, %d other candidates, the latest %d ms, %s\n", ok ? "ok  " : "FAIL", name, up ? "connected" : "not connected", up ? int((up - t0) / 1000) : 0, got, sent, heard, wrong, others, int(late / 1000), a->stats().route.c_str());
    bad += !ok;
    a->close(), b->close();
  }
}

int main(int argc, char **argv) {
  if (argc > 1) {
    Json ice;
    if (!Json::parse(argv[1], ice)) return 2;
    run("today's relay, both through it", ice, true, true);
    run("today's relay, one through it", ice, false, true);
    return bad != 0;
  }
  TurnThread turn(false);
  if (!turn.listen(0)) return 2;
  run("both through it", turn.ice(), true, true);
  run("one through it", turn.ice(), false, true);
  run("a wrong password", TurnThread::ice("127.0.0.1", turn.port(), "nothing"), true, false);
  run("nobody there", TurnThread::ice("127.0.0.1", 9, turn.password()), true, false);
  // What isn't an address, or not over TCP, is left out.
  const auto count = [](const char *t) {
    Json j;
    return Json::parse(t, j) ? int(Ice::parse(j).relays.size()) : -1;
  };
  for (const auto &[t, n] : {std::pair{R"({"iceServers":[{"urls":"turn:1.2.3.4:5?transport=tcp"},{"urls":["turn:[fd00::1]:5?transport=tcp","turn:1.2.3.4:5"]}]})", 2}, {R"({"iceServers":[{"urls":"turn:x.y:5?transport=tcp"},{"urls":"turn:1.2.3.4:99999?transport=tcp"},{"urls":"turn:1.2.3.4:?transport=tcp"},{"urls":"stun:1.2.3.4:5"},{"urls":7},{},3]})", 0}, {R"({"iceServers":"x"})", 0}, {"null", 0}})
    if (count(t) != n) printf("FAIL %s: %d\n", t, count(t)), bad++;
  // One that says nonsense: to everything that comes, something that looks a bit like an answer.
  Loop loop;
  {
    std::mt19937 r(argc);
    int fd = net::socket(AF_INET, SOCK_STREAM), said = 0;
    sockaddr_in a{};
    a.sin_family = AF_INET, a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    socklen_t n = sizeof a;
    if (bind(fd, reinterpret_cast<sockaddr *>(&a), n) || listen(fd, 64) || getsockname(fd, reinterpret_cast<sockaddr *>(&a), &n)) return 2;
    net::nonblock(fd);
    std::set<int> conns;
    loop.watch(fd, false, [&](bool, bool) {
      const int c = net::accept(fd);
      if (c < 0) return;
      net::nonblock(c), conns.insert(c);
      loop.watch(c, false, [&, c](bool, bool) {
        char b[4096];
        const ssize_t got = net::recv(c, b, sizeof b);
        if (got <= 0) return loop.unwatch(c), net::close(c), void(conns.erase(c));
        Bytes o(b, size_t(got));
        if (o.size() > 1) o[0] = char(r() % 3 ? 1 : r()), o[1] = char(r() % 2 ? 0x13 : r());
        for (size_t k = r() % 6; k--;) o[r() % o.size()] = char(r());
        if (r() % 3 == 0) o.append(r() % 40, char(r()));
        if (r() % 3 == 0) o.resize(4 + r() % 60), o[2] = 0, o[3] = char(r() % 60);
        net::send(c, o.data(), o.size()), said++;
      });
    });
    Ice::Server s{Address::parse("127.0.0.1", ntohs(a.sin_port)), "td", "x"};
    std::vector<std::shared_ptr<Relay>> all;
    std::function<void()> more = [&] {
      if (all.size() > 20) all.erase(all.begin(), all.begin() + 10);
      for (int k = 0; k < 10; k++) all.push_back(Relay::make(loop, s)), all.back()->start();
      loop.after(3, more);
    };
    more();
    loop.after(4000, [&] { loop.stop(); });
    loop.run();
    all.clear();
    for (const int c : conns) loop.unwatch(c), net::close(c);
    loop.unwatch(fd), net::close(fd);
    printf("ok   nonsense: %d answers\n", said);
  }
  return bad != 0;
}
