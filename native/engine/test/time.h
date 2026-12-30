// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A clock the tests move, and their lines in and out.
#pragma once
#include "../loop.h"
#include <algorithm>
#include <fcntl.h>
#include <string>
#include <unistd.h>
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

inline void lines(Loop &loop, std::function<void(const std::string &)> line) { // from stdin, until it ends
  fcntl(0, F_SETFL, O_NONBLOCK);
  loop.watch(0, false, [&loop, line, in = std::string()](bool, bool) mutable {
    char b[65536];
    const ssize_t n = read(0, b, sizeof b);
    if (n == 0) return loop.stop();
    if (n > 0) in.append(b, size_t(n));
    for (size_t e; (e = in.find('\n')) != std::string::npos; in.erase(0, e + 1)) line(in.substr(0, e));
  });
  loop.run();
  loop.unwatch(0);
}

} // namespace td
