// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux's clipboard, as linux/wlclip.js chooses it. On a Wayland desktop with the data-control protocol (Hyprland, Sway,
// other wlroots ones) it's wl-clipboard (wl-paste, wl-copy). KDE keeps that protocol for its own programs: there texts go
// through Klipper, pictures through X11, whose clipboard KWin hands on. Everywhere else X11's.
#include "apart.h"
#include "board_linux.h"
#include "js.h"
#include "opener.h"
#include <cerrno>
#include <csignal>
#include <cstring>
#include <fcntl.h>
#include <list>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

namespace td {
namespace {

constexpr int kAnswer = 2000, kProbe = 1500; // ms
constexpr size_t kMost = 16 * 1024 * 1024, kArg = 120 * 1024; // of an answer; of one argument (Linux takes 128 KB)

std::string env(const char *n) {
  const char *v = getenv(n);
  return v ? v : "";
}
bool onPath(const char *name) {
  const std::string all = env("PATH");
  for (size_t at = 0; at <= all.size();) {
    const size_t e = std::min(all.find(':', at), all.size());
    if (access((all.substr(at, e - at) + "/" + name).c_str(), X_OK) == 0) return true;
    at = e + 1;
  }
  return false;
}
bool desktop(const char *name) { return strcasestr(env("XDG_CURRENT_DESKTOP").c_str(), name) != nullptr; }
bool wayland() { return !env("WAYLAND_DISPLAY").empty() && !desktop("gnome"); } // GNOME has no data-control
bool installed() { return onPath("wl-paste") && onPath("wl-copy"); }

// The small programs asked. None is waited for longer than it may take.
class Programs {
public:
  using Answer = std::function<void(std::optional<std::string>)>;
  explicit Programs(Loop &l) : loop_(l) {}
  ~Programs() {
    for (One &o : all_) {
      close(o);
      loop_.cancel(o.timer), loop_.cancel(o.late);
      if (o.ours) kill(o.pid, SIGKILL), waitpid(o.pid, nullptr, 0);
      else waitpid(o.pid, nullptr, WNOHANG); // wl-copy: it goes on handing out what was copied
    }
  }

  // What it says, if it ends well and in time.
  void ask(const std::vector<std::string> &command, Answer fn) {
    int fds[2];
    if (pipe2(fds, O_CLOEXEC)) return fn({});
    const pid_t pid = start(command, -1, fds[1]);
    ::close(fds[1]);
    if (pid < 0) return ::close(fds[0]), fn({});
    const auto o = all_.insert(all_.end(), One{});
    o->pid = pid, o->fd = fds[0], o->fn = std::move(fn);
    fcntl(o->fd, F_SETFL, O_NONBLOCK);
    loop_.watch(o->fd, false, [this, o](bool, bool) { read(o); });
    o->late = loop_.after(kAnswer, [this, o] { o->late = 0, fail(o); });
  }
  // Hands it `data`, and lets it be. Why it didn't start; "": it did.
  std::string give(const std::vector<std::string> &command, std::string data) {
    int fds[2];
    if (pipe2(fds, O_CLOEXEC)) return strerror(errno);
    const pid_t pid = start(command, fds[0], -1);
    ::close(fds[0]);
    if (pid < 0) return ::close(fds[1]), strerror(int(-pid));
    const auto o = all_.insert(all_.end(), One{});
    o->pid = pid, o->fd = fds[1], o->ours = false, o->data = std::move(data);
    fcntl(o->fd, F_SETFL, O_NONBLOCK);
    loop_.watch(o->fd, true, [this, o](bool, bool) { write(o); });
    loop_.want(o->fd, false, true);
    write(o);
    return "";
  }
  // Is it still running after `ms`? It's ended then.
  void lasts(const std::vector<std::string> &command, int ms, std::function<void(bool)> fn) {
    const pid_t pid = start(command, -1, -1);
    if (pid < 0) return fn(false);
    const auto o = all_.insert(all_.end(), One{});
    o->pid = pid, o->fn = [fn](const std::optional<std::string> &s) { fn(!s); };
    o->late = loop_.after(ms, [this, o] { o->late = 0, fail(o); });
    o->any = true, reap(o);
  }

private:
  struct One {
    pid_t pid = -1;
    int fd = -1, timer = 0, late = 0;
    bool ours = true; // it's ended with us
    bool any = false; // however it ends
    std::string data;
    size_t at = 0;
    Answer fn;
  };
  using It = std::list<One>::iterator;

