// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The order of what's driven (EventOrder), with packets lost, late, twice and out of order: each once; keys and clicks in the
// order they were made; a click, Shift and the like after everything before them; nothing held up by a scroll it needn't wait
// for. And as an older version sends it, exactly by number. A seed as the argument repeats a run.
#include "../lane.h"
#include <algorithm>
#include <iostream>
#include <random>
using namespace td;

int main(int argc, char **argv) {
  const unsigned seed = argc > 1 ? unsigned(atoi(argv[1])) : std::random_device()();
  std::mt19937 r(seed);
  const auto chance = [&](double p) { return std::uniform_real_distribution<>(0, 1)(r) < p; };
  const auto fail = [&](const std::string &why) { std::cout << "FAIL order (seed " << seed << "): " << why << "\n"; exit(1); };
  int early = 0, all = 0;
  for (int round = 0; round < 3000; round++) {
    const bool old = chance(0.25);
    enum Kind { Key, Mod, Click, Scroll, Other };
    std::vector<Kind> kind{Other};
    std::vector<Json> made{Json()};
    const int n = 1 + int(r() % 60);
    for (int es = 1, last = 0; es <= n; es++) {
      const Kind k = Kind(chance(0.5) ? int(Scroll) : int(r() % 5));
      Json m{{"t", k == Scroll ? "k.wh" : "x"}, {"es", es}};
      if (!old && last && (k == Key || k == Scroll)) m.set("ka", last);
      if (k == Key || k == Mod || k == Click) last = es;
      kind.push_back(k), made.push_back(m);
    }
    // The session's copies in order, the lane's before or after them, some lost, some twice.
    std::vector<std::pair<double, std::pair<int, bool>>> way;
    double t = 0;
    for (int es = 1; es <= n; es++) {
      way.push_back({t += double(r() % 10), {es, false}});
      for (int k = 0; k < 2; k++) if (chance(0.6)) way.push_back({t - double(r() % 60) + 20, {es, true}});
    }
    std::stable_sort(way.begin(), way.end(), [](const auto &a, const auto &b) { return a.first < b.first; });
    EventOrder o;
    std::vector<bool> out(size_t(n + 1)), in(size_t(n + 1));
    int highest = 0;
    for (const auto &w : way) {
      in[size_t(w.second.first)] = true;
      for (const Json &m : o.push(made[size_t(w.second.first)], w.second.second)) {
        const int es = int(m["es"].num());
        const std::string who = std::to_string(es) + " in round " + std::to_string(round);
        if (out[size_t(es)]) fail(who + " twice");
        out[size_t(es)] = true, all++;
        const Kind k = kind[size_t(es)];
        for (int b = 1; b < es; b++) {
          const bool line = kind[size_t(b)] == Key || kind[size_t(b)] == Mod || kind[size_t(b)] == Click;
          if (!out[size_t(b)] && (old || line || (k != Key && k != Scroll))) fail(who + " before " + std::to_string(b));
        }
        if (es < highest) early++;
        highest = std::max(highest, es);
      }
      // What could go has gone: a key or a scroll whose keys and clicks are through isn't waiting.
      if (!old) for (int es = 1, last = 0; es <= n; es++) {
        const Kind k = kind[size_t(es)];
        if (last && in[size_t(es)] && !out[size_t(es)] && (k == Key || k == Scroll) && out[size_t(last)]) fail(std::to_string(es) + " waits for nothing, in round " + std::to_string(round));
        if (k == Key || k == Mod || k == Click) last = es;
      }
    }
    if (std::count(out.begin(), out.end(), true) != n || o.done() != n) fail("not all of them, in round " + std::to_string(round));
  }
  if (early < 1000) fail("nothing went ahead of a lost scroll");
  std::cout << "order: 3000 rounds, " << all << " events each once, " << early << " of them passed by others that needn't wait (seed " << seed << ")\n";
}
