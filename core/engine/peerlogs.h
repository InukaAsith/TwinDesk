// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Multi-device: the other devices' logs, here (shared/peerlogs.js, docs/peer-logs.md). Every device answers log.get with a piece of its own
// TwinDesk.log or crash.log, unless that's off; every device copies the logs of the connected ones into its own log folder, under
// peers/<name>-<id>/, as they grow.
//   log.get  {req, file, from: where in it | null (its last MB)}
//   log.data {req, file, size, from, data: base64, more} | {req, error: 'off'}
// Files are read and written away from the loop. engine/test/peerlogs.js holds it against the JavaScript.
#pragma once
#include "json.h"
#include "loop.h"
#include <filesystem>
#include <set>

namespace td {

class PeerLogs {
public:
  struct Hooks {
    std::function<void(const std::string &id, const Json &)> send;
    std::function<std::vector<std::string>()> connected;
    std::function<std::string(const std::string &id)> name;
    std::function<bool()> share, collect; // the two switches
    std::function<void(std::function<std::function<void()>()>)> away; // Disk::run: the job elsewhere, what it returns on the loop
    std::function<void(const std::string &)> log;
  };
  PeerLogs(Clock &clock, std::filesystem::path folder, Hooks h); // the log folder
  ~PeerLogs();
  PeerLogs(const PeerLogs &) = delete;
  PeerLogs &operator=(const PeerLogs &) = delete;
  void message(const Json &m, const std::string &from); // log.*

private:
  struct Peer {
    int64_t next = -1; // how much of its log is here; -1: none yet
    int req = 0; // what was asked and not answered yet; 0: nothing
    bool crash = false; // … its crash.log
    int64_t at = 0;
    int ticks = 0;
    bool answered = false;
    std::string error, write; // said last
  };
  void tick();
  void serve(const Json &m, const std::string &from);
  void got(const Json &m, const std::string &id);
  void ask(const std::string &id, bool crash);
  void note(const std::string &id, const std::string &text);
  std::filesystem::path folder(const std::string &id) const;

  Clock &clock_;
  const std::filesystem::path dir_;
  const Hooks on_;
  std::map<std::string, Peer> peers_;
  int req_ = 0, timer_ = 0;
  const std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
