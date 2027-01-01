// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A file or an answer from the internet, as Electron's net.fetch gets it: through the system's proxy, from who the system's
// certificates say. With what each system has for it: WinHTTP, NSURLSession, on Linux libcurl (looked for when it's first needed).
// A thread for each: the network, the hash and the disk are never on the engine's main one.
#pragma once
#include "loop.h"
#include <string>
#include <utility>

namespace td {

class Fetch {
public:
  struct Ask {
    std::string url;
    std::vector<std::pair<std::string, std::string>> headers;
    int ms = 0; // over after this long, whatever came; 0: only when nothing comes for a minute
    std::string file; // what a good answer has goes there; else into Answer::body
    size_t most = 8 * 1024 * 1024; // of a body in memory
    std::string method = "GET", body; // anything but a plain GET: never through a redirect to somewhere else with it
    bool sends = false; // it has a body, an empty one too
    int hops = 10; // redirects it follows; 0: none, the answer is the redirect itself
    bool plain = false; // http:// too: tests. Never on the way from https://
  };
  struct Answer {
    int status = 0; // 0: none came, see error
    std::string body, sha256, error; // error: with a status too when it broke off. sha256: of the file, small letters
    uint64_t got = 0;
    std::vector<std::pair<std::string, std::string>> headers; // names in small letters
    std::string url; // where it came from in the end
    bool ok() const { return status >= 200 && status < 300 && error.empty(); }
  };
  using Progress = std::function<void(uint64_t got, uint64_t length)>; // of a file: every two hundredth. length: 0 when they don't say
  using Done = std::function<void(const Answer &)>;

  // done: once, on the loop, never inside the call; not after the Fetch is deleted, which ends it.
  Fetch(Loop &loop, Ask ask, Progress progress, Done done, uint64_t length = 0); // length: what it should be, if they don't say
  ~Fetch();
  Fetch(const Fetch &) = delete;
  Fetch &operator=(const Fetch &) = delete;

  struct State;
  class Into { // what a system's way gives its bytes to
  public:
    explicit Into(State &s) : s_(s) {}
    bool head(int status, uint64_t length); // the last one, after redirects; false: stop
    bool data(const char *b, size_t n); // false: stop
    void header(const std::string &line); // "Name: value"; a status line starts them anew
    void from(const std::string &url);
    bool ended() const; // nobody waits for it any more

  private:
    State &s_;
  };

private:
  std::shared_ptr<State> s_;
};

std::string fetchNow(const Fetch::Ask &ask, Fetch::Into &into); // fetch_{curl,win}.cpp, fetch_mac.mm: waits for all of it. What went wrong, or ""

} // namespace td
