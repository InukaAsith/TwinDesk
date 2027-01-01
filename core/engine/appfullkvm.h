// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Full KVM in TwinDesk without Node.js, as {linux,windows}/{,mesh/}main.js attach their fullkvm/manager.js: the page's calls, what devices that may
// unlock say, and the service, which the crossing's helper talks to on its own thread (fullkvmhelper.h). Only in the Full KVM edition.
#pragma once
#include "apppart.h"
#include "fullkvm.h"
#include "fullkvmhelper.h"
#include "kvminput.h"
#include "meshdebug.h"

namespace td {

class AppFullKvm {
public:
  struct Hooks {
    bool several = false;
    std::string version;                      // ours
    std::vector<std::string> again;           // Linux: how we're started again
    std::function<std::string()> name;        // this computer's
    std::function<std::vector<AppPeer>()> peers; // everybody connected
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<bool(const std::string &id)> may; // with several devices: a computer this one accepted for Unlock
    std::function<bool(const std::string &address)> relay; // one our own relay brought in
    std::function<std::string()> passphrase;  // Windows: the certificate's
    std::function<KvmInput &()> kvm;
  };
  AppFullKvm(AppPart part, Hooks h);
  AppFullKvm(const AppFullKvm &) = delete;
  AppFullKvm &operator=(const AppFullKvm &) = delete;

  // For KvmInput::Options: on input's thread. The crossing ends before this does.
  std::function<std::unique_ptr<Helper>(Loop &, Helper::Options)> helper();
  void call(const Json &args, FullKvm::Answer done) { tab_->op(args.at(0).s(), args.at(1), args.at(2), std::move(done)); } // the page's 'fullkvm'
  void state(std::function<void(const Json &)> done) { tab_->state(std::move(done)); }
  void changed() { tab_->unlock().changed(); } // who may unlock here
  bool message(const Json &m, const std::string &from);
  void welcome(const std::string &id) { tab_->unlock().welcome(id); }
  void closed(const std::string &id) { tab_->unlock().closed(id); }
  void service(const std::string &event, const Json &m) { tab_->unlock().service(event, m); } // the crossing's helper's events
  bool connected() const { return on_; }
  // Debug's: the service's logs, in pieces of 128 KB as it answers them.
  void logs(std::function<void(std::vector<DebugFile>)> done);
  void log(const std::string &name, double from, double len, DebugDone done);

private:
  void piece(const std::string &file, double pos, double len, std::shared_ptr<std::string> got, DebugDone done);
  void ask(const std::string &cmd, Json args, int ms, std::function<void(const std::string &, const Json &)> done);
  void came(bool on, const std::string &version);
  const AppPart p_;
  const Hooks h_;
  bool on_ = false;     // the service has the mouse and keyboard
  std::string version_; // its own
  std::unique_ptr<FullKvm> tab_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
