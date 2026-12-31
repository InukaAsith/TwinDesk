// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The program a plugin's script runs in: TwinDesk's own, started again for each plugin that has one, with a small script engine
// in it (quickjs/). Nothing else is started or fetched for it. A plugin that hangs or falls over takes nothing with it, and off
// means gone. It speaks with plughost.cpp a line at a time and ends when its stdin does.
#pragma once
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace td {
class Loop;
}
namespace td::plug {

int runScript(); // main() of that program
int runFile(std::vector<std::string> arguments); // a script by itself: its file (or -e, a text) and what it's given. As `ELECTRON_RUN_AS_NODE=1` starts one

// A script on a thread of its own beside the one that started it (worker_threads).
class Worker {
public:
  using Said = std::function<void(const char *what, const std::string &bytes)>; // "message", "error", last "exit": on the loop of who started it
  static std::shared_ptr<Worker> start(Loop &loop, const std::string &file, const std::string &data, Said said);
  ~Worker();
  Worker(const Worker &) = delete;
  Worker &operator=(const Worker &) = delete;
  void say(std::string message);
  void end(); // wherever it is; it's over when this returns, and says nothing more

  struct State;

private:
  Worker() = default;
  std::shared_ptr<State> s_;
};

} // namespace td::plug
