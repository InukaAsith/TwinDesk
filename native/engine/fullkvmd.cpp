// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Full KVM service on Linux (kvmservice.h), as root from systemd: twindesk-fullkvmd [<the app's folder>]
#include "kvmservice.h"
#include <csignal>
#include <filesystem>
#include <iostream>
#include <sys/signalfd.h>
#include <unistd.h>

using namespace td;

int main(int argc, char **argv) {
  if (getuid() != 0) return std::cerr << "the Full KVM service runs as root\n", 1;
  const auto env = [](const char *name, const std::string &other) {
    const char *v = getenv(name);
    return v && *v ? std::string(v) : other;
  };
  KvmService::Options o;
  std::error_code e;
  const auto here = std::filesystem::read_symlink("/proc/self/exe", e).parent_path();
  o.app = argc > 1 ? argv[1] : here.parent_path().parent_path().string(); // <app>/native/engine/ or <app>/linux/fullkvm/
  o.conf = env("TWINDESK_FULLKVM_CONF", o.conf), o.run = env("TWINDESK_FULLKVM_RUN", o.run), o.unlock = env("TWINDESK_UNLOCK_DIR", o.unlock);
  o.path = env("TWINDESK_FULLKVM_PATH", ""), o.path += (o.path.empty() ? "" : ":") + std::string("/usr/sbin:/usr/bin:/sbin:/bin"); // the NixOS module's unit sets it
  o.node = {(here / "twindesk-machine").string()};
  sigset_t told;
  sigemptyset(&told);
  for (const int s : {SIGTERM, SIGINT, SIGHUP}) sigaddset(&told, s);
  sigprocmask(SIG_BLOCK, &told, nullptr); // before the loop: every thread keeps it
  signal(SIGPIPE, SIG_IGN);
  const int fd = signalfd(-1, &told, SFD_CLOEXEC | SFD_NONBLOCK);
  Loop loop;
  KvmService service(loop, std::move(o));
  loop.watch(fd, false, [&](bool, bool) {
    signalfd_siginfo s;
    while (read(fd, &s, sizeof s) == ssize_t(sizeof s)) s.ssi_signo == SIGHUP ? service.again() : (service.stop(), loop.stop());
  });
  if (!service.start()) return 1;
  loop.run();
  loop.unwatch(fd);
  return 0;
}
