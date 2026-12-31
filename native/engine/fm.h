// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/fm.js: the file manager on a Linux desktop, for pastes and drops: which window is in front or under the pointer and
// what folder it shows, and files selected in it. What it can know where is written there. Python does the D-Bus part, with
// the same script as today's; without it a folder isn't known and callers take the received one.
#pragma once
#include "json.h"
#include "program.h"
#include <map>

namespace td {

class FileManager {
public:
  struct Window {
    std::string app, title, folder; // folder: "" not known
    bool there = false, manager = false, desktop = false; // there: a window was found
  };
  using Reply = std::function<void(const Window &)>;
  struct Hooks {
    std::function<bool()> x11; // the helper can name windows
    std::function<void(const char *cmd, std::function<void(const Json &)>)> helper; // activeWindow, windowAt; null: it couldn't
    std::function<void(const std::string &)> reveal; // when the file manager doesn't select files
  };
  // desktop: XDG_CURRENT_DESKTOP
  FileManager(Loop &loop, std::string desktop, Hooks hooks) : loop_(loop), desktop_(std::move(desktop)), on_(std::move(hooks)) {}
  ~FileManager() { loop_.cancel(timer_); }
  FileManager(const FileManager &) = delete;
  FileManager &operator=(const FileManager &) = delete;

  void front(Reply fn) { look("activeWindow", std::move(fn)); }
  void at(Reply fn) { look("windowAt", std::move(fn)); } // under the pointer
  // Files that come one after another are shown once, and a folder shown a moment ago isn't again.
  void show(const std::vector<std::string> &paths);

private:
  bool is(const char *desktop) const;
  void look(const char *cmd, Reply fn);
  void ask(const Json &what, std::function<void(const Json &)> fn);
  void run(const std::vector<std::string> &command, std::function<void(const Program::Result &)> fn);
  void showNow(std::vector<std::string> paths);

  Loop &loop_;
  const std::string desktop_;
  const Hooks on_;
  std::map<int, std::unique_ptr<Program>> programs_;
  int next_ = 0, timer_ = 0;
  std::vector<std::string> pending_;
  std::string shown_; // the last folder shown
  int64_t shownAt_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
