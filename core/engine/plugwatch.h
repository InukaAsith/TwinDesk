// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What changes in a folder, as the system says it: inotify, ReadDirectoryChangesW, FSEvents.
#pragma once
#include "loop.h"
#include <string>

namespace td::plug {

class Watcher {
public:
  using Said = std::function<void(const char *what, const std::string &name)>; // "change", "rename" (it came or went), "error"; the name is from the folder on
  Watcher(Loop &loop, const std::string &dir, bool deep, Said said); // a file too, but for its name
  ~Watcher();
  Watcher(const Watcher &) = delete;
  Watcher &operator=(const Watcher &) = delete;
  int error() const; // why it can't, as errno

  struct State;

private:
  std::shared_ptr<State> s_;
};

} // namespace td::plug
