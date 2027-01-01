// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// KDE's bridge and helpers as programs: linux/kde/{bridge,component}.py and kde-capture, unchanged.
#ifdef __linux__
#include "kdemoves.h"
#include "js.h"
#include "jstext.h"
#include "loop.h"
#include "program.h"
#include <cerrno>
#include <csignal>
#include <cstring>
#include <fcntl.h>
#include <fstream>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

namespace td::apps::kde {
namespace {

constexpr size_t kLine = 1 << 20; // a window with its menus is far less

void shut(int &fd) {
  if (fd >= 0) ::close(fd);
  fd = -1;
}

// Told and saying a line each, as spawn() with readline. It lives until its program has ended, also when nobody holds it.
class Pipe final : public KdeMoves::Bridge, public std::enable_shared_from_this<Pipe> {
public:
  Pipe(Loop &loop, KdeMoves::Line said, KdeMoves::Line closed) : loop_(loop), said_(std::move(said)), closed_(std::move(closed)) {}
  ~Pipe() override {
    drop(in_, waiting_), drop(out_, out_ >= 0), drop(err_, err_ >= 0);
    reap(loop_, pid_, 0);
  }

  void start(const std::vector<std::string> &command) {
    int in[2] = {-1, -1}, out[2] = {-1, -1}, err[2] = {-1, -1}, why = 0;
    // A socket for its stdin: writing to one that has ended is an error there, not a signal here.
    if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, in) || pipe2(out, O_CLOEXEC) || pipe2(err, O_CLOEXEC)) why = errno;
    else {
      posix_spawn_file_actions_t to;
      posix_spawn_file_actions_init(&to);
      posix_spawn_file_actions_adddup2(&to, in[0], 0), posix_spawn_file_actions_adddup2(&to, out[1], 1), posix_spawn_file_actions_adddup2(&to, err[1], 2);
      std::vector<char *> argv;
      for (const auto &a : command) argv.push_back(const_cast<char *>(a.c_str()));
      argv.push_back(nullptr);
      why = posix_spawnp(&pid_, argv[0], &to, nullptr, argv.data(), environ);
      posix_spawn_file_actions_destroy(&to);
    }
    shut(in[0]), shut(out[1]), shut(err[1]);
    const auto me = shared_from_this();
    if (why) {
      pid_ = -1;
      shut(in[1]), shut(out[0]), shut(err[0]);
      return loop_.post([me, text = command[0] + ": " + strerror(why)] { me->over(text); });
    }
    in_ = in[1], out_ = out[0], err_ = err[0];
    for (const int fd : {in_, out_, err_}) fcntl(fd, F_SETFL, O_NONBLOCK);
    loop_.watch(out_, false, [me](bool, bool) { me->read(me->out_); }); // these keep it
    loop_.watch(err_, false, [me](bool, bool) { me->read(me->err_); });
  }

  void say(const std::string &line) override {
    if (in_ < 0 || ending_) return;
    rest_ += line + "\n";
    if (!waiting_) write();
  }
  void end() override {
    ending_ = true;
    if (!waiting_) shut(in_);
  }
  void kill() override { if (pid_ > 0) ::kill(pid_, SIGTERM); }

private:
  void drop(int &fd, bool watched) {
    if (watched) loop_.unwatch(fd);
    shut(fd);
  }
  void write() {
    while (in_ >= 0 && !rest_.empty()) {
      const ssize_t n = send(in_, rest_.data(), rest_.size(), MSG_NOSIGNAL);
      if (n > 0) { rest_.erase(0, size_t(n)); continue; }
      if (errno == EINTR) continue;
      if (errno == EAGAIN) {
        if (!waiting_) {
          waiting_ = true;
          loop_.watch(in_, true, [me = std::weak_ptr<Pipe>(shared_from_this())](bool, bool) { if (const auto p = me.lock()) p->write(); });
          loop_.want(in_, false, true);
        }
        return;
      }
      rest_.clear(); // it's gone: its stdout says so
    }
    if (std::exchange(waiting_, false)) loop_.unwatch(in_);
    if (ending_) shut(in_);
  }
  void read(int &fd) {
    const auto keep = shared_from_this();
    char b[16384];
    const ssize_t n = ::read(fd, b, sizeof b);
    if (n < 0 && (errno == EAGAIN || errno == EINTR)) return;
    if (n > 0 && &fd == &err_) {
      why_.append(b, size_t(n));
      if (why_.size() > 500) why_.erase(0, why_.size() - 500);
      return;
    }
    if (n > 0) {
      got_.append(b, size_t(n));
      for (size_t e; (e = got_.find('\n')) != std::string::npos;) {
        const std::string line = got_.substr(0, e);
        got_.erase(0, e + 1);
        said_(line);
      }
      if (got_.size() > kLine) kill(), got_.clear();
      return;
    }
    drop(fd, true);
    if (out_ < 0 && err_ < 0) over(why_);
  }
  void over(const std::string &why) {
    if (std::exchange(over_, true)) return;
    closed_(js::utf8(why));
  }
  static void reap(Loop &loop, pid_t pid, int tries) { // never waited for
    if (pid <= 0) return;
    const pid_t r = waitpid(pid, nullptr, WNOHANG);
    if (r == pid || (r < 0 && errno != EINTR)) return;
    if (tries == 100) ::kill(pid, SIGKILL);
    loop.after(20, [&loop, pid, tries] { reap(loop, pid, tries + 1); });
  }

