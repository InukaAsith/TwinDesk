// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Full KVM, the app's side, linux/fullkvm/manager.js and windows/fullkvm/manager.js: the Full KVM tab's state and its Off / Signed in / Always. On
// Linux install.sh carries them out as root through pkexec, on Windows twindesk-fullkvm.exe does (--setup asks for an administrator): one approval for
// each change. Biometric unlock's phones are added and removed the same way.
#pragma once
#include "unlockhost.h"
#include <optional>

namespace td {

class FullKvm {
public:
  struct Ran {
    int code = -1; // -1: it couldn't be started, or took too long
    std::string out, err;
  };
  using Answer = std::function<void(const std::string &why, const Json &)>; // why: today's thrown error
  struct Hooks {
    // Wants the bare command, without a shell; Linux's may need apps::kde::mayAsk around it. real() has it.
    std::function<void(const std::vector<std::string> &command, int ms, std::function<void(const Ran &)>)> run;
    std::function<std::optional<std::string>(const std::string &path)> read; // none: it isn't there
    std::function<std::string(const std::string &prefix)> folder;           // a new one of ours only, in the temporary files
    std::function<void(const std::string &folder)> wipe;
    std::function<std::string()> version; // the service's that's connected (SvcLink::version); "": none
    std::function<Json()> settings;       // Full KVM's: unlock, unlockAsk, unlockPhones, unlockComputers
    std::function<void(Json)> save;
    std::function<std::string()> passphrase; // Windows: identity.pass, unsealed
    std::function<Json()> displays;          // Windows: [{id, label, bounds, scaleFactor}]
    std::function<void(const std::string &)> log;
  };
  struct Options {
    bool windows = false;
    std::string program; // Linux: the service's (twindesk-fullkvmd); Windows: our own, the one the service lets in
    std::string machine; // Windows: what runs at the login screen (machine.cpp)
    std::string appImage;
    std::string app;     // the app's folder: linux/, windows/
    std::string script;  // Linux: install.sh of the native app
    std::string data;    // the person's settings folder
    std::string version; // ours
    std::string domain;  // Windows: USERDOMAIN
  };
  // unlock: on, asks, phones, computers, enroll, remove and wrap are filled in here.
  FullKvm(Clock &clock, Options o, Hooks h, UnlockHost::Hooks unlock);
  FullKvm(const FullKvm &) = delete;
  FullKvm &operator=(const FullKvm &) = delete;

  void op(const std::string &op, const Json &arg, const Json &arg2, Answer done); // the page's 'fullkvm' calls
  void state(std::function<void(const Json &)> done);
  void set(const std::string &mode, Answer done) { change(mode, false, std::move(done)); }
  UnlockHost &unlock() { return unlock_; }
  void enroll(const Json &key, UnlockHost::Done done);
  void remove(const std::string &key, UnlockHost::Done done);

  // Linux, System-wide: while seat0 is someone else's, the machine node or their TwinDesk is this computer, so ours ends, and starts again as it was
  // once the seat is ours. A shell outside us sees to it. again: how we were started, from the folder `from`.
  static std::string guard(int pid, unsigned uid, const std::string &from, const std::vector<std::string> &again);
  static std::vector<std::string> guardUnit(const std::string &systemdRun, int pid, const std::function<std::optional<std::string>(const std::string &)> &env, const std::string &script);
#ifndef _WIN32
  static void watch(Loop &loop, const std::vector<std::string> &again); // starts it, once, with the app
#endif
  static Hooks real(Loop &loop); // run, read, folder, wipe

private:
  bool there(const std::string &p) const { return h_.read(p).has_value(); }
  Json conf() const;
  bool declarative() const { return conf()["declarative"].is(true); }
  bool nixos() const { return declarative() || there("/etc/NIXOS"); }
  std::string mode() const; // Linux's
  std::string installed() const;
  Json update(const std::string &mode) const;
  void change(const std::string &mode, bool update, Answer done);
  void changeWindows(const std::string &mode, Answer done);
  void asRoot(std::vector<std::string> args, UnlockHost::Done done);
  void ended(std::string why, const Answer &done);
  std::string stage() const;
  std::string exe() const { return under({"windows", "fullkvm", "bin", "twindesk-fullkvm.exe"}); }
  std::string under(const std::vector<std::string> &parts) const;
  bool may(const char *name) const { return h_.settings()[name].is(true); }
  UnlockHost::Hooks filled(UnlockHost::Hooks h);

  const Options o_;
  const Hooks h_;
  std::string error_;
  std::function<bool()> linked_; // the service has the mouse and keyboard
  bool changing_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  struct End { bool &alive; ~End() { alive = false; } };
  UnlockHost unlock_;
  End end_{*alive_};
};

} // namespace td
