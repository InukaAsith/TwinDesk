// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "kvmservice.h"
#include "js.h"
#include "jstext.h"
#include "places.h"
#include <algorithm>
#include <cmath>
#include <csignal>
#include <cstring>
#include <dirent.h>
#include <fcntl.h>
#include <filesystem>
#include <grp.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

namespace td {
namespace {

namespace fs = std::filesystem;
constexpr int kSeatMs = 1000;
constexpr size_t kLine = 256 * 1024, kKept = 1024 * 1024, kPiece = 128 * 1024;

// The helper's mouse-and-keyboard commands (linux-helper/src/main.c, its uinput branch).
bool allowed(const std::string &cmd) {
  static const std::set<std::string> l{"ping", "keepalive", "kvmConfig", "screens", "capture", "place", "armReturn", "inject", "pen", "touch", "releaseAll", "watchRelease", "moveTo", "info",
    "dragCross"}; // a file drag the user's helper caught on its strip (linux-helper/src/wlstrip.c)
  return l.count(cmd) > 0;
}
std::vector<std::string> split(const std::string &s, char by) {
  std::vector<std::string> o{""};
  for (const char c : s) {
    if (c == by) o.emplace_back();
    else o.back() += c;
  }
  return o;
}
bool there(const std::string &p) {
  std::error_code e;
  return fs::exists(p, e);
}
// name ↔ uid, from /etc/passwd
UnlockService::Account account(const std::string &key, bool byName) {
  for (const std::string &l : split(places::read("/etc/passwd"), '\n')) {
    const auto f = split(l, ':');
    if (f.size() > 3 && (f[0] == key || (!byName && f[2] == key))) return f;
  }
  return {};
}
bool number(const std::string &s) { return !s.empty() && s.size() < 10 && s.find_first_not_of("0123456789") == s.npos; }

} // namespace

struct KvmService::Server {
  Loop &loop;
  int fd = -1;
  Server(Loop &l) : loop(l) {}
  ~Server() { if (fd >= 0) loop.unwatch(fd), ::close(fd); }
  // Born 0600 and root's: nobody connects before it's given to its owner.
  bool open(const std::string &path, std::function<void(int)> came) {
    ::unlink(path.c_str());
    sockaddr_un a{};
    a.sun_family = AF_UNIX;
    if (path.size() >= sizeof a.sun_path) return errno = ENAMETOOLONG, false;
    memcpy(a.sun_path, path.data(), path.size());
    fd = ::socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0);
    const mode_t old = ::umask(0177);
    const bool ok = fd >= 0 && ::bind(fd, reinterpret_cast<sockaddr *>(&a), sizeof a) == 0 && ::listen(fd, 16) == 0;
    ::umask(old);
    if (!ok) return false;
    loop.watch(fd, false, [this, came = std::move(came)](bool, bool) {
      const int c = ::accept4(fd, nullptr, nullptr, SOCK_CLOEXEC | SOCK_NONBLOCK);
      if (c >= 0) came(c);
    });
    return true;
  }
};

