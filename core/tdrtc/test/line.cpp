// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Two tdRTC peers with a bad line between them (a queue, a delay, a speed, losses): what arrives has to be whole and in
// order, a loss has to mend, and the speed has to follow the line's. line <name>: one of them; each takes some seconds.
#include "../../engine/loop.h"
#include "../peer.h"
#include <arpa/inet.h>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <fcntl.h>
#include <random>
#include <unistd.h>

using namespace td;
using namespace td::rtc;

static int64_t us() { return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count(); }

struct Line { // stands between: each side sends to one of its two doors
  Loop &loop;
  double lose = 0;
  int delay = 5000, wobble = 0; // µs
  double bits = 1e9;
  int fd[2] = {-1, -1};
  sockaddr_in there[2] = {}, door[2] = {};
  int64_t free[2] = {};
  std::mt19937 rng{5};
  std::multimap<int64_t, std::pair<int, Bytes>> way;
  int timer = 0, full = 0;
  explicit Line(Loop &l) : loop(l) {
    for (int k = 0; k < 2; k++) {
      fd[k] = socket(AF_INET, SOCK_DGRAM, 0);
      const int room = 4 << 20;
      setsockopt(fd[k], SOL_SOCKET, SO_RCVBUF, &room, sizeof room);
      door[k].sin_family = AF_INET, door[k].sin_addr.s_addr = htonl(INADDR_LOOPBACK);
      bind(fd[k], reinterpret_cast<sockaddr *>(&door[k]), sizeof door[k]);
      socklen_t n = sizeof door[k];
      getsockname(fd[k], reinterpret_cast<sockaddr *>(&door[k]), &n);
      fcntl(fd[k], F_SETFL, O_NONBLOCK);
      loop.watch(fd[k], false, [this, k](bool, bool) { read(k); });
    }
  }
  ~Line() {
    loop.cancel(timer);
    for (const int f : fd) loop.unwatch(f), ::close(f);
  }
  void read(int k) {
    char b[2048];
    sockaddr_in from{};
    socklen_t n = sizeof from;
    for (ssize_t got; (got = recvfrom(fd[k], b, sizeof b, 0, reinterpret_cast<sockaddr *>(&from), &n)) > 0;) {
      there[k] = from;
      const int64_t now = us();
      if (std::uniform_real_distribution<>(0, 1)(rng) < lose) continue;
      free[k] = std::max(free[k], now);
      if (free[k] - now > 200000) { full++; continue; } // its queue: 200 ms
      free[k] += int64_t(double(got) * 8e6 / bits);
      way.emplace(free[k] + delay + (wobble ? int64_t(rng() % unsigned(wobble)) : 0), std::pair(1 - k, Bytes(b, size_t(got))));
    }
    go();
  }
  void go() {
    while (!way.empty() && way.begin()->first <= us()) {
      const auto &[to, b] = way.begin()->second;
      if (there[to].sin_port) sendto(fd[to], b.data(), b.size(), 0, reinterpret_cast<sockaddr *>(&there[to]), sizeof there[to]);
      way.erase(way.begin());
    }
    if (!timer && !way.empty()) timer = loop.after(1, [this] { timer = 0, go(); });
  }
};

static Bytes picture(int n, bool key, size_t size) {
  std::mt19937 r{unsigned(n)};
  Bytes o;
  const auto nal = [&](int t, size_t len) {
    o += Bytes("\0\0\0\1", 4), put8(o, unsigned(0x60 | t));
    for (int k = 0; k < 4; k++) put8(o, unsigned((n >> (k * 7) & 127) + 1));
    while (len--) o += char(1 + r() % 255);
  };
  if (key) nal(7, 20), nal(8, 4);
  nal(key ? 5 : 1, size);
  return o;
}

