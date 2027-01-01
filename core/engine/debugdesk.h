// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Debug tab (shared/debug-start.js, debug-settings.js; docs/debug.md): the devices it asks, on the hub's bus; what the window sees of
// it (the Activity list, who's debugging this computer); pictures and logs that were asked for, kept beside that device's own in
// logs/peers; an update sent to another device in pieces and waited for; and the Local API's /v1/debug.
// The Android phones connected here are answered for here (shared/phone-debug.js), by this computer's rules.
#pragma once
#include "meshdebug.h"
#include <filesystem>

namespace td {

namespace debugging {
constexpr double kAnyMost = 60 * 60 * 1000; // Allow any command, at most from when it's set
Json normalize(const Json &d); // settings.mesh.debug: {allow, anyCommandUntil, verbose: {tags, until}}, always whole
} // namespace debugging

// Its log comes from TwinDesk there, its picture from adb; the rest a phone doesn't do.
class PhoneDebug {
public:
  struct Phone {
    std::string name, serial; // serial: while adb is up for it
    Json info, bridge; // phone.info; {state, message}
  };
  struct Hooks {
    std::function<std::optional<Phone>(const std::string &id)> phone; // an Android phone that's connected here
    std::function<Json(const std::string &id)> session; // {connected, transport, rtt}, or null
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<std::string()> self; // this computer's name
    // adb -s <serial> exec-out screencap -p: 15 s at most
    std::function<void(const std::string &serial, std::function<void(std::string png, std::string error)>)> screen;
  };
  PhoneDebug(Clock &clock, Hooks h);
  ~PhoneDebug();
  DebugTools *tools(const std::string &id); // null: no such phone here
  void message(const Json &m, const std::string &from); // phone.dbg.res

private:
  class Tools;
  struct Asked {
    std::string id;
    std::function<void(const Json &, const std::string &error)> done;
    int timer;
  };
  void ask(const std::string &id, Json m, std::function<void(const Json &, const std::string &error)> done);
  Clock &clock_;
  const Hooks on_;
  std::map<std::string, Asked> asked_;
  std::map<std::string, std::unique_ptr<Tools>> tools_;
};

class DebugDesk {
public:
  struct Hooks {
    MeshDebug::Hooks mesh; // but allowed, anyCommand, phone, served and asked, which are ours
    std::function<Json()> settings; // settings.mesh.debug
    std::function<Json::List()> peers; // hub.peers({indirect: true}): {id, name, os, state, rtt, via}
    std::function<std::string(const std::string &id)> called; // a session's displayName(); "": no session. mesh.name is ours too
    std::function<void()> changed; // the window's state
    std::function<Json()> verbose; // AppLog::verbose()
    std::function<Json()> diags; // the names of DebugLocal's diagnostics
    std::function<void(std::function<std::function<void()>()>)> away; // Disk::run
  };
  DebugDesk(Clock &clock, std::string self, std::filesystem::path logs, DebugTools &local, std::optional<PhoneDebug::Hooks> phones, Hooks h);
  ~DebugDesk();

  void message(const Json &m, const std::string &from); // dbg.*, phone.dbg.res
  void ask(const std::string &to, const std::string &op, const Json &args, std::function<void(Json)> done); // the window's. to: 'self' too
  Json next(const Json &o) const; // {allow: [ids]} | {any: true | false} -> the next settings.mesh.debug
  Json view() const; // for the window's state
  std::string nameOf(const std::string &id) const;
  // The Local API's: devices, ask {to, op, args}, update {to, path, force}, job {job}
  void api(const std::string &what, const Json &body, std::function<void(Json)> done);
  MeshDebug &mesh() { return *mesh_; }

private:
  struct Job;
  using J = std::shared_ptr<Job>;
  void note(const MeshDebug::Entry &e, bool in);
  std::string idOf(const std::string &to) const;
  Json debuggedBy() const;
  void devices(std::function<void(Json)> done);
  void update(const std::string &to, const std::string &file, bool force, std::function<void(Json)> done);
  void say(const J &j, const char *state);
  void failed(const J &j, const std::string &error);
  void send(const J &j);
  void piece(const J &j, double at, std::function<void()> then);
  void send(const J &j, double at, int tries, std::shared_ptr<std::string> b, std::function<void()> then);
  void install(const J &j);
  void back(const J &j);

  Clock &clock_;
  const std::string self_;
  const std::filesystem::path logs_;
  DebugTools &local_;
  const Hooks on_;
  std::unique_ptr<PhoneDebug> phones_;
  std::unique_ptr<MeshDebug> mesh_;
  std::deque<Json> activity_; // the last first
  std::vector<J> jobs_;
  const std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
