// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A clock that a test moves by hand.
#pragma once
#include "../loop.h"
#include <map>

namespace td {

struct Hand final : Clock { // moved by hand
  int64_t at = 1000000;
  int next = 0;
  std::map<int, std::pair<int64_t, std::function<void()>>> timers;
  int64_t now() override { return at; }
  int after(int ms, std::function<void()> fn) override { return timers[++next] = {at + ms, std::move(fn)}, next; }
  void cancel(int id) override { timers.erase(id); }
  void pass(int64_t ms) {
    for (const int64_t until = at + ms;;) {
      auto n = timers.end();
      for (auto i = timers.begin(); i != timers.end(); ++i) if (i->second.first <= until && (n == timers.end() || i->second.first < n->second.first)) n = i;
      if (n == timers.end()) return void(at = until);
      const auto fn = std::move(n->second.second);
      at = n->second.first, timers.erase(n);
      fn();
    }
  }
};

} // namespace td
