// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Sharing › TwinDesk Drive and Shared folders: shared/{drive-host,drive-folders,drive-wake,folders-host}.js. Drive's own folder and up to ten shared
// ones, each its own engine (drive.h) and a link (drivelink.h) to every device it's shared with. With Drive off and no folder shared nothing runs.
// The same for one device and for several; engine/test/drive.js has three computers, C++ and today's in every mix.
#pragma once
#include "drivelink.h"

namespace td {

namespace folders { // drive-folders.js
constexpr size_t kMost = 10;
bool isId(const Json &id);
std::string safeName(const std::string &name);
Json cleanDevices(const Json &d); // "all" or ids
Json cleanPhones(const Json &l);
Json clean(const Json &list);
std::string pathOf(const Json &folder, const std::string &home);
Json forDevice(const Json &drive, const std::string &id, const std::string &home); // [{name, path}]: what a phone that only browses sees
} // namespace folders

class DriveHost {
public:
  struct Device {
    std::string id, name, os;
    std::optional<bool> connected;
  };
  struct Hooks {
    std::string me, name, home, data; // home: the person's folder; data: the app's, for the indexes
    std::function<Json()> settings; // settings.drive
    std::function<void(const Json &)> save; // … changed
    std::function<void(const std::string &path, std::function<void(const std::string &why)>)> trash; // Drive::Hooks::trash
    // The devices with a session. One device: its id, whatever it's called.
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<std::optional<FilesSession>(const std::string &id)> session;
    std::function<std::string(const std::string &id)> peerName; // "": no name
    std::function<bool(const std::string &id)> computer; // not a phone
    std::function<std::vector<std::string>()> connected;
    std::function<void()> push = [] {};
    std::function<void(const std::string &)> log = [](const std::string &) {};
    // Shared folders' card.
    std::function<std::vector<Device>()> devices = [] { return std::vector<Device>(); }; // all it can be shared with, there or not
    std::function<void()> phones = [] {}; // what they browse changed (foldershare.h, host())
    std::function<void(std::function<void(const std::string &)>)> pick; // a folder; "": none
    std::function<void()> show = [] {}; // our window
    std::function<void(const std::string &)> open = [](const std::string &) {};
    bool watch = true;
    int gapMs = 100, stableMs = 15000, heldMs = 5000;
    std::string platform;
  };
  DriveHost(Loop &loop, Disk &disk, Net &net, Hooks h);
  ~DriveHost();
  DriveHost(const DriveHost &) = delete;
  DriveHost &operator=(const DriveHost &) = delete;

  void message(const std::string &from, const Json &m); // drive.*, phone.info
  void up(const std::string &id);
  void down(const std::string &id);
  void moved(const std::string &id); // to another way
  bool request(const HttpServer::AskedPtr &a); // our server's; false: not ours
  void reload(); // the settings were changed by somebody else

  // What the page asks: driveOn(bool), driveFolder(path), folder*. false: not ours. ("driveOn", "driveFolder" and so on, as today's action names go)
  bool action(const std::string &name, const Json &a);
  void setOn(bool on);
  void setFolder(const std::string &path); // "": the usual one
  void setDevices(const std::string &folder, const Json &devices);
  void setPath(const std::string &folder, const std::string &path);
  void ask(const std::string &dir); // Share folder in the file manager: the sheet
  std::string folder() const { return pathOf(""); }
  Json view() const; // state.drive
  Json foldersView() const; // state.folders

private:
  struct Unit {
    std::shared_ptr<Drive> drive;
    std::string error;
    std::map<std::string, std::unique_ptr<DriveLink>> links; // by device
    std::map<std::string, std::shared_ptr<DriveLink::Memory>> memories;
  };
  Json cfg() const;
  const Json *def(const Json &c, const std::string &f) const;
  std::string pathOf(const std::string &f) const;
  void keep(Json c);
  bool wanted() const;
  bool syncs(const std::string &id) const;
  bool can(const std::string &f, const std::string &id) const;
  bool isPhone(const std::string &id) const;
  DriveLink *open(const std::string &f, const std::string &id);
  void close(const std::string &f, const std::string &id);
  void settle();
  void tell(const std::string &id);
  void tellAll();
  void startUnit(const std::string &f);
  void stopUnit(const std::string &f);
  void run(); // what has to run runs, the rest stops
  std::string add(const std::string &id, const std::string &name, const std::string &path, const Json &devices);
  void remove(const std::string &id);
  Json one(const std::string &f) const;
  void heard(const std::string &from, const Json &m);
  void phoneInfo(const std::string &from, const Json &m);

  Loop &loop_;
  Disk &disk_;
  Net &net_;
  const Hooks h_;
  bool running_ = false;
  std::map<std::string, std::unique_ptr<Unit>> units_; // by folder, "": Drive's own
  std::map<std::string, std::vector<std::pair<std::string, std::string>>> theirs_; // device -> the folders it shares with us: id, name
  std::set<std::string> phones_; // heard speaking Drive
  Json sheet_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
