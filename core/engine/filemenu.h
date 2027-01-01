// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk in the file manager's right-click menu: Send to <device>, Share by QR code, Share folder, and Explorer's Import and Capture
// from phone (linux/sendto.js, windows/{sendto,explorer,shellmenu}.js, shared/{menuitems,foldermenu,phonelinks}.js); and what a copy
// of TwinDesk that such an entry starts was started for.
#pragma once
#include "json.h"
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

namespace td::filemenu {

using Command = std::vector<std::string>;
struct Peer {
  std::string id, name; // id: with several devices
};
using Peers = std::vector<Peer>;

// ---- a command line ----

// --send-files [--send-to=<id>] <paths>: what's there of them; none: it isn't one, or nothing of it is there (then `ours`).
struct Sent {
  bool ours = false;
  std::string to; // "": the selected one; "qr": Share by QR code
  std::vector<std::string> paths;
};
Sent sent(const Command &argv, const Command &self); // self: what starts us, never something to send
struct Td { // --td share|import|capture <folder>
  std::string what, folder; // folder "": it isn't one
};
std::optional<Td> td(const Command &argv);
Json phoneLink(const Command &argv); // sms: and tel: → {kind, number, body}; null: none
std::string value(const Command &argv, const std::string &name); // of --name=…

// ---- settings.app.menu (menuitems.js) ----
Json clean(const Json &menu);
std::vector<std::string> names(const Json &menu);

// ---- the entries ----

class Linux {
public:
  struct Places {
    std::string data, config; // $XDG_DATA_HOME, $XDG_CONFIG_HOME, or the usual ones
    std::string path;         // $PATH
  };
  static Places places();
  Linux(Command launcher, Places p) : launcher_(std::move(launcher)), at_(std::move(p)) {}
  // Keep them as the paired computers are. Writes files: true, work() has to run, off the loop.
  bool want(const Peers &peers);
  std::string work(); // "", or why not

private:
  struct Entry {
    std::string id, name, label, exec;
    size_t n;
  };
  bool installed(const std::string &program) const;
  std::string script(const Entry &e) const;
  void send(const std::vector<Entry> &l) const;
  void share() const;
  void thunar(const std::vector<Entry> &l) const;
  const Command launcher_;
  const Places at_;
  std::mutex lock_, busy_;
  std::optional<Peers> wanted_;
  std::string key_;
  bool any_ = false, shared_ = false;
};

// Explorer's. All of it on the loop; reg.exe, PowerShell and the shell's links are the hooks'.
class Windows {
public:
  struct Hooks {
    std::function<std::string(const std::string &, const Json &vars)> t;
    std::function<const Json &()> items; // settings.app.menu
    std::function<void(Command, std::function<void(bool ok, const std::string &why)>)> run; // reg.exe with these
    std::function<void(const Json &, std::function<void(const Json &)>)> link; // {op: create|replace|read, path, o}
    std::function<void(Json args, std::function<void(const Json &)>)> package; // calls-register.ps1 → {ok} or {error}
    std::function<void(std::function<void(bool)>)> classicMenu; // is Windows 10's whole menu back on 11?
    std::function<void(const std::string &)> log;
    std::string exe, icon;       // what an entry starts; whose picture it has
    Command args;                // … with these first: not an installed copy
    std::string sendTo, temp, mark; // the Send to folder; for .reg files; what was registered last
    std::string root, msix, arch; // Windows 11's own menu; msix "": it can't be here
    bool preview = false;         // beside an installed TwinDesk, whose entries these are
  };
  explicit Windows(Hooks h) : h_(std::move(h)) {}
  void start();                     // Windows 11's menu, or the classic one
  void devices(const Peers &computers, const Peers &all); // the paired ones, on every push: Send to's, and Windows 11's menu's
  void apply();                     // a switch in General changed what the menu has
  void labels();                    // the language changed

  std::string classic() const; // the .reg file's text

private:
  void install(bool on);
  void put(const std::string &name, const char *type, const std::string &data);
  void drop(const std::string &name);
  void links(const Peers &l);
  void own();
  void registers(const Json &mark);
  void note(const Json &m) const;
  const Hooks h_;
  std::optional<Peers> peers_, sendTo_;
  std::map<std::string, std::optional<std::string>> written_;
  std::optional<bool> classic_;
  std::string key_; // the shortcuts made last
  bool linked_ = false, linking_ = false, waits_ = false, writing_ = false, queued_ = false;
  int files_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td::filemenu