int main(int, char **argv) {
  const std::string name = argv[1];
  Loop loop;
  bool ok = true;
  int stood = 0; // the longest this whole program was held up: a shared machine does that, and then the times say nothing
  {
    Line line(loop);
    int seconds = 6;
    if (name == "loss") line.lose = 0.03, line.delay = 10000;
    else if (name == "wobble") line.wobble = 12000;
    else if (name == "slow") line.bits = 6e6, line.delay = 10000, seconds = 14;
    else if (name == "drop") line.bits = 30e6, seconds = 19; // fast again at 11, and it stays careful for 4 s after the last trouble
    else if (name == "gone") seconds = 14;
    auto a = Peer::make(loop, {8000000, 500000, 20000000}), b = Peer::make(loop, {});
    const int v = a->add(true, true, {Codec::H265, Codec::H264}), s = a->add(false, true, {Codec::Opus});
    b->add(true, false, {Codec::H264}), b->add(false, false, {Codec::Opus});
    const auto through = [&](int door, std::string c) { // the same candidate, at the line's door
      char ip[32];
      const auto space = [&](int n) { size_t at = 0; while (n--) at = c.find(' ', at) + 1; return at; };
      const size_t from = space(4), to = space(6);
      snprintf(ip, sizeof ip, "127.0.0.1 %d ", ntohs(line.door[door].sin_port));
      return c.replace(from, to - from, ip);
    };
    int wrong = 0;
    a->loopback = b->loopback = true;
    a->onCandidate = [&](const std::string &c, const std::string &, int) { if (c.find("127.0.0.1") != std::string::npos) b->candidate(through(1, c)); };
    b->onCandidate = [&](const std::string &c, const std::string &, int) { if (c.find("127.0.0.1") != std::string::npos) a->candidate(through(0, c)); };
    std::vector<int64_t> when;
    std::vector<int> ages, rates;
    int n = 0, got = 0, sounds = 0, sent = 0, last = -1, keysAsked = 0, rate = 0, low = 0, states = 0, longest = 0, skipped = 0;
    int64_t lastAt = 0, connected = 0, due = 0;
    bool key = true, stop = false;
    std::string story;
    const int64_t t0 = us();
    a->onRate = [&](int r) { rate = r; };
    a->onKey = [&](int t) { if (t == v) key = true, keysAsked++; };
    b->onState = [&](Peer::State x) {
      story += std::to_string(int(x)), states++;
      if (x == Peer::Connected && !connected) connected = us();
    };
    b->onFrame = [&](int t, Assembler::Frame &&f) {
      if (t != 0) return void(sounds++);
      size_t at = f.key ? f.data.rfind(Bytes("\0\0\0\1", 4)) : 0;
      int id = 0;
      for (int k = 0; k < 4; k++) id |= (uint8_t(f.data[at + 5 + size_t(k)]) - 1) << (k * 7);
      if (id <= last || id >= int(when.size()) || f.data != picture(id, f.key, f.data.size() - (f.key ? 29 + 13 + 9 : 9))) wrong++;
      last = id, got++;
      if (id < int(when.size()) && id >= 0) ages.push_back(int((us() - when[size_t(id)]) / 1000));
      if (getenv("TRACE") && lastAt && us() - lastAt > 100000) fprintf(stderr, "%.3f waited %d for %d\n", double(us() - t0) / 1e6, int((us() - lastAt) / 1000), id);
      if (lastAt) longest = std::max(longest, int((us() - lastAt) / 1000));
      lastAt = us();
    };
    std::function<void()> tick = [&] {
      if (stop) return;
      if (due) stood = std::max(stood, int((us() - due) / 1000));
      due = us() + 16000;
      loop.after(16, tick);
      const double t = double(us() - t0) / 1e6;
      if (name == "drop") line.bits = t > 5 && t < 11 ? 4e6 : 30e6;
      if (name == "gone") line.lose = t > 3 && t < 10 ? 1 : 0;
      if (t < 10.5) low = rate / 1000; // drop: while it's slow
      if (a->state() != Peer::Connected && a->state() != Peer::Disconnected) return;
      if (a->waiting() > 30) return void(skipped++);
      if (getenv("TRACE") && key) fprintf(stderr, "%.3f key %d, rate %d, full %d, resent %d, got %d last %d\n", t, n, rate, line.full, int(a->stats().resent), got, last);
      const Bytes f = picture(n, key, size_t(std::max(rate, 500000) / 8 / 62) * (key ? 3 : 1));
      when.push_back(us());
      if (a->send(v, f, us())) sent++, key = false;
      n++;
      a->send(s, Bytes(80, char(n)), us());
      if (n % 60 == 0) rates.push_back(rate / 1000);
    };
    const std::string answer = b->answer(a->offer());
    ok = !answer.empty() && a->accept(answer);
    tick();
    loop.after(seconds * 1000, [&] { stop = true; loop.after(300, [&] { loop.stop(); }); });
    loop.run();
    std::sort(ages.begin(), ages.end());
    const auto at = [&](double p) { return ages.empty() ? -1 : ages[size_t(double(ages.size() - 1) * p)]; };
    const auto st = a->stats();
    printf("%s: connected in %d ms, %d of %d pictures (%d not made), %d sounds, %d wrong; age %d/%d/%d ms, longest wait %d ms, %d new starts, %d sent again, rtt %d, states %s, stood still %d ms\n   Kbit/s: ", name.c_str(), int((connected - t0) / 1000), got, sent, skipped, sounds, wrong, at(.5), at(.95), at(1), longest, keysAsked, int(st.resent), st.rttMs, story.c_str(), stood);
    for (const int r : rates) printf("%d ", r);
    puts("");
    ok = ok && !wrong && connected;
    if (name == "clean") ok = ok && got == sent && at(.95) < 25;
    else if (name == "loss") ok = ok && got > sent * 0.97 && at(.5) < 60;
    else if (name == "wobble") ok = ok && got > sent * 0.98 && int(st.resent) < sent / 2;
    else if (name == "slow") ok = ok && got > sent * 0.9 && rates.back() > 2500 && rates.back() < 7500 && at(.5) < 60 && at(.95) < 350 && longest < 1100;
    else if (name == "drop") ok = ok && got > sent * 0.85 && at(.95) < 400 && longest < 1200 && low > 1000 && low < 5000 && rate > low * 1500;
    else if (name == "gone") ok = ok && story.size() >= 4 && b->state() == Peer::Connected && us() - lastAt < 1000000;
    a->close(), b->close();
  }
  puts(ok ? "ok" : "FAIL");
  return ok ? 0 : stood > 50 ? 3 : 1;
}
