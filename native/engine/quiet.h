// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/quiet.js (docs/protocol.md "Quiet links"): a session nothing uses stops pinging every second. The why of
// each number is told there.
#pragma once
#include "json.h"
#include "loop.h"
#include <map>
#include <set>

namespace td {

struct QuietLook { std::string who; int64_t tx = 0; size_t queued = 0; }; // a socket, for the log

class Quiet {
public:
  static constexpr int64_t kActive = 15000, kPing = 5 * 60 * 1000, kTimeout = 11 * 60 * 1000, kProbe = 8000, kFiles = 30000;
  struct Socket { // what it keeps on each socket
    int64_t opened = 0, since = 0, end = 0, ping = 0, probe = 0;
    bool said = false, peer = false, probed = false;
  };
  struct Tick {
    bool quiet = false, dead = false, ping = false;
    int64_t rx = 0;
  };

  explicit Quiet(Clock &c) : clock_(c) {}
  std::function<void(const char *tag, const std::string &line)> verbose; // Debug › Verbose log: "link", "quiet"
  Json state() const; // for Debug's status
  std::function<bool()> keepPinging; // General › Connections › Prioritize performance over battery life

  void hold(const std::string &key, bool on); // something live here that needs the pings: input shared, files moving
  void wake(); // the computer woke, the screen unlocked
  int64_t silence(int64_t ms, bool phone) const { return phone && holds_.count("files") ? std::max(ms, kFiles) : ms; }
  int onChange(std::function<void()> fn) { return listeners_[++next_] = std::move(fn), next_; }
  void offChange(int id) { listeners_.erase(id); }

  static bool seen(Socket &s, const Json &m); // true: it was `idle`
  void sent(Socket &s, const Json &m) const;
  Tick tick(Socket &s, int64_t now, int64_t rx, const std::function<void(const Json &)> &raw, bool busy = false, const QuietLook &l = {}) const;

private:
  Tick look(Socket &s, int64_t now, int64_t rx, const std::function<void(const Json &)> &raw, bool busy) const;
  void changed();
  Clock &clock_;
  std::set<std::string> holds_;
  std::map<int, std::function<void()>> listeners_;
  int next_ = 0;
  int64_t wokeAt_ = 0;
};

} // namespace td
