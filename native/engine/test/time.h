// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A clock the tests move, and their lines in and out.
#pragma once
#include "lines.h"
#include <algorithm>
#include <string>
#include <vector>

namespace td {

struct Time final : Clock {
  struct T {
    int id;
    int64_t at;
    std::function<void()> fn;
  };
  int64_t t = 1700000000000;
  int seq = 0;
  std::vector<T> l;
  int64_t now() override { return t; }
  int after(int ms, std::function<void()> fn) override { return l.push_back({++seq, t + std::max(ms, 1), std::move(fn)}), seq; }
  void cancel(int id) override { l.erase(std::remove_if(l.begin(), l.end(), [&](const T &x) { return x.id == id; }), l.end()); }
  bool step(int64_t end) { // the next one due by then; false: none
    const auto x = std::min_element(l.begin(), l.end(), [](const T &a, const T &b) { return a.at != b.at ? a.at < b.at : a.id < b.id; });
    if (x == l.end() || x->at > end) return t = end, false;
    t = std::max(t, x->at);
    const auto fn = std::move(x->fn);
    l.erase(x);
    fn();
    return true;
  }
  void forward(int ms) { for (const int64_t end = t + ms; step(end);) {} }
};

} // namespace td
