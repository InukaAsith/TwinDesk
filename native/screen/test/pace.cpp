// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// pace.h against decoders that aren't there: pictures come, wait for it in a row and come out; what's asked for holds from a
// round trip later. A minute each.
#include "../pace.h"
#include <cstdio>
#include <cstdlib>
#include <functional>
#include <random>
#include <vector>

struct Seen { double shown, late, worst; int asks, by; }; // in the last half minute: pictures a second, their usual and worst delay (ms)

static Seen run(double fps, const std::function<double(double)> &decode, unsigned seed, double jitter = 3) {
  std::mt19937 r(seed);
  auto some = [&](double most) { return std::uniform_real_distribution<>(0, most)(r); };
  td::Pace p;
  double want = 0, soon = -1, soonAt = 0, next = 0, free = 0;
  std::deque<std::pair<double, double>> in; // arrived, out
  std::vector<double> late;
  int asks = 0, shown = 0;
  for (double t = 0; t < 60000; t += 0.25) {
    if (soon >= 0 && t >= soonAt) want = soon, soon = -1;
    if (t >= next) {
      next += 1000 / (want > 0 ? want : fps);
      const double came = std::max(t + 4 + some(jitter), in.empty() ? 0 : in.back().first);
      free = std::max(free, came) + decode(t) * (0.8 + some(0.4));
      in.push_back({came, free});
      p.in(uint64_t(came * 1000));
    }
    while (!in.empty() && in.front().second <= t) {
      const double took = in.front().second - in.front().first;
      if (t > 30000) late.push_back(took), shown++;
      const int ask = p.out(uint64_t(in.front().second * 1000), uint64_t(in.front().first * 1000));
      if (ask >= 0) soon = ask, soonAt = t + 8, asks++;
      in.pop_front();
    }
  }
  std::sort(late.begin(), late.end());
  return {shown / 30.0, late[late.size() / 2], late.back(), asks, p.by()};
}

#define CHECK(name, s, ok) do { const Seen v = s; printf("%-44s %6.1f shown, %6.1f ms, worst %7.1f, %d asked, every %d\n", name, v.shown, v.late, v.worst, v.asks, v.by); if (!(ok)) { puts("  that's wrong"); bad = true; } } while (0)

int main() {
  bool bad = false;
  for (unsigned seed = 1; seed <= 5; seed++) {
    CHECK("quick enough, 120", run(120, [](double) { return 4.0; }, seed), v.asks == 0 && v.shown > 119);
    CHECK("quick enough, 60", run(60, [](double) { return 9.0; }, seed), v.asks == 0 && v.shown > 59);
    CHECK("only just, 60", run(60, [](double) { return 15.0; }, seed), v.asks == 0 && v.shown > 59);
    CHECK("a shaky line, 120", run(120, [](double) { return 4.0; }, seed, 25), v.asks == 0);
    CHECK("80 a second, 120 come", run(120, [](double) { return 12.5; }, seed), v.by == 2 && v.shown > 57 && v.late < 20);
    CHECK("50 a second, 120 come", run(120, [](double) { return 20.0; }, seed), v.by == 3 && v.shown > 38 && v.late < 30);
    CHECK("40 a second, 60 come", run(60, [](double) { return 25.0; }, seed), v.by == 2 && v.shown > 28 && v.late < 35);
    CHECK("one slow picture a second", run(60, [](double t) { return int(t) % 1000 < 17 ? 60.0 : 8.0; }, seed), v.asks == 0);
    CHECK("hot for 15 s, then well", run(120, [](double t) { return t > 5000 && t < 20000 ? 13.0 : 4.0; }, seed), v.by == 1 && v.shown > 110);
  }
  puts(bad ? "FAILED" : "pace: all well");
  return bad;
}
