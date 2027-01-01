// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// settle.h: nothing extra while something moves, more once it stopped, and an end to it.
#include "../settle.h"
#include <cstdio>
#include <initializer_list>

int main() {
  bool bad = false;
  for (const int fps : {24, 30, 60, 120}) {
    td::Settle s;
    int extra = 0, after = 0;
    uint64_t last = 0;
    for (uint64_t now = 1000000, next = now; now < 6000000; now += 1000) {
      const bool moves = now < 3000000;
      if (moves && now >= next) s.moved(now), next += uint64_t(1000000 / fps), s.sent(now, 60, 40000, 40000);
      else if (s.due(now)) (moves ? extra : after)++, last = now, s.sent(now, 60, after < 20 ? 30000 : 500, 40000);
    }
    printf("%d a second: %d extra while it moves, %d after, the last %.2f s after it stopped\n", fps, extra, after, double(last) / 1e6 - 3);
    bad |= extra || after < 25 || after > 40 || last > 4000000;
  }
  // An encoder that fills each picture up whatever it shows: that ends too.
  td::Settle s;
  int n = 0;
  s.moved(1000000);
  for (uint64_t now = 1000000; now < 9000000; now += 1000) if (s.due(now)) n++, s.sent(now, 60, 40000, 40000);
  bad |= n != 90;
  puts(bad ? "FAILED" : "settle: all well");
  return bad;
}
