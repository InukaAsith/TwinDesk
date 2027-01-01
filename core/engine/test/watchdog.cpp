// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A program that gets stuck for good: started again by its watchdog, and again; the third time only ended. With no argument it's the
// one that looks on.
#include "../watchdog.h"
#include <csignal>
#include <fstream>
#include <iostream>
#include <sys/wait.h>
#include <unistd.h>

using namespace td;
namespace fs = std::filesystem;

static int stuck(const char *self, const fs::path &dir) {
  const std::string from = Watchdog::cameFrom();
  std::ofstream(dir / "starts", std::ios::app) << getpid() << (from.empty() ? " first\n" : " again\n");
  Loop loop;
  AppLog log(dir, AppLog::Options{});
  if (!from.empty()) log.say(from);
  Watchdog::Options o;
  o.beat = 50, o.warn = 300, o.limit = 1000, o.pause = 700, o.command = {self, "stuck", dir.string()};
  Watchdog dog(loop, log, o);
  loop.after(300, [] { usleep(500 * 1000); }); // held up, and back
  loop.after(1200, [] { for (;;) pause(); });
  loop.run();
  return 0;
}

int main(int argc, char **argv) {
  if (argc > 2) return stuck(argv[0], argv[2]);
  char name[] = "/tmp/watchdog-XXXXXX";
  const fs::path dir = mkdtemp(name);
  const std::string self = fs::absolute(argv[0]).string();
  const pid_t first = fork();
  if (!first) return execl(self.c_str(), self.c_str(), "stuck", dir.c_str(), nullptr), 1;
  int status = 0;
  waitpid(first, &status, 0);
  std::vector<pid_t> all;
  std::vector<std::string> how;
  const auto look = [&] {
    all.clear(), how.clear();
    std::ifstream f(dir / "starts");
    pid_t p;
    for (std::string w; f >> p >> w;) all.push_back(p), how.push_back(w);
  };
  for (int k = 0; k < 200; k++) { // until three have come and gone
    look();
    if (all.size() >= 3 && ::kill(all.back(), 0) != 0) break;
    usleep(100 * 1000);
  }
  usleep(1500 * 1000), look(); // and no fourth
  std::ifstream f(dir / "TwinDesk.log"), c(dir / "crash.log");
  const std::string said((std::istreambuf_iterator<char>(f)), {}), crash((std::istreambuf_iterator<char>(c)), {});
  bool ok = WIFSIGNALED(status) && WTERMSIG(status) == SIGKILL && how == std::vector<std::string>{"first", "again", "again"};
  for (const pid_t p : all) if (::kill(p, 0) == 0) ok = false, ::kill(p, SIGKILL);
  size_t times = 0;
  for (size_t at = 0; (at = crash.find("stuck", at)) != crash.npos; at++) times++;
  ok = ok && times >= 3 && said.find("held up") != said.npos;
  std::cout << (ok ? "watchdog: ok, held up once, stuck three times, started again twice\n" : "FAIL watchdog\n");
  if (!ok) for (const auto &h : how) std::cout << h << "\n";
  if (!ok) std::cout << said << "\n--\n" << crash << "\n";
  fs::remove_all(dir);
  return !ok;
}
