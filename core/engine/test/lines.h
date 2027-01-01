// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A test program's stdin: runs the loop with a line at a time, until it ends. On Windows a thread reads it.
#pragma once
#include "../loop.h"
#ifdef _WIN32
#include "../net.h"
#include <thread>
#else
#include <fcntl.h>
#include <unistd.h>
#endif
#include <iostream>
#include <string>

namespace td {

inline void lines(Loop &loop, std::function<void(const std::string &)> fn) {
  const auto in = std::make_shared<std::string>();
  const auto took = [in, fn, &loop](const char *b, long n) {
    if (n == 0) return loop.stop();
    if (n > 0) in->append(b, size_t(n));
    for (size_t e; (e = in->find('\n')) != std::string::npos; in->erase(0, e + 1)) fn(in->substr(0, e));
  };
#ifdef _WIN32
  std::thread([&loop, took] {
    char b[65536];
    for (;;) {
      DWORD n = 0;
      if (!ReadFile(GetStdHandle(STD_INPUT_HANDLE), b, sizeof b, &n, nullptr)) n = 0;
      loop.post([took, s = std::string(b, n)] { took(s.data(), long(s.size())); });
      if (!n) return;
    }
  }).detach();
#else
  fcntl(0, F_SETFL, O_NONBLOCK);
  loop.watch(0, false, [took](bool, bool) {
    char b[65536];
    took(b, long(read(0, b, sizeof b)));
  });
#endif
  loop.run();
#ifndef _WIN32
  loop.unwatch(0);
#endif
}

} // namespace td
