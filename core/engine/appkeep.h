// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Manage apps (shared/ui/ui-sysapps.js): the phone's preinstalled apps with their names and icons, which TwinDesk on the phone says
// (AppNames.kt), and a copy of an app on this computer before it's removed. The copy is the app itself, all its .apk files; what it
// kept on the phone stays there, as Remove leaves it (sysapps.h).
#pragma once
#include "adb.h"
#include "disk.h"

namespace td {

namespace appkeep {
std::vector<std::string> paths(const std::string &out); // `pm path`'s: the .apk files
Json names(const std::string &out); // AppNames.kt's: {pkg: {name, icon}}
std::string folderFor(const std::string &phone); // a folder's name out of the phone's
} // namespace appkeep

class AppKeep {
public:
  using Done = std::function<void(Json)>;
  struct Hooks {
    std::function<std::string()> serial, phone; // the selected phone's, only while ready; its name
    std::function<void(adb::Args, int ms, Adb::Done)> run;
    std::function<std::string()> documents;
  };
  AppKeep(Loop &loop, Hooks h) : h_(std::move(h)), disk_(loop) {}
  AppKeep(const AppKeep &) = delete;
  AppKeep &operator=(const AppKeep &) = delete;

  void names(Done);                                        // {ok, names}
  void kept(Done);                                         // {ok, backups: {pkg: at}}
  void backup(const std::string &pkg, Done);               // {ok, error?}
  void install(const std::string &pkg, Done);              // from the copy
  std::string folder() const;                              // this phone's

private:
  struct Job;
  void pull(const std::shared_ptr<Job> &j);
  Adb::Done safe(std::function<void(const Adb::Result &)> fn);
  const Hooks h_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  Disk disk_; // last: it waits for what's being written
};

} // namespace td