struct KvmService::Process : std::enable_shared_from_this<Process> {
  Loop &loop;
  pid_t pid = -1;
  std::unique_ptr<Stream> in, out, err;
  std::function<void(int)> gone;
  int kill = 0, open = 0;
  bool over = false, told = false;
  explicit Process(Loop &l) : loop(l) {}
  ~Process() {
    loop.cancel(kill);
    if (over || pid <= 0) return;
    if (told) ::waitpid(pid, nullptr, WNOHANG); // the service ends meanwhile: it lets go of the keys and ends by itself
    else ::kill(pid, SIGKILL), ::waitpid(pid, nullptr, 0);
  }
  struct As {
    uid_t uid = 0;
    gid_t gid = 0;
    std::string folder;
  };
  bool start(const std::vector<std::string> &command, const std::vector<std::string> &env, const As *as, bool talks, std::function<void(const std::string &)> said, std::function<void(const std::string &)> erred) {
    int i[2] = {-1, -1}, o[2] = {-1, -1}, e[2] = {-1, -1};
    if ((talks && ::pipe2(i, O_CLOEXEC) != 0) || ::pipe2(o, O_CLOEXEC) != 0 || ::pipe2(e, O_CLOEXEC) != 0) return false;
    std::vector<char *> argv, envp;
    for (const auto &x : command) argv.push_back(const_cast<char *>(x.c_str()));
    for (const auto &x : env) envp.push_back(const_cast<char *>(x.c_str()));
    argv.push_back(nullptr), envp.push_back(nullptr);
    pid = ::fork();
    if (pid == 0) { // only what may be done between fork and exec
      const int none = talks ? i[0] : ::open("/dev/null", O_RDONLY);
      ::dup2(none, 0), ::dup2(o[1], 1), ::dup2(e[1], 2);
      ::signal(SIGPIPE, SIG_DFL);
      sigset_t clear;
      ::sigemptyset(&clear), ::sigprocmask(SIG_SETMASK, &clear, nullptr);
      if (as && (::setgroups(0, nullptr) != 0 || ::setgid(as->gid) != 0 || ::setuid(as->uid) != 0 || ::chdir(as->folder.c_str()) != 0)) ::_exit(126);
      ::execve(argv[0], argv.data(), envp.data());
      ::_exit(127);
    }
    for (const int fd : {i[0], o[1], e[1]}) if (fd >= 0) ::close(fd);
    if (pid < 0) {
      for (const int fd : {i[1], o[0], e[0]}) if (fd >= 0) ::close(fd);
      return false;
    }
    if (talks) in = std::make_unique<Stream>(loop, i[1], Stream::Options{false}, nullptr, [](int) {});
    open = 2;
    const auto ends = [this](int) { if (--open == 0) reap(0); };
    out = std::make_unique<Stream>(loop, o[0], Stream::Options{}, std::move(said), ends);
    err = std::make_unique<Stream>(loop, e[0], Stream::Options{}, std::move(erred), ends);
    return true;
  }
  void reap(int tries) { // it has closed its pipes: it has ended, or is about to
    int status = 0;
    if (::waitpid(pid, &status, WNOHANG) == pid) {
      over = true;
      const auto me = shared_from_this();
      if (const auto fn = std::exchange(gone, nullptr)) fn(WIFEXITED(status) ? WEXITSTATUS(status) : -1);
      return;
    }
    loop.after(std::min(200, 2 + tries * 5), [weak = weak_from_this(), tries] { if (const auto me = weak.lock()) if (!me->over) me->reap(tries + 1); });
  }
  void end(int signal, int ms) { // told to end; made to, if it hasn't by then
    told = true, in.reset();
    if (signal && !over) ::kill(pid, signal);
    kill = loop.after(ms, [me = shared_from_this()] {
      me->kill = 0;
      if (!me->over) ::kill(me->pid, SIGKILL), me->loop.after(500, [me] {}); // its end is still told
    });
  }
};

KvmService::KvmService(Loop &loop, Options o)
    : loop_(loop), o_(std::move(o)), sock_(o_.run + "/kvm.sock"), unlockSock_(o_.run + "/unlock.sock"),
      version_([&] { // the one it was started with, also after a package upgrade replaces the files
        Json p;
        return Json::parse(places::read(o_.app + "/linux/package.json"), p) ? p["version"].s() : "";
      }()),
      unlock_(loop, [this] {
        UnlockService::Hooks h;
        h.owner = [this] { return owner_; };
        h.client = [this](const Json &m) { return say(m); };
        h.passwd = [this](const std::string &key, std::function<void(const UnlockService::Account &)> done) {
          const auto a = account(key, false);
          if (!a.empty()) return loop_.post([a, done = std::move(done)] { done(a); });
          run({"getent", "passwd", key}, [done = std::move(done)](const std::string &out) {
            const std::string l = js::trim(out);
            done(l.empty() ? UnlockService::Account{} : split(l.substr(0, l.find('\n')), ':'));
          });
        };
        h.locked = [this](const std::string &session, std::function<void(bool)> done) {
          if (session.empty()) return loop_.post([done = std::move(done)] { done(false); });
          run({"loginctl", "show-session", session, "-p", "LockedHint", "--value"}, [done = std::move(done)](const std::string &s) { done(js::trim(s) == "yes"); });
        };
        h.unlock = [this](const std::string &session, std::function<void()> done) { run({"loginctl", "unlock-session", session}, [done = std::move(done)](const std::string &) { done(); }); };
        h.pam = [this] { return there(unlockSock_); };
        h.read = [this](const std::string &name) { return places::read(o_.unlock + "/" + name); };
        h.files = [this] {
          std::vector<std::string> l;
          std::error_code e;
          for (fs::directory_iterator i(o_.unlock, e), end; !e && i != end; i.increment(e)) l.push_back(i->path().filename().string());
          std::sort(l.begin(), l.end());
          return l;
        };
        h.log = [this](const std::string &s) { log(s); };
        return h;
      }()) {
  mode_ = mode();
}
KvmService::~KvmService() {
  loop_.cancel(seatTimer_), loop_.cancel(nodeTimer_);
}

