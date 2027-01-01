// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's Dock icon of each of the other computer's and the phone's apps that has windows here, and Add to Dock: a small bundle with
// its name and icon around mac-helper's macshare-dockstub (mac/dockstub.js, whose names and places these are). Files and tools on disk's
// threads. And what Finder, the Dock and Spotlight ask of us by macshare:// links.
#pragma once
#include "disk.h"
#include "json.h"
#include "program.h"
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <set>

namespace td::mac {

struct Opened { // macshare://…
  std::string what, value; // qr, send, share: a path, "" when it isn't one; files: `paths`; app: its id
  std::vector<std::string> paths;
};
Opened link(const std::string &url); // what "": not one of ours
bool services(const std::filesystem::path &home); // Finder's Quick Actions put there; true: written now. On a thread

class Dock {
public:
  using Tool = std::function<bool(const std::vector<std::string> &command, std::string *out)>; // waited for
  struct Options {
    std::filesystem::path stub, home;
    Tool tool; // empty: as it is
    std::function<void(const std::string &)> log;
  };
  struct App { std::string id, name, icon; }; // icon: a data: URL
  using Said = std::function<void(const std::string &what, int n)>; // activate, focus (which window), quit
  struct Icon { App app; std::vector<std::string> titles; Said said; };

  Dock(Loop &loop, Options o);
  ~Dock();
  Dock(const Dock &) = delete;
  void show(const std::string &group, std::map<std::string, Icon> icons); // all of that group, by a key each
  void add(App app, std::function<void(bool)> done); // Add to Dock
  void sweep();
  void finder(); // services(), on its thread

  // Waited for, on a thread.
  struct Files {
    Options o;
    std::filesystem::path kept, temporary;
    explicit Files(Options options);
    std::string bundle(const App &a, bool keep) const; // its program; "": it can't be
    bool dock(const App &a) const;
    int sweep(const std::set<std::string> &live) const;
    void drop(const std::string &dir) const;
    std::set<std::string> docked() const;
  };
  static std::string url(const std::string &dir);
  static std::set<std::string> paths(const std::string &persistent); // what `defaults` says the Dock keeps

private:
  struct Stub;
  void start(const std::shared_ptr<Stub> &s, const std::string &exe);
  void left(const std::string &dir);
  Loop &loop_;
  std::shared_ptr<Files> files_;
  std::map<std::string, std::map<std::string, std::shared_ptr<Stub>>> stubs_;
  std::map<std::string, int> live_; // bundle -> its icons that run
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  Disk disk_; // last: waited for first
};

} // namespace td::mac