  Loop &loop_;
  const KdeMoves::Line said_, closed_;
  pid_t pid_ = -1;
  int in_ = -1, out_ = -1, err_ = -1;
  bool waiting_ = false, ending_ = false, over_ = false;
  std::string got_, why_, rest_;
};

// Run once; the Program goes when it has answered.
void once(Loop &loop, std::vector<std::string> command, int ms, std::function<void(const Program::Result &)> done) {
  const auto p = std::make_shared<std::unique_ptr<Program>>();
  Program::Options o;
  o.ms = ms;
  *p = std::make_unique<Program>(loop, command, o, [&loop, p, done](const Program::Result &r) {
    loop.post([p] { p->reset(); });
    done(r);
  });
}

bool held() { // started without the right to gain any (Deepin's launcher): shared/pkexec.js
  std::ifstream f("/proc/self/status");
  for (std::string l; std::getline(f, l);) if (l.rfind("NoNewPrivs:", 0) == 0) return l.find('1', 11) != std::string::npos;
  return false;
}
} // namespace

std::shared_ptr<KdeMoves::Bridge> piped(Loop &loop, const std::vector<std::string> &command, KdeMoves::Line said, KdeMoves::Line closed) {
  const auto p = std::make_shared<Pipe>(loop, std::move(said), std::move(closed));
  p->start(command);
  return p;
}
std::shared_ptr<KdeMoves::Bridge> bridge(Loop &loop, const std::string &folder, KdeMoves::Line said, KdeMoves::Line closed) {
  return piped(loop, {"/usr/bin/python3", "-u", folder + "/bridge.py"}, std::move(said), std::move(closed));
}

std::vector<std::string> mayAsk(const std::vector<std::string> &command) {
  if (command[0].substr(command[0].rfind('/') + 1) != "pkexec" || !held()) return command;
  for (const char *by : {"/usr/bin/systemd-run", "/bin/systemd-run", "/run/current-system/sw/bin/systemd-run"}) if (access(by, F_OK) == 0) {
    std::vector<std::string> c{by, "--user", "--wait", "--pipe", "--collect", "--quiet", "--"};
    c.insert(c.end(), command.begin(), command.end());
    return c;
  }
  return command;
}

void check(Loop &loop, const std::string &binary, std::function<void(const std::string &, const std::string &)> done) {
  once(loop, {binary, "--check"}, 1000, [binary, done](const Program::Result &r) {
    done(r.code == 0 ? "" : r.err.empty() ? "Command failed: " + binary + " --check" : r.err, r.out);
  });
}

void component(Loop &loop, const std::string &folder, const std::string &action, std::function<void(const std::string &, const Json &)> done) {
  Json ask = Json::List{};
  for (const std::string &a : mayAsk({"/usr/bin/pkexec"})) ask.push(a);
  // Built against this system, also when an AppImage started the app.
  std::vector<std::string> c{"/usr/bin/env"};
  for (const char *k : {"LD_LIBRARY_PATH", "QT_PLUGIN_PATH", "QML2_IMPORT_PATH", "CMAKE_PREFIX_PATH", "PKG_CONFIG_PATH", "PYTHONPATH", "PYTHONHOME"}) c.push_back("-u"), c.push_back(k);
  for (const std::string &a : {std::string("PATH=/usr/bin:/bin"), std::string("/usr/bin/python3"), std::string("-E"), std::string("-s"), std::string("-B"), folder + "/component.py", action, ask.text()}) c.push_back(a);
  once(loop, c, action == "check" ? 15000 : 600000, [done](const Program::Result &r) {
    Json info;
    if (r.code != 0) return done(r.err.empty() ? "Command failed" : r.err, Json());
    if (!Json::parse(js::trim(r.out), info) || info.kind() != Json::Object) return done("component.py: not understood", Json());
    done("", info);
  });
}

} // namespace td::apps::kde
#endif
