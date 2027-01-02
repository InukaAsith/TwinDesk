// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Terminal: a shell on the other computer and from it here, with SSH and no passwords. {windows,linux}/{terminal,sshd}.js, mac/terminal.js,
// mac/ssh-client.js, shared/{sshconfig,term-names,term-mesh}.js, and shared/papps-mesh.js for one of each a device.
// The programs and files are the system's own (ssh-keygen, sshd, ~/.ssh), read and written away from the loop and one after the other.
// engine/test/terminals.js holds it against today's.
#pragma once
#include "cliprules.h"
#include "firewall.h"
#include <map>
#include <set>

namespace td {

namespace ssh {
inline constexpr const char *kAlias = "twindesk";
std::string aliasFor(const std::string &name, const std::string &id); // twindesk-<its name>
struct Host {
  std::string address, user, identityFile, knownHostsFile;
  int port = 22;
};
// Our `Host <alias>` in <home>/.ssh/config, or without host none; the rest of the file stays as it is. Says "", or what went wrong.
std::string setHost(const std::string &home, const Host *host, const std::string &alias = kAlias);
std::string knownHosts(const std::vector<std::string> &keys, const std::string &alias); // under it, and under `twindesk`
std::string nickname(const std::string &s); // as it's kept: letters, digits, spaces, dots and dashes, at most 30
bool answers(int port, int ms); // something does, on this computer; waits for it
} // namespace ssh

// How a command is shown in a window of this system's own terminal app: the commands to try, best first. None: there's no terminal app.
std::vector<std::vector<std::string>> terminalWays(const std::string &os, const std::string &title, const std::vector<std::string> &command);

struct TermSystem {
  std::string os; // "win32", "linux", "darwin"
  std::string home, data, host, user; // data: the settings folder; host: this computer's name, user: who's signed in
  std::string root = "/"; // where etc/ssh is; Windows' folders come from its environment
  int port = 22; // the Mac's Remote Login
  std::function<void(std::function<std::function<void()>()>)> away; // Disk::run
  Firewall::Run run; // runner(loop)
  std::function<bool(const std::vector<std::string> &command)> alone; // Program::alone
  ps::Run ps; // Windows: ps::real(loop)
  std::string scripts;
  std::function<ps::Portable()> portable;
  static void who(TermSystem &s); // home, host and user of this process
};

class TermThere;
class TermHere;
class TermNames;

class Terminals {
public:
  struct Peer {
    std::string name, os, address;
    bool ble = false, host = false; // host: it came to us
  };
  struct Hooks {
    std::string id, name; // this computer's
    bool several = false;
    std::function<const Json &()> settings; // whole
    std::function<void(const char *section, const Json &)> keep; // some of a section, or a new one: kept as it is, saved
    std::function<void()> push;
    std::function<void(const std::string &)> log;
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<std::optional<Peer>(const std::string &id)> peer; // while it's connected
    std::function<std::string()> selected; // the one the pages show; one at a time: the one connected
    // Several.
    std::function<std::vector<std::string>()> connected;
    std::function<bool(const std::string &id, bool out)> may; // its pair's Terminal: out, it may open one here; in, we may there
    std::function<Json()> asks; // PairSyncMesh::asks
    std::function<void(const std::string &id, bool yes)> answer;
    std::function<Json()> peers; // MeshHub::peers(true): [{id, name, os, connected}]
    std::function<std::vector<clip::PoolPeer>()> pool; // the computers the nicknames go to
  };
  Terminals(Clock &clock, TermSystem sys, Hooks h);
  ~Terminals();
  Terminals(const Terminals &) = delete;
  Terminals &operator=(const Terminals &) = delete;

  void welcome(const std::string &id);
  void transport(const std::string &id); // it's on another way now: Wi-Fi, Bluetooth
  void closed(const std::string &id);
  void selected(const std::string &id);
  bool message(const Json &m, const std::string &from); // true: it was for this
  void apply(bool there = true); // the switches or a pair changed. there: also ours to open one there (the Mac looks at them apart)
  void forget(const std::string &id); // unpaired: it may not log in any more
  bool act(const std::string &name, const Json &args, std::function<void(Json)> done); // the page's; false: not for this
  Json view() const; // state.terminal
  Json mesh() const; // state.termMesh; null with one device at a time

  struct Way; // what all of it is given

private:
  TermThere *there(const std::string &id) const;
  TermThere *shown() const;
  void renamed(const std::vector<std::string> &ids);
  std::shared_ptr<Way> way_;
  std::unique_ptr<TermHere> here_;
  std::unique_ptr<TermNames> names_;
  std::vector<std::pair<std::string, std::unique_ptr<TermThere>>> there_; // one at a time: a single one, named ""
};

} // namespace td