void KvmService::out(const std::string &s) {
  kept_ += s, end_ += s.size();
  if (kept_.size() > kKept) kept_.erase(0, kept_.size() - kKept);
  for (size_t at = 0; at < s.size();) {
    const ssize_t n = ::write(1, s.data() + at, s.size() - at);
    if (n <= 0 && errno != EINTR) break;
    if (n > 0) at += size_t(n);
  }
}
void KvmService::log(const std::string &s) { out("[fullkvm] " + s + "\n"); }
// The journal is root's, so the person's app asks for its own output here, which reads nothing from the disk. Offsets count from the start; what's
// older than what's kept is gone.
Json KvmService::piece(const Json &m) const {
  const uint64_t start = end_ - kept_.size();
  double from = m["from"].kind() == Json::Number ? m["from"].num() : js::number(m["from"]);
  if (!std::isfinite(from) || from < double(start) || from > double(end_)) from = double(start);
  const uint64_t at = uint64_t(from);
  double len = js::number(m["len"]);
  if (!len) len = double(kPiece);
  len = std::max(0.0, std::min({double(kPiece), len, double(end_ - at)}));
  Json o{std::initializer_list<std::pair<std::string, Json>>{}};
  if (m.has("id")) o.set("id", m["id"]);
  o.set("ok", true), o.set("size", double(end_)), o.set("from", double(at)), o.set("data", js::base64(kept_.substr(size_t(at - start), size_t(len))));
  return o;
}
std::string KvmService::mode() const {
  Json c;
  return Json::parse(places::read(o_.conf), c) && c["mode"].is("system") ? "system" : "simple";
}
void KvmService::run(std::vector<std::string> command, std::function<void(const std::string &)> done) {
  const int id = ++next_;
  Program::Options o;
  o.ms = 3000;
  programs_[id] = std::make_unique<Program>(loop_, command, o, [this, id, done = std::move(done)](const Program::Result &r) {
    loop_.post([this, id] { programs_.erase(id); });
    done(r.code == 0 ? r.out : "");
  });
}

bool KvmService::start() {
  std::error_code e;
  fs::create_directories(o_.run, e);
  server_ = std::make_unique<Server>(loop_);
  if (!server_->open(sock_, [this](int fd) { accept(fd); })) return log(std::string("socket: ") + strerror(errno)), false;
  log("listening on " + sock_ + " (" + mode_ + ")");
  unlockServer_ = std::make_unique<Server>(loop_); // root's only: the greeter's and the lock screen's PAM run as root
  if (!unlockServer_->open(unlockSock_, [this](int fd) { pam(fd); })) log(std::string("unlock socket: ") + strerror(errno));
  seat();
  return true;
}
void KvmService::again() {
  mode_ = mode();
  log("mode " + mode_);
  apply(true);
}
void KvmService::stop() {
  drop();
  const auto node = node_;
  stopNode();
  if (node && !node->over) { // it hands over by itself; not left behind
    for (int k = 0; k < 20 && ::waitpid(node->pid, nullptr, WNOHANG) == 0; k++) ::usleep(20000);
    node->over = true;
  }
  ::unlink(sock_.c_str()), ::unlink(unlockSock_.c_str());
}

