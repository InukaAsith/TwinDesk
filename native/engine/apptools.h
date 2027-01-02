// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What asks the system's own tools in TwinDesk without Node.js: the network folders (smb.h), the terminals over SSH (terminals.h) and
// TwinDesk for iPhone signed with the person's Apple ID (iossign.h). Each with one device or several.
#pragma once
#include "apppart.h"
#include "cliprules.h"
#include "iossign.h"
#include "phoneterm.h"
#include "smb.h"
#include "terminals.h"
#include <mutex>
#include <set>

namespace td {

class AppTools {
public:
  struct Hooks {
    std::string id, name; // this computer's
    bool several = false;
    std::function<int()> window; // ours, for a dialog
    std::function<std::vector<AppPeer>()> peers; // connected
    std::function<std::optional<AppPeer>(const std::string &id)> peer;
    std::function<std::string()> selected; // the one the pages show; one at a time: the one connected
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<void(const std::string &why, std::function<void()> then, std::function<void()> failed)> wifi; // once it isn't on Bluetooth
    std::function<void(const std::string &why)> noWifi;
    std::function<std::string(const std::string &key, const Json &vars)> t;
    // iPhones.
    std::function<Json()> phones; // over Bluetooth
    std::function<void(const std::string &id)> invite;
    std::function<std::vector<std::string>()> cabled; // the serials our app answers on
    // Several.
    std::function<Json()> known, asks;
    std::function<void(const std::string &id, bool yes)> answer;
    std::function<std::vector<clip::PoolPeer>()> pool;
  };
  AppTools(AppPart part, Hooks h);
  ~AppTools();
  AppTools(const AppTools &) = delete;
  AppTools &operator=(const AppTools &) = delete;

  void welcome(const std::string &id);
  void closed(const std::string &id);
  void transport(const std::string &id);
  void selected(const std::string &id);
  void forgot(const std::string &id);
  bool noted(const Json &m); // the shell's {e: note, id, what}: one of these was clicked
  bool message(const Json &m, const std::string &from); // true: it was for this
  void files(); // settings.files changed
  void terminal(bool there = true); // settings.terminal, or a pair

  bool call(const std::string &name, const Json &args, std::function<void(const Json &)> done); // the page's; false: not for this
  Json smb() const { return smb_->view(); }
  Json terminals() const; // state.terminal; shells: this computer's terminal on the phones
  void adbShell(const std::string &adb, const std::string &serial, const std::string &name, std::function<void(const Json &)> done); // in a window of the system's terminal app
  Json mesh() const { return terms_->mesh(); }
  Json signing() { return sign_ ? sign_->sign().view() : Json(); }
  bool foldersHold() const { return smb_->holdsWifi(); }
  // TwinDesk Web's: the shared folder on its page and in a phone's Files app.
  Json share() const;
  Json access(const std::string &host);
  void share(bool on) { smb_->setShareOn(on); }
  void choose(const std::string &folder) { smb_->chooseFolder(folder); }

private:
  void hold(); // the iPhone the signing is with: one at a time
  void pick(const char *title, std::function<void(const std::string &)> then);
  const AppPart p_;
  const Hooks h_;
  std::mutex safeLock_; // smbDisk_'s threads use it
  std::unique_ptr<Safe> safe_;
  Disk smbDisk_, disk_; // smbDisk_: the Keychain may ask the person
  std::unique_ptr<Smb> smb_;
  std::unique_ptr<Terminals> terms_;
  std::unique_ptr<PhoneTerm> shells_;
  std::string os_, user_;
  bool sshd_ = false; // an SSH server answers here
  std::unique_ptr<IosSignHost> sign_; // none: it's off in General › Modules
  std::string held_;
  std::set<int> notes_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
