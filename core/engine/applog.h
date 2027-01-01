// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk's log files (shared/applog.js): TwinDesk.log with .1 and .2, crash.log with .1, link-stats.log with .1, under the same
// names and in the same words as today's, since people send them and other devices read them (peerlogs). The same line over and over is
// written once and then counted. Everything is written by a thread of its own; every function here may be called from any thread.
// engine/test/applog.js holds it against the JavaScript.
#pragma once
#include "json.h"
#include "loop.h"
#include <atomic>
#include <condition_variable>
#include <deque>
#include <filesystem>
#include <functional>
#include <map>
#include <mutex>
#include <optional>
#include <thread>

namespace td {

class AppLog {
public:
  enum Level { Log, Warn, Error, Debug };
  struct Options {
    int64_t most = 5 * 1024 * 1024, crashMost = 1024 * 1024;
    std::function<int64_t()> now; // else the clock
    std::function<void(const std::string &)> terminal; // may be missing: each line said, without its time
  };
  explicit AppLog(std::filesystem::path folder) : AppLog(std::move(folder), Options()) {}
  AppLog(std::filesystem::path folder, Options o);
  ~AppLog(); // what was said is written
  AppLog(const AppLog &) = delete;
  AppLog &operator=(const AppLog &) = delete;

  void started(const std::string &what); // "4.0.0 started (linux x64)"
  void handover(const std::vector<std::string> &arguments); // a second start, which quits
  void say(const std::string &line, Level level = Log);
  void crash(const std::string &kind, const std::string &detail); // written when this returns
  void stats(const std::string &line); // link-stats.log
  void flush(); // waits until all of it is written

  // Debug › Verbose log: more lines for some tags ('all': every one), two hours at most. Nothing, or a time gone by: off.
  Json verbose(const std::vector<std::string> &tags, double until);
  Json verbose() const; // {tags, until}
  bool verboseOn(const std::string &tag);
  void more(const std::string &tag, const std::string &line) { // only while its tag is
    if (loud_ && verboseOn(tag)) say("VERBOSE [" + tag + "] " + line);
  }

  const std::filesystem::path &dir() const { return folder_; }
  static std::string stamp(int64_t ms); // toISOString()

private:
  struct Seen { int count; std::string first; };
  void write(std::string line, bool crash = false); // under lock_
  void put(const std::string &line);
  void putCrash(const std::string &line);
  void putStats(const std::string &line);
  void open();
  void shut();
  void work();
  std::string at() const { return stamp(on_.now()); }

  const std::filesystem::path folder_;
  Options on_;
  mutable std::mutex lock_;
  std::condition_variable wake_, idle_;
  struct Line { char to; std::string text; }; // l: TwinDesk.log, c: crash.log too, s: link-stats.log
  std::deque<Line> lines_;
  bool busy_ = false, over_ = false;
  std::atomic<bool> loud_{false};
  // the line said last
  std::string last_, firstAt_;
  int repeats_ = 0, told_ = 0;
  std::map<std::string, Seen> crashes_;
  std::vector<std::pair<std::string, double>> tags_;
  // the thread's
  FILE *file_ = nullptr;
  int64_t size_ = 0;
  std::thread thread_;
};

// With TWINDESK_LINK_STATS=1, a developer's measurement: every 30 s while connected, a line on the link goes to link-stats.log: there and
// back, the input lane's, pointer moves a second, what's queued on the socket, and how long the main thread was held up.
class LinkStats {
public:
  struct Sample { std::optional<double> rtt, lane; double queued = 0; };
  static bool wanted();
  // sample: nothing while not connected. moves: how many there have been.
  LinkStats(Clock &clock, AppLog &log, std::function<std::optional<Sample>()> sample, std::function<double()> moves);
  ~LinkStats();

private:
  void second();
  void beat();
  Clock &clock_;
  AppLog &log_;
  const std::function<std::optional<Sample>()> sample_;
  const std::function<double()> moves_;
  std::vector<double> rtts_, lanes_, late_;
  double queued_ = 0, was_ = 0;
  int64_t since_, due_ = 0;
  int seen_ = 0, timer_ = 0, beat_ = 0;
};

} // namespace td
