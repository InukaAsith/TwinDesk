// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Full KVM on Linux (docs/full-kvm.md), linux/fullkvm/service.js: the system service, as root, from systemd. It runs the helper's uinput backend, so the
// mesh's mouse and keyboard work on the lock screen, in polkit dialogs and, System-wide, at the login screen, and hands it to one client over
// /run/twindesk/kvm.sock: the TwinDesk of who's signed in on seat0 (the socket is theirs, mode 0600), or at the login screen the machine node, started
// here as the unprivileged `twindesk` account. The socket carries the helper's own JSON lines, for the mouse-and-keyboard commands only: this root
// process never reads a file or runs anything for its client, and has no network of its own. One helper per connection: a client that goes leaves
// nothing captured, grabbed or held.
#pragma once
#include "program.h"
#include "stream.h"
#include "unlockservice.h"
#include <sys/types.h>

namespace td {

class KvmService {
public:
  struct Options {
    std::string conf = "/etc/twindesk/fullkvm.json", run = "/run/twindesk", unlock = "/etc/twindesk/unlock", machine = "/var/lib/twindesk", account = "twindesk";
    std::string app;     // the folder with linux-helper/ and linux/package.json
    std::string path;    // what the helper and the machine node get as PATH
    std::vector<std::string> node; // the machine node's program
  };
  using Owner = UnlockService::Owner;
  KvmService(Loop &loop, Options o);
  ~KvmService();
  KvmService(const KvmService &) = delete;
  KvmService &operator=(const KvmService &) = delete;

  bool start(); // false: no socket
  void again(); // SIGHUP: the configuration has changed
  void stop();

private:
  struct Server;  // a listening socket, root's only
  struct Process; // one we started
  struct Client {
    std::unique_ptr<Stream> sock;
    std::shared_ptr<Process> helper;
    std::string got;
  };
  struct Asking {
    std::unique_ptr<Stream> sock;
    std::shared_ptr<UnlockService::Pam> pam;
    std::string got;
  };
  void seat();
  void apply(bool changed);
  void accept(int fd);
  void pam(int fd);
  void took(const std::shared_ptr<Client> &c, const std::string &d);
  void drop();
  void startNode();
  void stopNode();
  bool say(const Json &m);
  void run(std::vector<std::string> command, std::function<void(const std::string &)> done); // "": it failed
  void log(const std::string &s);
  void out(const std::string &s); // stdout, and kept for Debug › Logs
  Json piece(const Json &m) const;
  std::string mode() const;

  Loop &loop_;
  const Options o_;
  const std::string sock_, unlockSock_, version_;
  std::string mode_, kept_;
  uint64_t end_ = 0; // bytes written since the start
  Owner owner_;
  long uid_ = -1;
  bool looking_ = false;
  std::unique_ptr<Server> server_, unlockServer_;
  std::shared_ptr<Client> client_;
  std::shared_ptr<Process> node_;
  std::map<int, std::unique_ptr<Program>> programs_;
  std::map<int, std::shared_ptr<Asking>> asking_;
  int next_ = 0, seatTimer_ = 0, nodeTimer_ = 0;
  UnlockService unlock_;
};

} // namespace td