  static pid_t start(const std::vector<std::string> &command, int in, int out) { // under 0: why not
    posix_spawn_file_actions_t to;
    posix_spawnattr_t how;
    posix_spawn_file_actions_init(&to), posix_spawnattr_init(&how);
    if (in < 0) posix_spawn_file_actions_addopen(&to, 0, "/dev/null", O_RDONLY, 0);
    else posix_spawn_file_actions_adddup2(&to, in, 0);
    if (out < 0) posix_spawn_file_actions_addopen(&to, 1, "/dev/null", O_WRONLY, 0);
    else posix_spawn_file_actions_adddup2(&to, out, 1);
    posix_spawn_file_actions_addopen(&to, 2, "/dev/null", O_WRONLY, 0);
    sigset_t pipes, none;
    sigemptyset(&pipes), sigaddset(&pipes, SIGPIPE), sigemptyset(&none);
    posix_spawnattr_setsigdefault(&how, &pipes), posix_spawnattr_setsigmask(&how, &none); // the loop ignores it; they mustn't
    posix_spawnattr_setflags(&how, POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK);
    std::vector<char *> argv;
    for (const auto &a : command) argv.push_back(const_cast<char *>(a.c_str()));
    argv.push_back(nullptr);
    pid_t pid = -1;
    const int e = posix_spawnp(&pid, argv[0], &to, &how, argv.data(), environ);
    posix_spawn_file_actions_destroy(&to), posix_spawnattr_destroy(&how);
    return e ? -e : pid;
  }
  void close(One &o) {
    if (o.fd < 0) return;
    loop_.unwatch(o.fd);
    ::close(std::exchange(o.fd, -1));
  }
  void read(It o) {
    char b[65536];
    for (;;) {
      const ssize_t n = ::read(o->fd, b, sizeof b);
      if (n < 0 && errno == EINTR) continue;
      if (n < 0 && errno == EAGAIN) return;
      if (n <= 0) return close(*o), reap(o);
      if (o->data.size() + size_t(n) > kMost) return fail(o);
      o->data.append(b, size_t(n));
    }
  }
  void write(It o) {
    while (o->at < o->data.size()) {
      const ssize_t n = ::write(o->fd, o->data.data() + o->at, o->data.size() - o->at);
      if (n < 0 && errno == EINTR) continue;
      if (n < 0 && errno == EAGAIN) return;
      if (n <= 0) break; // it's gone
      o->at += size_t(n);
    }
    close(*o), o->data.clear(), reap(o);
  }
  void reap(It o) {
    int how = 0;
    const pid_t r = waitpid(o->pid, &how, WNOHANG);
    if (r == 0 || (r < 0 && errno == EINTR)) {
      o->timer = loop_.after(o->ours ? 5 : 100, [this, o] { o->timer = 0, reap(o); });
      return;
    }
    if (o->any || (r > 0 && WIFEXITED(how) && !WEXITSTATUS(how))) done(o, std::move(o->data));
    else done(o, {});
  }
  void fail(It o) {
    kill(o->pid, SIGKILL), waitpid(o->pid, nullptr, 0);
    done(o, {});
  }
  void done(It o, std::optional<std::string> s) {
    close(*o);
    loop_.cancel(o->timer), loop_.cancel(o->late);
    const Answer fn = std::move(o->fn);
    all_.erase(o);
    if (fn) fn(std::move(s));
  }

  Loop &loop_;
  std::list<One> all_;
};

class WlBoard final : public Board {
public:
  WlBoard(Loop &l, Programs &p, Apart::Log log) : programs_(p), log_(std::move(log)), opener_(l) {}

