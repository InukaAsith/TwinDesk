// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "proximitylock.h"
#include "netlink.h"
#include <algorithm>
#ifdef __linux__
#include "program.h"
#include <fcntl.h>
#include <poll.h>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>
extern char **environ;
#endif

namespace td {
namespace {

constexpr int kCountMs = 15000;
const std::string kLogin1 = "org.freedesktop.login1", kRoot = "/org/freedesktop/login1";
bool starts(const std::string &s, const std::string &with) { return s.compare(0, with.size(), with) == 0; }
bool has(const std::string &s, const char *what) { return s.find(what) != s.npos; }
std::string between(const std::string &s, const std::string &from, const char *to) {
  const size_t k = s.find(from), e = k == s.npos ? k : s.find(to, k + from.size());
  return e == s.npos ? "" : s.substr(k + from.size(), e - k - from.size());
}

} // namespace

void ProximityLock::connected(const Phone &p) {
  if (stopped_ || !p.phone() || h_.released(p)) return;
  phones_[p.id] = p, away_.erase(p.id);
  cancel(); // any paired phone still here keeps it unlocked
}
// Away by its signal, still connected: the same question. Its Wi-Fi going out of reach next doesn't stop it.
void ProximityLock::movedAway(const Phone &p) {
  if (stopped_ || !p.phone() || h_.released(p)) return;
  away_.insert(p.id);
  if (!count_ && eligibleAway(p)) begin(p, true);
}
void ProximityLock::cameBack(const std::string &id) {
  away_.erase(id);
  if (count_ && count_->away) cancel(); // any phone near keeps it unlocked
}
void ProximityLock::disconnected(const Phone &p, bool unexpected) {
  if (count_ && count_->away && count_->phone.id == p.id && !unexpected) cancel(); // let go on purpose
  if (!(count_ && count_->away && count_->phone.id == p.id)) away_.erase(p.id);
  const auto was = phones_.find(p.id);
  if (was == phones_.end() || was->second.session != p.session) return;
  phones_.erase(was);
  if (unexpected && !count_ && eligible(p)) begin(p, false);
}
void ProximityLock::begin(const Phone &p, bool away) {
  const auto c = std::make_shared<Count>(Count{p, away});
  count_ = c;
  // The 15 seconds are from when its Cancel can be seen.
  h_.show(kCountMs / 1000, away, [this, c, alive = alive_] { if (*alive && count_ == c) cancel(); }, [this, c, alive = alive_] {
    if (!*alive || count_ != c || c->until >= 0) return;
    c->until = clock_.now() + kCountMs;
    tick(c);
  });
}
void ProximityLock::forget(const std::string &id) {
  phones_.erase(id), away_.erase(id);
  if (count_ && count_->phone.id == id) cancel();
}
void ProximityLock::cancel() {
  const auto c = std::move(count_);
  count_ = nullptr;
  if (!c) return;
  clock_.cancel(c->timer);
  h_.hide();
}
void ProximityLock::reset() { // a socket from before sleep or the lock may tell of its loss after it
  phones_.clear(), away_.clear();
  cancel();
}
bool ProximityLock::eligible(const Phone &p) const { return !stopped_ && phones_.empty() && !h_.released(p) && h_.enabled() && h_.canLock(p); }
bool ProximityLock::eligibleAway(const Phone &p) const { return !stopped_ && !h_.released(p) && away_.count(p.id) && h_.awayEnabled() && h_.canLockAway(p, away_); }
bool ProximityLock::still() const { return count_->away ? eligibleAway(count_->phone) : eligible(count_->phone); }
void ProximityLock::tick(const std::shared_ptr<Count> &c) {
  if (count_ != c) return;
  c->timer = 0;
  if (!still()) return cancel();
  const int64_t left = c->until - clock_.now();
  if (left <= 0) return cancel(), h_.lock();
  const int seconds = int((left + 999) / 1000);
  h_.update(seconds);
  if (count_ == c) c->timer = clock_.after(int(left - (seconds - 1) * 1000), [this, c] { tick(c); });
}

std::unique_ptr<LinuxSession> LinuxSession::watch(Hooks h) {
  std::string said;
  const std::vector<std::string> call{"call", "--system", "--dest", kLogin1, "--object-path"};
  const auto with = [&](std::initializer_list<std::string> more) { auto c = call; return c.insert(c.end(), more), c; };
  if (!h.call(with({kRoot, "--method", kLogin1 + ".Manager.GetSession", "auto"}), said)) return nullptr;
  const std::string name = between(said, "'" + kRoot + "/session/", "'"), path = kRoot + "/session/" + name;
  if (name.empty() || !std::all_of(name.begin(), name.end(), [](char c) { return isalnum(uint8_t(c)) || c == '_'; })) return nullptr;
  if (!h.call(with({path, "--method", "org.freedesktop.DBus.Properties.GetAll", kLogin1 + ".Session"}), said)) return nullptr;
  const std::string id = between(said, "'Id': <'", "'");
  if (id.empty() || !(has(said, "'Type': <'wayland'>") || has(said, "'Type': <'x11'>")) || has(said, "'CanLock': <false>") || !has(said, "'LockedHint'")) return nullptr;
  std::unique_ptr<LinuxSession> s(new LinuxSession(std::move(h), path, id));
  s->monitor_ = s->h_.monitor({"monitor", "--system", "--dest", kLogin1, "--object-path", path}, [me = s.get()](const std::string &l) { me->line(l); }, [me = s.get()] { me->available(false); });
  return s;
}
void LinuxSession::available(bool on) {
  if (watching_ == on) return;
  watching_ = on, asked_ = false;
  h_.reset(), h_.change();
}
void LinuxSession::line(const std::string &l) {
  if (starts(l, "The name " + kLogin1 + " is owned by ")) return available(true);
  if (l == "The name " + kLogin1 + " does not have an owner") return available(false);
  if (!watching_ || !starts(l, path_ + ": ")) return;
  const std::string s = l.substr(path_.size() + 2);
  if (starts(s, kLogin1 + ".Session.Lock ")) asked_ = true;
  else if (starts(s, kLogin1 + ".Session.Unlock ")) asked_ = false;
  else if (starts(s, "org.freedesktop.DBus.Properties.PropertiesChanged ('org.freedesktop.login1.Session',") && (has(s, "'Active'") || has(s, "'LockedHint'"))) asked_ = asked_ && !has(s, "'LockedHint'");
  else return;
  h_.reset();
}
bool LinuxSession::unlocked() const {
  std::string s;
  return watching_ && !asked_ && h_.call({"call", "--system", "--dest", kLogin1, "--object-path", kRoot + "/session/auto", "--method", "org.freedesktop.DBus.Properties.GetAll", kLogin1 + ".Session"}, s) &&
         s.find("'Id': <'" + id_ + "'>") != s.npos && has(s, "'Active': <true>") && has(s, "'LockedHint': <false>");
}

#ifdef __linux__
LinuxSession::Hooks LinuxSession::real(Loop &loop) {
  Hooks h;
  h.call = [](const std::vector<std::string> &args, std::string &out) {
    out.clear();
    int fd[2];
    if (pipe2(fd, O_CLOEXEC) != 0) return false;
    posix_spawn_file_actions_t to;
    posix_spawn_file_actions_init(&to);
    posix_spawn_file_actions_addopen(&to, 0, "/dev/null", O_RDONLY, 0);
    posix_spawn_file_actions_adddup2(&to, fd[1], 1);
    posix_spawn_file_actions_addopen(&to, 2, "/dev/null", O_WRONLY, 0);
    std::vector<char *> argv{const_cast<char *>("gdbus")};
    for (const auto &a : args) argv.push_back(const_cast<char *>(a.c_str()));
    argv.push_back(nullptr);
    pid_t pid = -1;
    const bool on = posix_spawnp(&pid, "gdbus", &to, nullptr, argv.data(), environ) == 0;
    posix_spawn_file_actions_destroy(&to);
    close(fd[1]);
    const auto now = [] { timespec t; return clock_gettime(CLOCK_MONOTONIC, &t), t.tv_sec * 1000 + t.tv_nsec / 1000000; };
    const auto until = now() + 300;
    bool whole = false;
    while (on && !whole && out.size() < (1 << 20)) {
      pollfd p{fd[0], POLLIN, 0};
      const auto left = until - now();
      if (left <= 0) break;
      if (poll(&p, 1, int(left)) <= 0) continue;
      char b[4096];
      const ssize_t n = read(fd[0], b, sizeof b);
      if (n > 0) out.append(b, size_t(n));
      else if (n == 0) whole = true;
      else if (errno != EINTR) break;
    }
    close(fd[0]);
    if (!on) return false;
    if (!whole) kill(pid, SIGKILL);
    int status = 0;
    while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {}
    return whole && WIFEXITED(status) && WEXITSTATUS(status) == 0;
  };
  h.monitor = [&loop](const std::vector<std::string> &args, std::function<void(const std::string &)> line, std::function<void()> gone) {
    std::vector<std::string> c{"env", "LC_ALL=C", "gdbus"};
    c.insert(c.end(), args.begin(), args.end());
    Program::Options o;
    o.out = [line, rest = std::make_shared<std::string>()](const std::string &s) {
      *rest += s;
      const auto text = rest; // the monitor may be let go of in a line
      for (size_t e; (e = text->find('\n')) != text->npos;) {
        const std::string l = text->substr(0, e);
        text->erase(0, e + 1), line(l);
      }
      if (text->size() > (1 << 20)) text->clear();
    };
    return std::static_pointer_cast<void>(std::make_shared<Program>(loop, c, std::move(o), [gone](const Program::Result &) { gone(); }));
  };
  return h;
}
#endif

ProximityGuard::ProximityGuard(Clock &clock, Os os, Hooks h) : os_(os), h_(std::move(h)), lock_(clock, [this] {
  ProximityLock::Hooks l;
  l.enabled = [this] { return h_.settings()["app"]["proximityLock"].yes(); };
  l.awayEnabled = [this] { return h_.settings()["app"]["proximityLockAway"].yes(); };
  l.canLock = [this](const Phone &p) {
    if (os_ != Mac) { // it's here again, or another phone is
      const auto all = h_.clients();
      if (h_.several ? std::any_of(all.begin(), all.end(), [&](const Phone &x) { return x.id == p.id || x.phone(); }) : !all.empty()) return false;
    }
    return !h_.occupied(p) && !h_.replacing(p) && h_.paired(p) && ready();
  };
  l.canLockAway = [this](const Phone &p, const std::set<std::string> &away) { return allAway(p, away) && h_.paired(p) && ready(); };
  l.released = h_.released, l.show = h_.show, l.update = h_.update, l.hide = h_.hide;
  l.lock = [this] {
    if (unlocked()) h_.lock([log = h_.log](const std::string &why) { if (!why.empty()) log("[proximity lock] " + why); });
  };
  return l;
}()) { apply(); }

bool ProximityGuard::supported() const { return h_.canLock() && (os_ != Linux || (session_ ? session_->supported() : !tried_ || works_)); }
bool ProximityGuard::ready() const {
  if (!awake_ || locked_ || !active_ || (os_ == Mac ? !h_.canLock() : !supported())) return false;
  return !(h_.lockedNow && h_.lockedNow()) && (os_ != Linux || (session_ && session_->unlocked()));
}
bool ProximityGuard::unlocked() const { return os_ == Mac ? h_.console() : ready(); }
bool ProximityGuard::allAway(const Phone &p, const std::set<std::string> &away) const {
  const auto all = h_.clients();
  return std::all_of(all.begin(), all.end(), [&](const Phone &c) { return !c.phone() || c.id == p.id || away.count(c.id); });
}

// Linux: logind is watched only while a switch is on.
void ProximityGuard::apply() {
  if (os_ != Linux || !h_.canLock()) return;
  const Json &a = h_.settings()["app"];
  const bool want = a["proximityLock"].yes() || a["proximityLockAway"].yes();
  if (want && !session_ && (!tried_ || works_)) {
    session_ = h_.session([this] { lock_.reset(); }, h_.change);
    tried_ = true, works_ = bool(session_);
    if (!session_) h_.change();
  } else if (!want && session_) {
    session_ = nullptr;
    lock_.reset();
  }
}
void ProximityGuard::client(const Phone &p) {
  // Choosing another device never arms it: only a device's own session does.
  if (p.phone() && h_.paired(p) && (os_ == Mac || ready())) lock_.connected(p);
  else lock_.recheck();
}
void ProximityGuard::power(const std::string &what) {
  if (what == "suspend" || what == "shutdown") awake_ = false;
  else if (what == "resume") awake_ = true;
  else if (what == "lock-screen") locked_ = true;
  else if (what == "unlock-screen") locked_ = false;
  else if (os_ == Mac && what == "user-did-resign-active") active_ = false;
  else if (os_ == Mac && what == "user-did-become-active") active_ = true;
  else return;
  lock_.reset();
}
void ProximityGuard::bluetoothOff() { for (const Phone &p : h_.clients()) if (p.phone() && p.ble) lock_.forget(p.id); }
void ProximityGuard::wifiDown() { for (const Phone &p : h_.clients()) if (p.phone() && !p.ble && NetLink::groupAddress(p.address)) lock_.forget(p.id); }

bool ProximityGuard::macUnlocked(const std::string &s) { // Electron's lock events don't tell of a lock from before the app started
  bool open = false;
  for (size_t at = 0; at < s.size() && !open;) {
    const size_t e = std::min(s.find('\n', at), s.size());
    std::string l = s.substr(at, e - at);
    const size_t a = l.find_first_not_of(" \t\r"), b = l.find_last_not_of(" \t\r");
    open = a != l.npos && l.substr(a, b - a + 1) == "\"IOConsoleLocked\" = No";
    at = e + 1;
  }
  const std::string k = "\"CGSSessionScreenIsLocked\"";
  size_t at = s.find(k);
  for (; open && at != s.npos; at = s.find(k, at + 1)) {
    size_t e = s.find_first_not_of(" \t\r\n", at + k.size());
    if (e == s.npos || s[e] != '=') continue;
    e = s.find_first_not_of(" \t\r\n", e + 1);
    if (e != s.npos && s.compare(e, 3, "Yes") == 0) return false;
  }
  return open;
}

} // namespace td
