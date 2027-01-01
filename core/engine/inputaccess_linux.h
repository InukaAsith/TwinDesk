// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Input access on Wayland (#144), linux/system.js: the helper reads /dev/input/event* (to see the mouse cross an edge and the hotkey; it grabs the
// devices only while this computer drives the other) and writes /dev/uinput. Both belong to the `input` group. That group is given to the helper
// alone, never to the user: Fix installs a copy of it, setgid `input`, in /usr/local/libexec/twindesk/<uid> (on NixOS the module's
// security.wrappers), and /dev/uinput goes to the `input` group. Other programs the user runs can't read the keyboard. The copy is the user's own
// and only they can run it (mode 2510): other accounts on the computer can't use it to read the keyboard. Its owner can't open it up either: a chmod
// or a write by someone outside `input` drops the setgid bit. Remove undoes everything Fix (or an older Fix, which added the user to `input`, or
// left a copy any account could run in /usr/local/libexec/twindesk) did. engine/test/inputaccess.js holds it against today's.
#pragma once
#ifdef __linux__
#include "firewall.h"
#include <map>

namespace td {

class InputAccess {
public:
  struct Session {
    std::string type; // x11, wayland, unknown
    bool wsl = false;
    std::string desktop;
  };
  struct Kinds {
    std::vector<std::string> keyboards, pointers; // /dev/input/eventN
  };
  struct State {
    // scoped: through its copy. stale: that is from another version, or an older Fix's. group: this user can (every program they run reads the keyboard)
    bool uinput = false, read = false, scoped = false, stale = false, group = false;
    bool missing() const { return !uinput || stale; } // of the helper: Setup asks (#499)
    Json view() const { return Json{{"uinput", uinput}, {"read", read}, {"scoped", scoped}, {"stale", stale}, {"group", group}}; }
  };
  // bin: where our helpers are. run: runner(loop). root: tests, before every other path.
  InputAccess(Firewall::Run run, std::string bin, std::string root = "") : run_(std::move(run)), bin_(std::move(bin)), root_(std::move(root)) {}
  ~InputAccess() { *alive_ = false; }

  Session session() const;
  static Kinds kinds(const std::string &devices); // /proc/bus/input/devices
  State state();
  std::string helper(const std::string &bundled); // what to run for it
  std::string blocker(); // "" or why the helper can't run in this session
  std::string note(); // "" or the log's line for a copy from another version

  using Done = std::function<void(const std::string &why)>; // "": done
  void fix(Done done); // works at once (no logging out)
  void leave(Done done); // this user out of the group, where an older Fix put them. Counts from the next login
  void remove(Done done);

private:
  bool nixos() const;
  bool setgid(const std::string &p) const;
  int64_t gid() const; // the input group's; -1: none
  const std::string &digest(const std::string &p);
  std::string mine() const; // Fix's copies, this user's
  void asRoot(const std::string &script, const std::vector<std::string> &args, Done done);

  const Firewall::Run run_;
  const std::string bin_, root_;
  std::map<std::string, std::pair<std::string, std::string>> digests_; // path → when and how big it was, and its hash then
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
#endif