  void text(std::function<void(std::optional<std::string>)> fn) override {
    paste({"--no-newline", "--type", "text"}, [fn](const std::string &s) { fn(js::utf8(s)); });
  }
  void formats(std::function<void(std::vector<std::string>)> fn) override {
    paste({"--list-types"}, [fn](const std::string &s) {
      std::vector<std::string> l;
      for (size_t at = 0; at < s.size();) {
        const size_t e = std::min(s.find('\n', at), s.size());
        const size_t a = s.find_first_not_of(" \t\r", at), z = s.find_last_not_of(" \t\r", e ? e - 1 : 0);
        if (a < e) l.push_back(s.substr(a, z - a + 1));
        at = e + 1;
      }
      fn(std::move(l));
    });
  }
  void info(std::function<void(Info)> fn) override { // KeePassXC and others mark a password with KDE's hint (shared/eclip.js)
    typed("x-kde-passwordManagerHint", [fn](const std::string &s) { fn({strcasestr(s.c_str(), "secret") != nullptr, false}); });
  }
  void picture(std::function<void(Look)> fn) override {
    typed("image/png", [this, fn](std::string s) { opener_.open(std::make_shared<const std::string>(std::move(s)), true, fn); });
  }
  void putText(const std::string &s, std::function<void(bool)> fn) override { copy("text/plain;charset=utf-8", s, fn); }
  void putPicture(Look p, std::function<void(bool)> fn) override { p && !p->png.empty() ? copy("image/png", p->png, fn) : fn(false); }
  void putFiles(const std::string &s, std::function<void(bool)> fn) override { copy("text/uri-list", s, fn); }
  void decode(Bytes png, std::function<void(Look)> fn) override { opener_.open(std::move(png), false, fn); }

private:
  void paste(std::vector<std::string> args, std::function<void(std::string)> fn) { // an empty clipboard: it ends badly
    args.insert(args.begin(), "wl-paste");
    programs_.ask(args, [fn = std::move(fn)](std::optional<std::string> s) { fn(s ? std::move(*s) : ""); });
  }
  void typed(const std::string &type, std::function<void(std::string)> fn) {
    formats([this, type, fn = std::move(fn)](const std::vector<std::string> &l) {
      if (std::find(l.begin(), l.end(), type) == l.end()) return fn("");
      paste({"--type", type}, fn);
    });
  }
  void copy(const std::string &type, const std::string &s, const std::function<void(bool)> &fn) {
    const std::string why = programs_.give({"wl-copy", "--type", type}, s);
    if (!why.empty()) log_("[clip] wl-copy: " + why);
    fn(why.empty());
  }

  Programs &programs_;
  Apart::Log log_;
  Opener opener_;
};

// KDE: texts through Klipper, the rest through X11.
class KlipperBoard final : public Board {
public:
  KlipperBoard(Programs &p, std::string qdbus, std::unique_ptr<Board> x, Apart::Log log) : programs_(p), qdbus_(std::move(qdbus)), x_(std::move(x)), log_(std::move(log)) {}

  static void call(Programs &p, const std::string &qdbus, std::vector<std::string> what, Programs::Answer fn) {
    std::vector<std::string> l = {qdbus, "org.kde.klipper", "/klipper"};
    l.insert(l.end(), std::make_move_iterator(what.begin()), std::make_move_iterator(what.end()));
    p.ask(l, std::move(fn));
  }

