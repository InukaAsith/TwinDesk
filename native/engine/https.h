// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A page from the internet, as fetch() gets it: HTTPS only, the name checked against the system's own certificates (Linux's
// files, Windows' store, the Mac's keychain), redirects followed, the whole answer in memory. A thread for each, so the
// engine never waits for a name or a server.
#pragma once
#include "loop.h"
#include <string>
#include <utility>

namespace td::https {

struct Answer {
  int status = 0; // 0: it couldn't be had, why says so
  std::string body, why;
};
using Headers = std::vector<std::pair<std::string, std::string>>;

// done: once, on the loop, never inside the call, at the latest after ms. The loop has to outlive that.
void get(Loop &loop, const std::string &url, Headers headers, int ms, size_t most, std::function<void(const Answer &)> done);

// The same with a body, for a server that takes one. Never sent on to another address: a redirect is the answer.
void post(Loop &loop, const std::string &url, Headers headers, std::string body, int ms, size_t most, std::function<void(const Answer &)> done);

extern std::string roots; // a file with the certificates to trust instead of the system's, for the tests

} // namespace td::https