// Who seat0 belongs to now: signed in (the lock screen too, it is their session), the login screen, or nobody.
void KvmService::seat() {
  loop_.cancel(seatTimer_);
  seatTimer_ = loop_.after(kSeatMs, [this] { seat(); });
  if (looking_) return;
  looking_ = true;
  const auto is = [this](Owner now) {
    looking_ = false;
    if (now.kind == owner_.kind && now.uid == owner_.uid) return;
    log(std::string("seat0: ") + (now.kind == Owner::User ? "uid " + std::to_string(now.uid) : now.word()));
    owner_ = std::move(now);
    apply(false);
  };
  run({"loginctl", "show-seat", "seat0", "-p", "ActiveSession", "--value"}, [this, is](const std::string &out) {
    const std::string sid = js::trim(out);
    if (sid.empty()) return is({});
    run({"loginctl", "show-session", sid, "-p", "User", "-p", "Class", "-p", "State"}, [is, sid](const std::string &said) {
      std::map<std::string, std::string> p;
      for (const std::string &l : split(said, '\n')) if (const size_t i = l.find('='); i != l.npos && i) p[l.substr(0, i)] = js::trim(l.substr(i + 1));
      if (p["Class"] == "greeter") return is({Owner::Greeter, 0, sid});
      if (p["Class"] == "user" && number(p["User"]) && std::stoul(p["User"]) > 0) return is({Owner::User, unsigned(std::stoul(p["User"])), sid});
      is({});
    });
  });
}

// The socket goes to the seat's owner; whoever had it is dropped, and lets go of everything.
void KvmService::apply(bool changed) {
  const bool node = owner_.kind == Owner::Greeter && mode_ == "system";
  long uid = 0;
  if (owner_.kind == Owner::User) uid = long(owner_.uid);
  else if (node) if (const auto a = account(o_.account, true); !a.empty() && number(a[2])) uid = std::stol(a[2]);
  if (uid != uid_ || changed) {
    drop();
    if (::chown(sock_.c_str(), uid_t(uid), gid_t(-1)) != 0 || ::chmod(sock_.c_str(), 0600) != 0) log(std::string("chown: ") + strerror(errno));
    uid_ = uid;
  }
  node ? startNode() : stopNode();
}

void KvmService::accept(int fd) {
  // The file's mode already said who may connect; one client at a time, the newest wins.
  drop();
  const std::string many = o_.app + "/linux-helper/bin/macshare-linuxhelper-multi", bin = there(many) ? many : o_.app + "/linux-helper/bin/macshare-linuxhelper";
  const auto c = std::make_shared<Client>();
  const std::weak_ptr<Client> weak = c;
  c->sock = std::make_unique<Stream>(loop_, fd, Stream::Options{}, [this, weak](const std::string &d) { if (const auto c = weak.lock()) took(c, d); }, [this, weak](int) { if (const auto c = weak.lock(); c && c == client_) drop(); });
  c->helper = std::make_shared<Process>(loop_);
  c->helper->gone = [this, weak](int code) {
    log("helper exited " + (code < 0 ? std::string("null") : std::to_string(code)));
    if (const auto c = weak.lock(); c && c == client_) drop();
  };
  client_ = c;
  say(Json{{"event", "serviceVersion"}, {"version", version_}});
  const bool on = c->helper->start({bin}, {"PATH=" + o_.path, "LANG=C.UTF-8", "MACSHARE_HELPER_BACKEND=uinput"}, nullptr, true, [this, weak](const std::string &d) { if (const auto c = weak.lock(); c && c == client_) c->sock->write(d); }, [this](const std::string &d) { log("helper: " + js::trim(d)); });
  log(on ? "client connected, helper " + std::to_string(c->helper->pid) : std::string("helper: ") + strerror(errno));
  if (!on) drop();
}
void KvmService::took(const std::shared_ptr<Client> &c, const std::string &d) {
  if (c != client_) return;
  c->got += d;
  if (c->got.size() > kLine) return log("line too long: dropped"), drop();
  for (size_t e; c == client_ && (e = c->got.find('\n')) != c->got.npos;) {
    const std::string line = js::trim(c->got.substr(0, e));
    c->got.erase(0, e + 1);
    Json m;
    if (line.empty() || !Json::parse(line, m) || m.kind() != Json::Object) continue;
    const std::string &cmd = m["cmd"].s();
    const auto back = [m](Json r) {
      Json o{{"id", m["id"]}};
      for (const auto &[k, v] : r.map()) o.set(k, v);
      return o.text() + "\n";
    };
    if (cmd == "serviceLog") c->sock->write(piece(m).text() + "\n"); // its own log, answered here
    else if (UnlockService::command(cmd)) unlock_.took(m, [this, c, m, back](const Json &r) { if (r.kind() == Json::Object && m.has("id") && c == client_) c->sock->write(back(r)); });
    else if (allowed(cmd)) { if (c->helper->in) c->helper->in->write(m.text() + "\n"); }
    else if (m.has("id")) c->sock->write(back(Json{{"ok", false}, {"error", "not allowed through Full KVM"}}));
  }
}
bool KvmService::say(const Json &m) {
  if (client_) client_->sock->write(m.text() + "\n");
  return bool(client_);
}
// The client goes: its helper gets the end of its input, releases every key and button, ungrabs and exits.
void KvmService::drop() {
  const auto c = std::exchange(client_, nullptr);
  if (!c) return;
  unlock_.clientGone();
  c->helper->end(0, 2000);
  c->sock->finish();
  loop_.after(200, [c] {}); // not in its own call
  log("client dropped");
}

