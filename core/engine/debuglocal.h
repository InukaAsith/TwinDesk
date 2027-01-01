// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's debug tools (shared/debuglocal.js, docs/debug.md), for its own Debug tab and for the devices let in there:
//   hello, status    who this is; a snapshot of all that tells why a link or a crossing failed, from the parts the app registers
//   files, read      the logs, and the Full KVM service's
//   verbose          Debug › Verbose log
//   shot             a display as a PNG
//   diag             one of the fixed diagnostics: programs of the system with fixed arguments, no shell; what isn't there is left out
//   run              any command, as this user (only while Allow any command is on: meshdebug checks)
//   put, update      an installer in pieces from another device, checked by its SHA-256 and installed as the app's own updater does
//   restart          TwinDesk
// Programs and files are waited for away from the loop. engine/test/debuglocal.js holds it against the JavaScript.
#pragma once
#include "applog.h"
#include "meshdebug.h"
#include "program.h"

namespace td {

class DebugLocal final : public DebugTools {
public:
  static std::vector<std::string> screenTool(const std::string &file); // Wayland: what's installed that puts a picture of every display there; empty: nothing
  struct Peer { std::string id, name, address; int port = 0; };
  struct System {
    std::string platform; // "linux", "win32", "darwin"
    std::string version, exe;
    std::filesystem::path data; // the settings folder
    std::filesystem::path scripts; // Windows: windows/scripts
    std::filesystem::path root; // tests: where /var/log is
    std::string pid, ppid; // empty: ours
    bool wayland = false;
    std::function<std::string()> name, edition; // 'fullkvm' | 'standard'
    std::function<std::vector<Peer>()> peers;
    std::function<void(const Json &)> saveVerbose; // {tags, until}: it outlives a restart
    std::function<Json()> updates; // settings.updates
    std::function<void()> relaunch;
    std::function<void(std::function<std::function<void()>()>)> away; // Disk::run
    // These may be missing.
    std::function<void(int display, DebugDone done)> shot; // a display's picture where no tool takes it: {display, displays, width, height, names}
    std::function<void(std::function<void(std::vector<DebugFile>)>)> serviceFiles; // the Full KVM service's logs, through it
    std::function<void(const std::string &file, double from, double len, DebugDone)> serviceRead;
    std::function<void(std::function<void(Json state, std::string error)>)> fullkvm; // only in that edition
    // The app's updater: missing where it can't update itself.
    std::function<void(std::function<void(std::string kind)>)> updateKind; // "mac", "win", "appimage", "deb", "" when it can't
    std::function<bool(const std::string &file)> updateFits;
    std::function<void(const std::string &file, int quitMs, std::function<void(std::string error)>)> install;
  };
  using Part = std::function<void(std::function<void(Json)> done)>;

  DebugLocal(Loop &loop, AppLog &log, System s);
  ~DebugLocal() override;

  Json::List names() const; // of the diagnostics
  void part(std::string name, Part fn) { parts_.emplace_back(std::move(name), std::move(fn)); } // of status
  void part(std::string name, std::function<Json()> fn) { part(std::move(name), Part([fn = std::move(fn)](const std::function<void(Json)> &done) { done(fn()); })); }

  void hello(DebugDone done) override;
  void files(std::function<void(std::vector<DebugFile>, std::string)> done) override;
  void read(const std::string &file, double from, double len, DebugDone done) override;
  void act(const std::string &op, const Json &args, std::string bin, DebugDone done) override;
  bool granted(const std::string &op, const Json &args) override;

private:
  struct Diag;
  struct Step;
  struct Running;
  struct Put;
  using Said = std::function<void(const std::string &out)>;
  using Ran = std::function<void(Json code, std::string out)>;
  static const std::vector<Diag> &all();
  const std::vector<Step> *steps(const Diag &d) const;
  void updateInfo(std::function<void(Json)> done);
  void status(DebugDone done);
  void more(std::shared_ptr<Json> all, size_t k, DebugDone done);
  Json process() const;
  void shot(const Json &args, DebugDone done);
  void tool(DebugDone done);
  void diag(const Json &args, DebugDone done);
  void next(const std::shared_ptr<Running> &r);
  void step(const Step &s, const std::shared_ptr<Running> &r, Said done);
  void program(std::vector<std::string> command, Said done);
  void exec(const std::vector<std::string> &command, int ms, Ran done);
  void syslog(double hours, Said done);
  void reach(const std::string &host, int port, Said done);
  void run(const Json &args, DebugDone done);
  void put(const Json &args, std::string bin, DebugDone done);
  void letGo();
  void update(const Json &args, DebugDone done);
  std::filesystem::path updateDir() const { return s_.data / "mesh-update"; }

  Loop &loop_;
  AppLog &log_;
  const System s_;
  const int64_t began_;
  std::vector<std::pair<std::string, Part>> parts_;
  std::map<int, std::unique_ptr<Program>> programs_;
  int next_ = 0, idle_ = 0, restart_ = 0;
  std::shared_ptr<Put> put_; // the file being received
  std::pair<std::string, int64_t> received_; // whole, and when
  const std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
