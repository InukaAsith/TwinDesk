// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/obs.js: OBS Studio for the Deck's tiles. obs-websocket 5, which OBS 28 and later has built in, on 127.0.0.1: no process
// is started. On demand: connected at a tap or when a device asks for the state, closed 30 s after the last request; no events,
// nothing polls, and nothing tries again by itself.
#pragma once
#include "http.h"
#include "json.h"
#include <map>

namespace td {

class Obs {
public:
  using Reply = std::function<void(const std::string &why, const Json &v)>;
  struct Config { // of settings.deckObs, asked at each connection
    int port = 4455;
    std::string pass; // in the clear
  };
  Obs(Loop &loop, std::function<Config()> config, int timeoutMs = 4000, int idleMs = 30000) : loop_(loop), config_(std::move(config)), timeoutMs_(timeoutMs), idleMs_(idleMs) {}
  ~Obs();
  Obs(const Obs &) = delete;
  Obs &operator=(const Obs &) = delete;

  // Answers come on the loop, never inside the call but for what can't be; none after it's deleted.
  void run(const std::string &what, const std::string &name, Reply done); // a tile's
  void state(Reply done); // {on, record, paused, stream, vcam, scene, scenes, inputs}, {on: false, why}
  void close();
  static std::string auth(const std::string &pass, const std::string &salt, const std::string &challenge);

private:
  struct Line; // one connection
  struct Asked {
    Reply done;
    int timer;
  };
  void request(const char *type, Json data, Reply done);
  void send(const char *type, Json data, Reply done);
  void connect(Reply ready);
  void message(const std::shared_ptr<Line> &l, const std::string &text);
  void failed(const std::shared_ptr<Line> &l, const std::string &why); // before it's ready
  void gone(const std::shared_ptr<Line> &l, int code);

  Loop &loop_;
  const std::function<Config()> config_;
  const int timeoutMs_, idleMs_;
  std::shared_ptr<Line> line_;
  std::map<std::string, Asked> asked_;
  int64_t seq_ = 0;
  int idle_ = 0;
};

} // namespace td