  void text(std::function<void(std::optional<std::string>)> fn) override {
    call(programs_, qdbus_, {"getClipboardContents"}, [fn](std::optional<std::string> s) {
      if (s && !s->empty() && s->back() == '\n') s->pop_back(); // qdbus ends what it prints with one
      fn(s ? js::utf8(*s) : "");
    });
  }
  void putText(const std::string &s, std::function<void(bool)> fn) override {
    if (s.size() > kArg) return x_->putText(s, std::move(fn));
    const auto no = [this, fn](const char *why) { log_(std::string("[clip] Klipper: ") + why), fn(false); };
    if (s.find('\0') != std::string::npos) return no("a text with a zero in it"); // an argument can't have one
    call(programs_, qdbus_, {"setClipboardContents", s}, [fn, no](const std::optional<std::string> &r) { r ? fn(true) : no("no answer"); });
  }
  void formats(std::function<void(std::vector<std::string>)> fn) override { x_->formats(std::move(fn)); }
  void info(std::function<void(Info)> fn) override { x_->info(std::move(fn)); }
  void picture(std::function<void(Look)> fn) override { x_->picture(std::move(fn)); }
  void putPicture(Look p, std::function<void(bool)> fn) override { x_->putPicture(std::move(p), std::move(fn)); }
  void putFiles(const std::string &s, std::function<void(bool)> fn) override { x_->putFiles(s, std::move(fn)); }
  void decode(Bytes png, std::function<void(Look)> fn) override { x_->decode(std::move(png), std::move(fn)); }

private:
  Programs &programs_;
  const std::string qdbus_;
  std::unique_ptr<Board> x_;
  Apart::Log log_;
};

// Without data-control every wl-paste would open a window to get the focus (#478). wl-paste --watch refuses to start
// in just that case, so that's asked first, and what comes meanwhile waits.
class ProbedBoard final : public Board {
public:
  ProbedBoard(Loop &l, Apart::Log log) : programs_(l) {
    programs_.lasts({"wl-paste", "--watch", "true"}, kProbe, [this, &l, log](bool yes) {
      if (yes) return chosen(std::make_unique<WlBoard>(l, programs_, log));
      const auto x = [this, &l, log] {
        log("[clip] wl-paste has no data-control here (it would pop up a window for every read): X11’s clipboard is used, so copies made in other apps may not be seen (#478)");
        chosen(x11Board(l));
      };
      const std::string qdbus = onPath("qdbus6") ? "qdbus6" : onPath("qdbus") ? "qdbus" : "";
      if (!desktop("kde") || qdbus.empty()) return x();
      KlipperBoard::call(programs_, qdbus, {"getClipboardContents"}, [this, &l, log, qdbus, x](const std::optional<std::string> &s) {
        if (!s) return x();
        log("[clip] wl-paste has no data-control here (KDE keeps it for its own apps): texts go through Klipper, pictures through X11 (Xwayland)");
        chosen(std::make_unique<KlipperBoard>(programs_, qdbus, x11Board(l), log));
      });
    });
  }

  void text(std::function<void(std::optional<std::string>)> fn) override { to([=] { to_->text(fn); }); }
  void formats(std::function<void(std::vector<std::string>)> fn) override { to([=] { to_->formats(fn); }); }
  void info(std::function<void(Info)> fn) override { to([=] { to_->info(fn); }); }
  void picture(std::function<void(Look)> fn) override { to([=] { to_->picture(fn); }); }
  void putText(const std::string &s, std::function<void(bool)> fn) override { to([=] { to_->putText(s, fn); }); }
  void putPicture(Look p, std::function<void(bool)> fn) override { to([=] { to_->putPicture(p, fn); }); }
  void putFiles(const std::string &s, std::function<void(bool)> fn) override { to([=] { to_->putFiles(s, fn); }); }
  void decode(Bytes png, std::function<void(Look)> fn) override { to([=] { to_->decode(png, fn); }); }

private:
  template <class F> void to(F f) { to_ ? f() : later_.push_back(std::move(f)); }
  void chosen(std::unique_ptr<Board> b) {
    to_ = std::move(b);
    for (const auto &f : std::exchange(later_, {})) f();
  }

  std::unique_ptr<Board> to_;
  std::vector<std::function<void()>> later_;
  Programs programs_; // gone first: nothing it would tell comes any more
};

} // namespace

bool wlClipboardMissing() { return wayland() && !installed(); }

std::unique_ptr<Board> systemBoard(Loop &loop, std::function<void(const Clip::Copy &)> copied, std::function<void(std::string)> log) {
  return std::make_unique<Apart>(loop, std::move(copied), std::move(log), [](Loop &l, const Apart::Copied &, const Apart::Log &said) -> std::unique_ptr<Board> {
    if (wayland() && installed()) return std::make_unique<ProbedBoard>(l, said);
    return x11Board(l);
  });
}

} // namespace td
