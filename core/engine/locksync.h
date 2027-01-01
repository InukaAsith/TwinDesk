// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General › Lock together, shared/locksync.js: this computer locked, the connected computers lock too (lock.now), and the other way round. Both have
// it on. A lock that came from another computer isn't passed on, so two never lock each other in a loop.
#pragma once
#include "json.h"
#include "loop.h"

namespace td {

class LockSync {
public:
  struct Hooks {
    std::function<bool()> enabled;
    std::function<void(const Json &)> send; // to each connected computer, not phones
    std::function<void(std::function<void(const std::string &why)>)> lock;
    std::function<void(const std::string &)> log;
    // Linux: a program watched for its lines; let go of, it ends. Missing on the others.
    std::function<std::shared_ptr<void>(const std::vector<std::string> &command, std::function<void(const std::string &line)>)> watch;
  };
  LockSync(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  void start(const std::string &session = {}); // XDG_SESSION_ID
  void stop() { watch_ = nullptr; }
  void locked(const char *how); // system: the window's program said lock-screen
  void took(const std::string &from); // lock.now

  static std::string path(const std::string &id); // logind's object for a session

private:
  Clock &clock_;
  const Hooks h_;
  int64_t remote_ = 0, at_ = 0;
  std::shared_ptr<void> watch_;
};

} // namespace td