void KvmService::pam(int fd) {
  const int id = ++next_;
  const auto a = std::make_shared<Asking>();
  asking_[id] = a;
  const auto away = [this, id] {
    const auto x = asking_.find(id);
    if (x == asking_.end()) return;
    const auto a = std::move(x->second);
    asking_.erase(x);
    if (a->pam) unlock_.left(a->pam);
    loop_.post([a] {});
  };
  a->sock = std::make_unique<Stream>(loop_, fd, Stream::Options{}, [this, id, away](const std::string &d) {
    const auto x = asking_.find(id);
    if (x == asking_.end() || x->second->pam) return;
    const auto a = x->second;
    a->got += d;
    if (a->got.size() > 4096) return away();
    const size_t e = a->got.find('\n');
    if (e == a->got.npos) return;
    const std::weak_ptr<Asking> weak = a;
    a->pam = unlock_.asked(a->got.substr(0, e), {[weak](const Json &m) { if (const auto a = weak.lock()) a->sock->write(m.text() + "\n"); }, [weak] { if (const auto a = weak.lock()) a->sock->finish(); }});
  }, [away](int) { away(); });
}

// The machine node (System-wide, the login screen): the mesh without anyone's app, as `twindesk`.
void KvmService::startNode() {
  if (node_) return;
  const auto a = account(o_.account, true);
  const bool program = !o_.node.empty() && there(o_.node[0]), copied = there(o_.machine + "/device.json");
  if (a.empty() || !number(a[2]) || !number(a[3]) || !std::stoul(a[2]) || !program || !copied) return log("System-wide: no machine node ( " + (a.empty() ? "no account" : !program ? "no program for it" : "nothing copied to " + o_.machine) + " )");
  const Process::As as{uid_t(std::stoul(a[2])), gid_t(std::stoul(a[3])), o_.machine};
  const auto n = std::make_shared<Process>(loop_);
  const auto says = [this](const std::string &d) { out("[node] " + d); };
  n->gone = [this, w = std::weak_ptr<Process>(n)](int code) {
    if (node_ != w.lock()) return;
    node_ = nullptr;
    log("machine node exited " + (code < 0 ? std::string("null") : std::to_string(code)));
    if (owner_.kind == Owner::Greeter && mode_ == "system") nodeTimer_ = loop_.after(3000, [this] { nodeTimer_ = 0, apply(false); });
  };
  if (!n->start(o_.node, {"PATH=" + o_.path, "LANG=C.UTF-8", "HOME=" + o_.machine, "TWINDESK_MACHINE_DIR=" + o_.machine, "TWINDESK_KVM_SOCK=" + sock_}, &as, false, says, says)) return log(std::string("machine node: ") + strerror(errno));
  node_ = n;
  log("machine node started " + std::to_string(n->pid));
}
void KvmService::stopNode() {
  loop_.cancel(nodeTimer_), nodeTimer_ = 0;
  const auto n = std::exchange(node_, nullptr);
  if (!n) return;
  n->end(SIGTERM, 3000);
  log("machine node stopped");
}

} // namespace td
