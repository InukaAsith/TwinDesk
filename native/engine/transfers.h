// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How far every Send files batch and paste on its way is, both ways, for every device: Transfers of shared/transfers.js.
// The senders and the receivers (receive.h) tell it; the Files page's list is made from it. Times are the clock's ms.
// engine/test/receive.js holds it against today's.
#pragma once
#include "json.h"
#include "loop.h"
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <optional>

namespace td {

class Transfers {
public:
  struct Moving {
    std::string id, name;
    double size = 0, moved = 0;
  };
  struct Live {
    std::string key, dir, kind, peer, peerName, name, root; // dir: "in", "out"
    bool ctl = false;
    double files = 0, bytes = 0, filesDone = 0, bytesDone = 0;
    int64_t at = 0;
    std::vector<Moving> now; // the first to start first

    double moved() const;

  private:
    friend class Transfers;
    std::deque<std::pair<int64_t, double>> marks; // when, how many bytes: the last seconds'
    void add(double n, int64_t t);
    double speed(int64_t t) const;
  };
  struct Finished {
    std::string id, dir, peer, peerName, name, state, error, path;
    double files = 0, bytes = 0, moved = 0, filesDone = 0;
    int64_t at = 0;
  };
  struct Hooks {
    std::function<void()> changed; // at most twice a second while something moves
    std::function<bool()> shown; // is the list on a screen? Without it nothing is said while files move
  };

  Transfers(Clock &clock, Hooks hooks) : clock_(clock), on_(std::move(hooks)) {}
  ~Transfers() { clock_.cancel(timer_); }
  Transfers(const Transfers &) = delete;
  Transfers &operator=(const Transfers &) = delete;

  void start(Live t); // its key and what it is
  void file(const std::string &key, const std::string &id, const std::string &name, double size, double held = 0); // held: from before
  void add(const std::string &key, const std::string &id, double n);
  void fileEnd(const std::string &key, const std::string &id, bool ok, double size);
  bool stop(const std::string &key); // not going any more: paused, cut off
  void finish(const std::string &key, const std::string &state, const std::string &error = {}, const std::string &path = {}); // "done", "failed", "cancelled"
  Json progress(const std::string &key) const; // {moved, filesDone, speed, left, now}, or null

  const std::vector<Live> &live() const { return live_; } // the first to start first
  std::deque<Finished> finished; // newest first; this run's only
  void changed() { if (on_.changed) on_.changed(); }

private:
  Live *find(const std::string &key);
  void tick();
  Clock &clock_;
  const Hooks on_;
  std::vector<Live> live_;
  int timer_ = 0, n_ = 0;
};

} // namespace td
