// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What this computer says of its phones: battery (shared/battery-alerts.js), one that dropped and stays away
// (shared/disconnect-alerts.js), and the other way round a command that ended here (shared/task-alerts.js, the Local API's).
// test/alerts.js holds them against today's. On the main thread.
#pragma once
#include "json.h"
#include "quiet.h"
#include <functional>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace td {

// One alert at or below 15 % (not charging) and one at 100 % (charging), each armed again once the level left that zone.
class BatteryAlerts {
public:
  struct Session { // key: the connection's; the same while it only moved to another way
    std::string id, key, name;
  };
  struct Alert {
    bool full = false;
    std::string id, key, name;
    double battery = 0;
  };
  explicit BatteryAlerts(std::function<bool()> enabled, std::function<void(const Alert &)> notify) : on_(std::move(enabled)), notify_(std::move(notify)) {}
  void begin(const Session &s);
  void end(const Session &s); // a late one of a session that was replaced changes nothing
  void forget(const std::string &id);
  void reset() { states_.clear(), current_.clear(), named_.clear(); }
  void info(const Json &m, const Session &s); // phone.info
  void setting() { sync(); }

private:
  struct State {
    bool low = false, full = false, ready = false;
  };
  void sync();
  const std::function<bool()> on_;
  const std::function<void(const Alert &)> notify_;
  bool enabled_ = false;
  std::map<std::string, std::string> current_, named_; // device → its session, its name
  std::map<std::string, std::map<std::string, State>> states_; // device → session →
};

// 5 seconds after a phone dropped, unless it's back or was let go of here.
class DisconnectWatch {
public:
  static constexpr int kDelayMs = 5000;
  struct Session {
    std::string id, name;
    const void *key = nullptr;
    bool authed = true, meant = false; // meant: expectedClose, released
  };
  struct Hooks {
    std::function<bool()> enabled;
    std::function<int(const std::string &id, const std::string &name)> notify; // 0: none
    std::function<void(int)> unnote;
  };
  DisconnectWatch(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  ~DisconnectWatch();
  void begin(const Session &s);
  void end(const Session &s);
  void gone(const void *key) { begun_.erase(key), ended_.erase(key); } // the session is no more: its address may come again
  void forget(const std::string &id) { live_.erase(id), cancel(id), unshow(id); }
  void reset();
  size_t pending() const { return waiting_.size(); }

private:
  void cancel(const std::string &id);
  void unshow(const std::string &id);
  Clock &clock_;
  const Hooks h_;
  std::map<std::string, int> waiting_, shown_;
  std::map<std::string, const void *> live_;
  std::set<const void *> begun_, ended_;
};

// A phone's permission belongs to the socket it came on; with none left the watches go.
class TaskAlerts {
public:
  static constexpr size_t kTasks = 32;
  struct Hooks {
    std::function<int64_t()> now;
    std::function<bool(const std::string &id, const void *socket)> live; // still the authenticated phone session on that socket
    std::function<void(const std::string &id, const Json &)> send;
    std::function<std::string()> id; // 32 hex
  };
  explicit TaskAlerts(Hooks h) : h_(std::move(h)) {}
  void policy(const Json &m, const std::string &id, const void *socket); // task.alert.policy
  void prune(bool changed = false); // a phone came, went or moved
  size_t phones() { return prune(), owners_.size(); }
  void clear() { tasks_.clear(); }
  Json act(const std::string &what, const Json &body); // LocalApi::Hooks::taskAlerts
  static bool label(std::string &title); // trimmed; false: not one

private:
  struct Task {
    std::string title;
    int64_t until;
  };
  const Hooks h_;
  std::vector<std::pair<std::string, const void *>> owners_;
  std::map<std::string, Task> tasks_;
};

} // namespace td
