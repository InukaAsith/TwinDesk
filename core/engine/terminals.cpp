// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "terminals.h"
#include "crypto.h"
#include "disk.h"
#include "jstext.h"
#include "net.h"
#include "places.h"
#include "sshletters.h"
#include <algorithm>
#include <deque>
#include <filesystem>
#include <fstream>
#ifdef _WIN32
#include "windows/text.h"
#else
#include <fcntl.h>
#include <poll.h>
#include <pwd.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace td {
namespace {

namespace fs = std::filesystem;
using Lines = std::vector<std::string>;
using Next = std::function<void()>;

const Json kNone{std::initializer_list<std::pair<std::string, Json>>{}}; // {}

// ---- text ----

bool ends(const std::string &s, const std::string &with) { return s.size() >= with.size() && s.compare(s.size() - with.size(), with.size(), with) == 0; }
bool word(char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
bool idChar(char c) { return word(c) || c == '.' || c == '_' || c == '-'; } // [A-Za-z0-9._-]
std::string plainId(const std::string &id) {
  std::string o;
  for (const char c : id) if (idChar(c)) o += c;
  return o;
}
std::string firstLine(const std::string &s) { return s.substr(0, s.find('\n')); }
// .trim().split(/\s+/)
Lines words(const std::string &s) {
  Lines o;
  const std::string f = js::flat(s);
  for (size_t at = 0; !f.empty();) {
    const size_t e = f.find(' ', at);
    o.push_back(f.substr(at, e == f.npos ? e : e - at));
    if (e == f.npos) break;
    at = e + 1;
  }
  return o;
}
std::string firstTwo(const std::string &s) {
  const Lines w = words(s);
  return w.empty() ? "" : w.size() == 1 ? w[0] : w[0] + " " + w[1];
}
bool base64ish(std::string_view s) { return !s.empty() && std::all_of(s.begin(), s.end(), [](char c) { return word(c) || c == '+' || c == '/' || c == '='; }); }
// "type base64", its type as `ok` says
template <class F> bool keyLine(const std::string &k, F ok) {
  const size_t at = k.find(' ');
  return at != k.npos && at > 0 && base64ish(std::string_view(k).substr(at + 1)) && ok(k.substr(0, at));
}
bool begins(const std::string &s, const char *with) { return s.rfind(with, 0) == 0; }
bool safeUser(const std::string &u) { return !u.empty() && u.size() <= 100 && std::all_of(u.begin(), u.end(), [](char c) { return idChar(c) || c == '@' || c == ' '; }); }
Lines split(const std::string &s, bool whole = false) { // /\r?\n/; whole: /\n/
  Lines o;
  for (size_t at = 0;;) {
    const size_t e = s.find('\n', at);
    std::string l = s.substr(at, e == s.npos ? e : e - at);
    if (!whole && e != s.npos && !l.empty() && l.back() == '\r') l.pop_back();
    o.push_back(std::move(l));
    if (e == s.npos) return o;
    at = e + 1;
  }
}
std::string joined(const Lines &l) {
  std::string o;
  for (const auto &x : l) o += (o.empty() ? "" : "\n") + x;
  return o + "\n";
}
// / macshare:[A-Za-z0-9._-]*$/: the end of each line we add, and whose it is
std::optional<std::string> marked(const std::string &l) {
  size_t at = l.size();
  while (at > 0 && idChar(l[at - 1])) at--;
  static const std::string kMark = " macshare:";
  if (at < kMark.size() || l.compare(at - kMark.size(), kMark.size(), kMark) != 0) return std::nullopt;
  return l.substr(at);
}

// ---- files ----

std::string at(const std::string &dir, const std::string &name) { return places::join(dir, name); }
bool exists(const std::string &p) {
  std::error_code e;
  return fs::exists(fs::u8path(p), e);
}
std::string made(const std::string &dir) { // for its owner alone, as those above it that weren't there
#ifdef _WIN32
  return places::folder(dir);
#else
  if (::mkdir(dir.c_str(), 0700) == 0) return "";
  if (errno == ENOENT && places::dir(dir) != dir) {
    if (std::string e = made(places::dir(dir)); !e.empty()) return e;
    if (::mkdir(dir.c_str(), 0700) == 0) return "";
  }
  const int e = errno;
  return e == EEXIST && places::isFolder(dir) ? "" : fileError(e, "mkdir", dir);
#endif
}
std::string put(const std::string &p, const std::string &text) { // where it is, as somebody may have linked it; a new one is its owner's alone
#ifdef _WIN32
  FILE *const f = _wfopen(wide(p).c_str(), L"wb");
  if (!f) return fileError(errno, "open", p);
  const bool ok = fwrite(text.data(), 1, text.size(), f) == text.size();
  const int e = errno;
  return fclose(f) == 0 && ok ? "" : fileError(ok ? errno : e, "write");
#else
  const int f = ::open(p.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
  if (f < 0) return fileError(errno, "open", p);
  for (size_t k = 0; k < text.size();) {
    const ssize_t n = ::write(f, text.data() + k, text.size() - k);
    if (n < 0 && errno == EINTR) continue;
    if (n < 0) {
      const int e = errno;
      ::close(f);
      return fileError(e, "write");
    }
    k += size_t(n);
  }
  return ::close(f) == 0 ? "" : fileError(errno, "close");
#endif
}
void drop(const std::string &p) {
  std::error_code e;
  fs::remove(fs::u8path(p), e);
}

bool answers(int port, int ms) { // something, on this computer
#ifdef _WIN32
  net::start();
#endif
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(uint16_t(port)), a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
#ifdef _WIN32
  const SOCKET s = ::socket(AF_INET, SOCK_STREAM, 0);
  if (s == INVALID_SOCKET) return false;
  u_long on = 1;
  ::ioctlsocket(s, FIONBIO, &on);
  bool ok = ::connect(s, reinterpret_cast<sockaddr *>(&a), sizeof a) == 0;
  if (!ok && WSAGetLastError() == WSAEWOULDBLOCK) {
    fd_set up, bad;
    FD_ZERO(&up);
    FD_ZERO(&bad);
    FD_SET(s, &up);
    FD_SET(s, &bad);
    timeval t{ms / 1000, ms % 1000 * 1000};
    ok = ::select(0, nullptr, &up, &bad, &t) > 0 && FD_ISSET(s, &up);
  }
  ::closesocket(s);
  return ok;
#else
  const int s = ::socket(AF_INET, SOCK_STREAM, 0);
  if (s < 0) return false;
  ::fcntl(s, F_SETFD, FD_CLOEXEC), ::fcntl(s, F_SETFL, O_NONBLOCK);
  bool ok = ::connect(s, reinterpret_cast<sockaddr *>(&a), sizeof a) == 0;
  if (!ok && errno == EINPROGRESS) {
    pollfd p{s, POLLOUT, 0};
    int e = 0;
    socklen_t n = sizeof e;
    ok = ::poll(&p, 1, ms) > 0 && ::getsockopt(s, SOL_SOCKET, SO_ERROR, &e, &n) == 0 && e == 0;
  }
  ::close(s);
  return ok;
#endif
}
std::string env(const char *name, const char *other) {
#ifdef _WIN32
  const wchar_t *const v = _wgetenv(wide(name).c_str());
  return v && *v ? narrow(v) : other;
#else
  const char *const v = getenv(name);
  return v && *v ? v : other;
#endif
}
bool which(const std::string &cmd, const char *other) {
  const std::string p = env("PATH", other);
  for (size_t k = 0;;) {
    const size_t e = p.find(':', k);
    const std::string d = p.substr(k, e == p.npos ? e : e - k);
    if (!d.empty() && exists(at(d, cmd))) return true;
    if (e == p.npos) return false;
    k = e + 1;
  }
}

// ---- ~/.ssh/config ----

std::string begin(const std::string &alias) { return "# >>> " + alias + " (managed by TwinDesk, do not edit)"; }
std::string end(const std::string &alias) { return "# <<< " + alias + " (end)"; }
std::string quoted(const std::string &v) { // Windows' paths often have spaces
  bool plain = true;
  std::string o = "\"";
  for (size_t k = 0; k < v.size();) {
    const size_t from = k;
    const uint32_t u = js::letter(v, k);
    plain &= u != '"' && !js::space(u);
    if (u != '"') o.append(v, from, k - from);
  }
  return plain ? v : o + '"';
}
void strip(std::string &t, const std::string &b, const std::string &e) {
  const size_t start = t.find(b), stop = start == t.npos ? t.npos : t.find(e, start);
  if (stop == t.npos) return;
  size_t from = start, to = stop + e.size();
  if (from >= 2 && t[from - 1] == '\n' && t[from - 2] == '\n') from--; // the blank line we added before it
  if (to < t.size() && t[to] == '\r') to++;
  if (to < t.size() && t[to] == '\n') to++;
  t.erase(from, to - from);
}

} // namespace

namespace ssh {

std::string aliasFor(const std::string &name, const std::string &id) {
  std::string s;
  const auto add = [&](std::string_view w) {
    for (const char c : w) if (c != '-' || (!s.empty() && s.back() != '-')) s += c;
  };
  for (size_t k = 0; k < name.size();) {
    const uint32_t u = js::letter(name, k);
    if (u < 0x80) {
      const char c = char(u >= 'A' && u <= 'Z' ? u + 32 : u);
      add(word(c) ? std::string_view(&c, 1) : "-");
      continue;
    }
    const auto *const last = std::end(letters::kPlain);
    const auto *r = std::upper_bound(std::begin(letters::kPlain), last, u, [](uint32_t a, const letters::Whole &b) { return a < b.from; });
    std::string_view w = "-";
    if (r != std::begin(letters::kPlain)) {
      const char *p = (--r)->to;
      for (uint32_t n = u - r->from; *p; n--) {
        const char *const e = strchr(p, ' ');
        if (n == 0) { w = {p, size_t(e - p)}; break; }
        p = e + 1;
      }
    }
    add(w);
  }
  while (!s.empty() && s.back() == '-') s.pop_back();
  s = s.substr(0, 30);
  if (s.empty()) {
    for (const char c : id.empty() ? std::string("device") : id) if (word(c) && s.size() < 8) s += char(c >= 'A' && c <= 'Z' ? c + 32 : c);
  }
  return std::string(kAlias) + "-" + s;
}

std::string setHost(const std::string &home, const Host *host, const std::string &alias) {
  const std::string dir = at(home, ".ssh"), config = at(dir, "config");
  const std::string before = places::read(config);
  std::string t = before;
  strip(t, begin(alias), end(alias));
  if (alias == kAlias) {
    strip(t, begin(kAlias), "# <<< twindesk"); // its end before there were several
    strip(t, "# >>> macshare", "# <<< macshare");
  }
  if (host) {
    if (!t.empty()) t += t.back() == '\n' ? "\n" : "\n\n";
    t += begin(alias) + "\nHost " + alias + "\n  HostName " + host->address + "\n  Port " + std::to_string(host->port) + "\n  User " + quoted(host->user) +
         "\n  IdentityFile " + quoted(host->identityFile) + "\n  IdentitiesOnly yes\n  HostKeyAlias " + alias + "\n  UserKnownHostsFile " + quoted(host->knownHostsFile) +
         "\n  StrictHostKeyChecking yes\n" + end(alias) + "\n";
  }
  if (t == before) return "";
  if (std::string e = made(dir); !e.empty()) return e;
  const std::string backup = config + ".before-twindesk";
  if (exists(config) && !exists(backup) && !exists(config + ".before-macshare")) {
    std::error_code e;
    fs::copy_file(fs::u8path(config), fs::u8path(backup), e);
    if (e) return fileError(e.value(), "copyfile", config) + " -> '" + backup + "'";
  }
  return put(config, t);
}

std::string knownHosts(const std::vector<std::string> &keys, const std::string &alias) {
  std::string o;
  for (const std::string &a : alias == kAlias ? Lines{alias} : Lines{alias, kAlias}) for (const auto &k : keys) o += a + " " + k + "\n";
  return o;
}

std::string nickname(const std::string &s) {
  const auto in = [](const auto &l, uint32_t u) {
    const auto *const r = std::upper_bound(std::begin(l), std::end(l), u, [](uint32_t a, const letters::Range &b) { return a < b.from; });
    return r != std::begin(l) && u <= (r - 1)->to;
  };
  std::string o;
  for (size_t k = 0; k < s.size();) {
    const size_t from = k;
    const uint32_t u = js::letter(s, k);
    if (u < 0x80 ? idChar(char(u)) || u == ' ' : in(letters::kAlone, u) || in(letters::kNumbers, u)) o.append(s, from, k - from);
  }
  return js::cut(js::flat(o), 30);
}

} // namespace ssh

void TermSystem::who(TermSystem &s) {
#ifdef _WIN32
  s.home = env("USERPROFILE", "C:\\");
  wchar_t b[257];
  DWORD n = 257;
  if (GetUserNameW(b, &n)) s.user = narrow(b);
  n = 257;
  if (GetComputerNameExW(ComputerNameDnsHostname, b, &n)) s.host = narrow({b, n});
#else
  const passwd *const p = getpwuid(getuid());
  s.home = env("HOME", p && p->pw_dir ? p->pw_dir : "/");
  if (p && p->pw_name) s.user = p->pw_name;
  char b[256] = {};
  gethostname(b, sizeof b - 1);
  s.host = b;
#endif
}

// ---- what all of it is given ----

struct Terminals::Way : std::enable_shared_from_this<Terminals::Way> {
  Way(Clock &c, TermSystem s, Hooks k) : clock(c), sys(std::move(s)), h(std::move(k)), mac(sys.os == "darwin"), win(sys.os == "win32") {}
  Clock &clock;
  const TermSystem sys;
  const Hooks h;
  const bool mac, win;
  bool alive = true;

  using Job = std::function<Next()>; // away from the loop; what it returns, on it
  // One after the other, in the order they were asked for: they're about the same few files.
  void turn(Job j) {
    jobs_.push_back(std::move(j));
    if (!busy_) next();
  }
  void away(Job j) { // beside those
    sys.away([w = shared_from_this(), j = std::move(j)]() -> Next {
      return [w, after = j()] { if (w->alive && after) after(); };
    });
  }
  template <class F> auto mine(F f) { return [w = shared_from_this(), f = std::move(f)](const auto &...a) { if (w->alive) f(a...); }; }

  const Json &cfg() const { return h.settings()["terminal"]; }
  std::string file(const char *name) const { return at(sys.root, name); }
  std::string windows(const char *exe) const { return at(at(at(env("SystemRoot", "C:\\Windows"), "System32"), "OpenSSH"), exe); }
  std::string home() const { return at(sys.home, ".ssh"); }

  // Our own key, made once: whoever asks while that's going on gets it too.
  std::string keyFile() const { return at(mac ? home() : at(sys.data, "ssh"), "macshare_ed25519"); }
  void key(std::function<void(const std::string &error, const std::string &pub)> done) {
    asked_.push_back(std::move(done));
    if (asked_.size() > 1) return;
    const std::string f = keyFile();
    turn([this, f]() -> Next {
      if (exists(f + ".pub")) return [this, pub = js::trim(places::read(f + ".pub"))] { keyed("", pub); };
      const std::string e = made(places::dir(f));
      if (!e.empty()) return [this, e] { keyed(e, ""); };
      return [this, f] {
        std::string host = sys.host;
        if (mac && ends(host, ".local")) host.resize(host.size() - 6);
        const std::string tool = win ? windows("ssh-keygen.exe") : mac ? "/usr/bin/ssh-keygen" : "ssh-keygen";
        sys.run({tool, "-q", "-t", "ed25519", "-N", "", "-C", "macshare@" + host, "-f", f}, 30000, mine([this, f](const Firewall::Ran &r) {
          if (r.code != 0) return keyed(r.err.empty() ? "ssh-keygen didn’t work" : firstLine(r.err), "");
          turn([this, f]() -> Next { return [this, pub = js::trim(places::read(f + ".pub"))] { pub.empty() ? keyed("it can’t be read", "") : keyed("", pub); }; });
        }));
      };
    });
  }

private:
  void next() {
    if (jobs_.empty()) return;
    busy_ = true;
    auto j = std::move(jobs_.front());
    jobs_.pop_front();
    away([this, j = std::move(j)]() -> Next {
      return [this, after = j()] {
        busy_ = false;
        if (after) after(); // it may ask for more, which begins the next one
        if (alive && !busy_) next();
      };
    });
  }
  void keyed(const std::string &e, const std::string &pub) {
    for (const auto &f : std::exchange(asked_, {})) f(e, pub);
  }
  std::deque<Job> jobs_;
  bool busy_ = false;
  std::vector<std::function<void(const std::string &, const std::string &)>> asked_;
};

// ---- this computer → another one ----

class TermThere {
public:
  using Way = std::shared_ptr<Terminals::Way>;
  TermThere(Way w, std::string id, std::string alias) : id_(std::move(id)), w_(std::move(w)), alias_(std::move(alias)), known_(knownFile()) {}
  virtual ~TermThere() = default;
  const std::string id_; // "": whichever is connected

  virtual void welcome() = 0;
  virtual void transport() {}
  virtual void closed() {}
  virtual void info(const Json &m) = 0;
  virtual void apply() = 0;
  virtual void open() = 0;
  virtual void takeDefault() = 0; // it was just selected: `ssh twindesk` is it now, or nothing while it isn't ready
  virtual Json view() const = 0;
  virtual Json unit() const = 0; // {ready, why}

  void rename(const std::string &alias) { // `ssh twindesk-<new>` instead, the old entry gone
    if (alias.empty() || alias == alias_ || alias_ == ssh::kAlias) return;
    w_->turn([home = w_->sys.home, old = alias_, known = known_]() -> Next {
      ssh::setHost(home, nullptr, old);
      drop(known);
      return {};
    });
    alias_ = alias, known_ = knownFile();
    if (ready() && !keys_.empty()) store(false, [](const std::string &) {});
  }

protected:
  std::string knownFile() const {
    const std::string one = w_->mac ? "macshare_known_hosts" : "known_hosts";
    return at(places::dir(w_->keyFile()), alias_ == ssh::kAlias ? one : one + "-" + alias_);
  }
  std::optional<Terminals::Peer> peer() const {
    const std::string id = id_.empty() ? w_->h.selected() : id_;
    return id.empty() ? std::nullopt : w_->h.peer(id);
  }
  void send(const Json &m) const { w_->h.send(id_.empty() ? w_->h.selected() : id_, m); }
  bool on() const { return id_.empty() ? js::truthy(w_->cfg()[w_->mac ? "connectPc" : "enabled"]) : w_->h.may(id_, false); }
  bool isDefault() const { return alias_ != ssh::kAlias && w_->h.selected() == id_; }
  virtual bool ready() const = 0;
  virtual ssh::Host host() const = 0;

  // Its entry in the config, and its keys if they came just now.
  void store(bool keysToo, std::function<void(const std::string &error)> done) {
    const std::string alias = alias_, known = keysToo || !keys_.empty() ? known_ : "";
    ssh::Host h = host();
    h.identityFile = w_->keyFile(), h.knownHostsFile = known_;
    w_->turn([this, home = w_->sys.home, h, alias, known, keys = keys_, also = isDefault(), keysToo, done = std::move(done)]() -> Next {
      std::string e = known.empty() ? "" : made(places::dir(known));
      if (e.empty() && !known.empty()) e = put(known, ssh::knownHosts(keys, alias));
      if (e.empty()) e = ssh::setHost(home, &h, alias);
      if (e.empty() && also) e = ssh::setHost(home, &h);
      return [this, e, alias, keysToo, done] {
        if (alias != alias_ && keysToo) return store(true, done); // it was renamed meanwhile
        done(e);
      };
    });
  }
  void remove(const std::string &alias) {
    w_->turn([home = w_->sys.home, alias]() -> Next { ssh::setHost(home, nullptr, alias); return {}; });
  }
  void changed() { w_->h.push(); }

  const Way w_;
  std::string alias_, known_;
  Lines keys_; // the other one's, as they're pinned
  int turn_ = 0; // what was begun before the last change doesn't count any more
};

namespace {

// {windows,linux}/terminal.js
class ThereWindow final : public TermThere {
public:
  using TermThere::TermThere;

  void welcome() override { apply(); }
  void closed() override { turn_++, info_ = Json(), set(on() ? "no_mac" : "off", ""); }

  void apply() override {
    const int turn = ++turn_;
    if (!on()) {
      if (js::truthy(info_)) send(Json{{"t", "ssh.forget"}});
      info_ = Json();
      remove(alias_);
      return set("off", "");
    }
    w_->turn([this, turn, win = w_->win, a = w_->windows("ssh.exe"), b = w_->windows("ssh-keygen.exe")]() -> Next {
      const bool ok = win ? exists(a) && exists(b) : which("ssh", "/usr/bin:/bin") && which("ssh-keygen", "/usr/bin:/bin");
      return [this, turn, ok] { if (turn == turn_) offer(turn, ok); };
    });
  }

  void info(const Json &m) override {
    if (!on()) return;
    const int turn = ++turn_;
    info_ = m;
    if (!js::truthy(m["enabled"])) {
      const auto p = peer();
      const std::string why = m["why"].is("remote_login_off") && !(p && p->os == "mac") ? "sshd_off" : js::str(m["why"]);
      return set("unavailable", why == "remote_login_off" ? "Remote Login is off on {name} (System Settings → General → Sharing)."
        : why == "sshd_off" ? "The SSH server isn’t running on {name} (its Terminal tab → Set up)."
        : why == "not_allowed" ? "{Name} doesn’t allow shells from {me} (its Terminal tab)." : "{Name} can’t open a shell right now.");
    }
    Lines keys;
    for (const Json &k : m["hostKeys"].list()) if (const std::string s = firstTwo(js::str(k)); keyLine(s, [](const std::string &t) { return (begins(t, "ssh-") && t.size() > 4) || (begins(t, "ecdsa-") && t.size() > 6); })) keys.push_back(s);
    if (keys.empty() || m["user"].kind() != Json::String || !safeUser(m["user"].s())) return set("error", "{Name} sent no usable host key or user name.");
    keys_ = keys;
    store(true, [this, turn](const std::string &e) {
      if (turn != turn_) return;
      if (!e.empty()) return set("error", std::string("Couldn’t write the twindesk entry in ") + (w_->win ? ".ssh\\config: " : "~/.ssh/config: ") + e);
      set("ready", "");
    });
  }

  void takeDefault() override {
    if (ready() && js::truthy(info_) && !ble()) store(false, [](const std::string &) {});
    else remove(ssh::kAlias);
  }

  void open() override {
    if (!ready() || ble()) return;
    store(false, [this](const std::string &e) {
      if (!e.empty()) return set("error", e);
      if (w_->win) {
        const auto p = peer();
        for (const Lines &c : terminalWays("win32", p && !p->name.empty() ? p->name : "TwinDesk", {w_->windows("ssh.exe"), alias_})) if (w_->sys.alone(c)) return;
        return;
      }
      w_->away([this]() -> Next {
        const auto ways = terminalWays("linux", "", {"ssh", alias_});
        if (!ways.empty()) return [this, t = ways[0]] { start(t); };
        return [this] { message_ = "No terminal app found. Run ssh twindesk in any terminal.", changed(); };
      });
    });
  }

  Json view() const override {
    Json o{{"status", status_}, {"message", message_}};
    if (ready() && ble()) o = Json{{"status", "unavailable"}, {"message", "The terminal doesn’t work over Bluetooth. Connect with Wi-Fi Direct, or join {name}’s network."}};
    if (!js::truthy(info_)) o.set("user", Json());
    else if (info_.has("user")) o.set("user", info_["user"]);
    o.set("command", std::string("ssh ") + ssh::kAlias);
    return o;
  }
  Json unit() const override { return Json{{"ready", ready()}, {"why", status_}}; }

private:
  void offer(int turn, bool available) {
    if (!available) return set("error", w_->win ? "Windows’ OpenSSH client is missing (Settings → System → Optional features → OpenSSH Client)." : "The OpenSSH client is missing (sudo apt install openssh-client).");
    if (!peer()) return set("no_mac", "");
    w_->key([this, turn](const std::string &e, const std::string &pub) {
      if (turn != turn_ || !on() || !peer()) return;
      if (!e.empty()) return set("error", "Couldn’t make an SSH key: " + e);
      set("waiting", "");
      send(Json{{"t", "ssh.key"}, {"pub", pub}});
    });
  }
  void start(const Lines &t) {
    if (!w_->sys.alone(t)) message_ = "Couldn’t open " + t[0] + ": it can’t be started", changed();
  }
  bool ready() const override { return status_ == "ready"; }
  bool ble() const { // there's no address ssh can reach: the session runs through a pipe of ours
    const auto p = peer();
    return p && p->ble;
  }
  ssh::Host host() const override {
    ssh::Host o;
    if (const auto p = peer()) o.address = p->address;
    o.user = info_["user"].s();
    if (const double n = js::number(info_["port"]); n > 0 && n < 65536) o.port = int(n);
    return o;
  }
  void set(const std::string &status, const std::string &message) { status_ = status, message_ = message, changed(); }

  Json info_; // the last ssh.info
  std::string status_ = "off", message_;
};

// mac/ssh-client.js
class ThereMac final : public TermThere {
public:
  using TermThere::TermThere;

  void welcome() override { offer(); }
  // On Bluetooth the address is the pipe's own end: ssh would reach this Mac. On Wi-Fi again, it's asked for the new one.
  void transport() override { offer(); }

  void info(const Json &m) override {
    if (!on()) return;
    const int turn = ++turn_;
    if (!js::truthy(m["enabled"])) return set(false, js::truthy(m["why"]) ? m["why"] : Json("not_allowed"));
    const auto p = peer();
    if (p && p->ble) {
      host_.reset();
      remove(alias_);
      if (isDefault()) remove(ssh::kAlias);
      return set(false, "bluetooth");
    }
    ssh::Host h;
    h.user = js::truthy(m["user"]) ? js::str(m["user"]) : "";
    if (const double n = js::number(m["port"]); n > 0 && n < 65536) h.port = int(n);
    if (p) h.address = p->address;
    Lines keys;
    for (const Json &k : m["hostKeys"].list()) if (const std::string s = js::str(k); keyLine(s, [](const std::string &t) { return std::all_of(t.begin(), t.end(), [](char c) { return (word(c) && !(c >= 'A' && c <= 'Z')) || c == '-'; }); })) keys.push_back(s);
    if (!safeUser(h.user) || keys.empty()) return set(false, "bad answer from the other computer");
    keys_ = keys, host_ = h;
    store(true, [this, turn, user = h.user](const std::string &e) {
      if (turn != turn_) return;
      if (!e.empty()) return set(false, "config: " + e);
      ready_ = true, why_ = Json(), user_ = user, changed();
    });
  }

  void apply() override {
    if (on()) return offer();
    turn_++;
    if (peer()) send(Json{{"t", "ssh.forget"}});
    w_->turn([home = w_->sys.home, alias = alias_, known = known_]() -> Next {
      ssh::setHost(home, nullptr, alias);
      drop(known);
      return {};
    });
    set(false, Json());
  }

  void takeDefault() override {
    if (ready_ && host_) {
      ssh::Host h = *host_;
      h.identityFile = w_->keyFile(), h.knownHostsFile = known_;
      w_->turn([home = w_->sys.home, h]() -> Next { ssh::setHost(home, &h); return {}; });
    } else remove(ssh::kAlias);
  }

  void open() override {
    if (!ready_) return;
    w_->sys.run(terminalWays("darwin", "", {"ssh", alias_})[0], 0, [](const Firewall::Ran &) {});
  }

  Json view() const override { return Json{{"ready", ready_}, {"why", why_}, {"user", user_}, {"alias", ssh::kAlias}}; }
  Json unit() const override { return Json{{"ready", ready_}, {"why", js::truthy(why_) ? why_ : Json("")}}; }

private:
  void offer() {
    if (!on() || !peer()) return;
    const int turn = ++turn_;
    set(false, "waiting");
    w_->key([this, turn](const std::string &e, const std::string &pub) {
      if (turn != turn_ || !on() || !peer()) return;
      if (!e.empty()) return set(false, "key: " + e);
      send(Json{{"t", "ssh.key"}, {"pub", pub}});
    });
  }
  bool ready() const override { return ready_; }
  ssh::Host host() const override { return host_ ? *host_ : ssh::Host{}; }
  void set(bool ready, Json why) { ready_ = ready, why_ = std::move(why), user_ = Json(), changed(); }

  std::optional<ssh::Host> host_; // as it was written last
  bool ready_ = false;
  Json why_, user_;
};

} // namespace

// ---- another computer → this one ----

class TermHere {
public:
  using Way = std::shared_ptr<Terminals::Way>;
  explicit TermHere(Way w) : w_(std::move(w)) {}
  virtual ~TermHere() = default;
  virtual void key(const Json &m, const std::string &id) = 0; // ssh.key
  virtual void gone(const std::string &id) = 0; // ssh.forget
  virtual void welcome(const std::string &) {}
  virtual void closed(const std::string &) {}
  virtual void apply() = 0;
  virtual void forget(const std::string &id) = 0;
  virtual void setup() {}
  virtual void view(Json &o) const = 0; // into state.terminal

protected:
  std::string authorized() const { return at(w_->home(), "authorized_keys"); }
  void changed() { w_->h.push(); }
  const Way w_;
};

namespace {

// {windows,linux}/sshd.js. Each step ends before the next begins: a switch that's turned off while a key goes in takes it out again.
class HereWindow final : public TermHere {
public:
  explicit HereWindow(Way w) : TermHere(std::move(w)) { refresh([] {}); }

  void key(const Json &m, const std::string &from) override {
    const std::string id = w_->win && !w_->h.several ? plainId(from) : from;
    const std::string pub = m["pub"].kind() == Json::String ? firstTwo(m["pub"].s()) : "";
    if (id.empty() || !keyLine(pub, [](const std::string &t) { return t == "ssh-ed25519" || t == "ssh-rsa" || (begins(t, "ecdsa-sha2-") && t.size() > 11); })) return;
    pending(id) = pub;
    step([this, id](const Next &next) { one(id, next); });
  }
  void gone(const std::string &id) override {
    unpend(id);
    changed();
    step([this, id](const Next &next) { takeOut(id, [this, next] { changed(), next(); }); });
  }
  void welcome(const std::string &id) override { last_ = plainId(id); }
  void closed(const std::string &id) override {
    if (w_->win) return;
    unpend(id), infos_.erase(id);
    changed();
  }

  // A switch changed, or Set up: every device by its own pair.
  void apply() override {
    step([this](const Next &next) {
      if (!w_->h.several && !js::truthy(w_->cfg()["allowMac"])) { // off: no key of ours stays, even one added before a restart
        return takeAllOut([this, next] {
          const std::string id = peerId();
          if (has(id)) return tell(id, false, "not_allowed", next);
          changed(), next();
        });
      }
      Lines ids;
      if (!w_->h.several) ids.push_back(peerId());
      else {
        for (const auto &[id, pub] : pending_) ids.push_back(id);
        const Json installed = w_->cfg()["installedKeys"];
        for (const auto &[id, digest] : installed.map()) if (std::find(ids.begin(), ids.end(), id) == ids.end()) ids.push_back(id);
      }
      each(ids, 0, [this, next] { changed(), next(); });
    });
  }

  void forget(const std::string &id) override {
    if (w_->h.several) return gone(id); // the others' stay
    pending_.clear();
    step([this](const Next &next) { takeAllOut([this, next] { changed(), next(); }); });
  }

  // Installs what's missing and starts it: the system asks for a password, or an administrator, once.
  void setup() override {
    if (busy_) return;
    busy_ = true;
    if (!w_->win) message_.clear();
    changed();
    const auto done = w_->mine([this](const std::string &why) {
      message_ = why, busy_ = false;
      step([this](const Next &next) { refresh(next); });
      apply();
    });
    if (w_->win) return elevated("sshd-setup", {}, 600000, [done](const std::string &why) { done(why.empty() ? "" : cancelled(why) ? "The administrator prompt was declined" : "Setup failed: " + why); });
    static const char *const kScript =
      "if ! command -v sshd >/dev/null 2>&1 && ! [ -x /usr/sbin/sshd ]; then\n"
      "  if [ -e /etc/NIXOS ]; then echo \"On NixOS, enable services.openssh.enable = true; in configuration.nix\" >&2; exit 3;\n"
      "  elif command -v apt-get >/dev/null; then DEBIAN_FRONTEND=noninteractive apt-get install -y openssh-server;\n"
      "  elif command -v dnf >/dev/null; then dnf install -y openssh-server;\n"
      "  elif command -v zypper >/dev/null; then zypper --non-interactive install openssh-server;\n"
      "  elif command -v pacman >/dev/null; then pacman -S --noconfirm openssh; fi\n"
      "fi\n"
      "systemctl enable --now ssh 2>/dev/null || systemctl enable --now sshd";
    w_->sys.run({"pkexec", "sh", "-c", kScript}, 600000, [done](const Firewall::Ran &r) {
      const std::string last = r.err.substr(r.err.rfind('\n') + 1);
      done(r.code == 0 ? "" : r.code == 126 ? "The password prompt was closed" : "Setup failed: " + (last.empty() ? std::string("pkexec failed") : last));
    });
  }

  void view(Json &o) const override {
    const std::string id = w_->h.several ? w_->h.selected() : peerId();
    const auto i = infos_.find(id);
    Json s{{"service", service_}, {"busy", busy_}, {"message", message_}, {"macAsked", !id.empty() && has(id)}, {"info", i == infos_.end() || id.empty() ? Json() : i->second}};
    if (w_->win) s.set("admin", admin_);
    o.erase("installedKey"), o.erase("installedKeys");
    o.set("server", s);
  }

private:
  using Step = std::function<void(const Next &next)>;
  void step(Step s) {
    steps_.push_back(std::move(s));
    if (!stepping_) follow();
  }
  void follow() {
    if (steps_.empty()) return void(stepping_ = false);
    stepping_ = true;
    const Step s = std::move(steps_.front());
    steps_.pop_front();
    s([this] { follow(); });
  }
  void each(const Lines &ids, size_t k, const Next &done) {
    if (k == ids.size()) return done();
    one(ids[k], [this, ids, k, done] { each(ids, k + 1, done); });
  }

  static bool cancelled(const std::string &why) { return js::lower(why).find("cancel") != std::string::npos; }
  std::string peerId() const { // one at a time
    const std::string id = w_->h.selected();
    return id.empty() ? w_->win ? last_ : "peer" : w_->win ? plainId(id) : id;
  }
  bool allowed(const std::string &id) const { return w_->h.several ? w_->h.may(id, true) : js::truthy(w_->cfg()["allowMac"]); }

  bool has(const std::string &id) const { return std::any_of(pending_.begin(), pending_.end(), [&](const auto &x) { return x.first == id; }); }
  std::string &pending(const std::string &id) {
    for (auto &x : pending_) if (x.first == id) return x.second;
    return pending_.emplace_back(id, "").second;
  }
  void unpend(const std::string &id) { pending_.erase(std::remove_if(pending_.begin(), pending_.end(), [&](const auto &x) { return x.first == id; }), pending_.end()); }

  void refresh(const Next &next) {
    if (w_->win) {
      return script("sshd-status", {}, [this, next](const std::string &why, const std::string &out) {
        const std::string s = js::trim(out);
        service_ = why.empty() && (s == "running" || s == "stopped" || s == "missing") ? s : "unknown";
        if (admin_.kind() != Json::Null) return changed(), next();
        // In Administrators, also when Windows holds that back until it's asked: sshd reads another file for those.
        w_->sys.run({at(at(env("SystemRoot", "C:\\Windows"), "System32"), "whoami.exe"), "/groups"}, 0, w_->mine([this, next](const Firewall::Ran &r) {
          admin_ = r.code == 0 && r.out.find("S-1-5-32-544") != r.out.npos;
          changed(), next();
        }));
      });
    }
    w_->away([this, next, conf = w_->file("etc/ssh/sshd_config"), bin = w_->file("usr/sbin/sshd")]() -> Next {
      const char *const s = answers(portOf(conf), 800) ? "running" : which("sshd", "/usr/bin:/bin:/usr/sbin:/sbin") || exists(bin) ? "stopped" : "missing";
      return [this, next, s] { service_ = s, changed(), next(); };
    });
  }

  void one(const std::string &id, const Next &next) {
    if (!allowed(id)) { // off for this pair: its key comes out, the others stay
      const auto after = [this, id, next] {
        if (has(id)) return tell(id, false, "not_allowed", next);
        changed(), next();
      };
      return installed(id).empty() ? after() : takeOut(id, after);
    }
    if (!has(id)) return changed(), next();
    refresh([this, id, next] {
      if (!allowed(id) || !has(id)) return one(id, next); // while we looked
      if (service_ != "running") return tell(id, false, "remote_login_off", next);
      const std::string line = "no-agent-forwarding,no-X11-forwarding,no-port-forwarding " + pending(id) + " macshare:" + plainId(id);
      const std::string digest = sha256Hex(line), was = installed(id);
      if (w_->win && was == digest) return tell(id, true, "", next);
      // Said to be there before it is, so that it's taken out again whatever comes between.
      const Json before{{"installedKeys", w_->cfg()["installedKeys"]}, {"installedKey", w_->cfg()["installedKey"]}};
      if (was != digest) mark(digest, id);
      putIn(line, id, was == digest, [this, id, was, digest, before, next](bool done, const std::string &why) {
        if (!why.empty()) {
          if (was != digest) w_->h.keep("terminal", before);
          message_ = w_->win && cancelled(why) ? "The administrator prompt was declined" : "Couldn’t add {name}’s key: " + why;
          return tell(id, false, "not_allowed", next);
        }
        if (done && was == digest) mark(digest, id); // it had gone from the file
        if (done) message_.clear();
        tell(id, true, "", next);
      });
    });
  }

  // What we installed for this device; a key from before that list counts for whichever it was.
  std::string installed(const std::string &id) const {
    const Json &map = w_->cfg()["installedKeys"];
    if (js::truthy(map[plainId(id)])) return map[plainId(id)].s();
    return map.map().empty() ? w_->cfg()["installedKey"].s() : "";
  }
  void mark(const std::string &digest, const std::string &id) {
    Json map = kNone;
    const Json was = w_->cfg()["installedKeys"];
    for (const auto &[k, v] : was.map()) map.set(k, v);
    if (digest.empty()) map.erase(plainId(id));
    else map.set(plainId(id), digest);
    const std::string last = !digest.empty() ? digest : map.map().empty() ? "" : map.map().back().second.s();
    w_->h.keep("terminal", Json{{"installedKeys", map}, {"installedKey", last}});
  }

  using Did = std::function<void(bool did, const std::string &why)>;
  void putIn(const std::string &line, const std::string &id, bool look, const Did &done) {
    const std::string marker = " macshare:" + plainId(id), f = authorized();
    if (w_->win && admin_.yes()) {
      const std::string tmp = at(env("TEMP", "C:\\Windows\\Temp"), "macshare-key-" + randomHex(6) + ".txt");
      return w_->turn([this, line, marker, tmp, done]() -> Next {
        const std::string e = put(tmp, line);
        return [this, marker, tmp, done, e] {
          if (!e.empty()) return done(false, e);
          elevated("sshd-key", {{"Path", adminKeys()}, {"Marker", marker}, {"KeyFile", tmp}}, 120000, [this, tmp, done](const std::string &why) {
            w_->turn([tmp]() -> Next { drop(tmp); return {}; });
            done(true, why);
          });
        };
      });
    }
    w_->turn([f, line, marker, look, done, win = w_->win]() -> Next {
      const Lines all = split(places::read(f));
      if (look && std::find(all.begin(), all.end(), line) != all.end()) return [done] { done(false, ""); };
      std::string e = made(places::dir(f));
      if (e.empty()) {
        Lines keep;
        for (const auto &l : all) if (!l.empty() && !ends(l, marker)) keep.push_back(l);
        keep.push_back(line);
        e = put(f, joined(keep));
      }
#ifndef _WIN32
      if (e.empty() && !win && ::chmod(f.c_str(), 0600) != 0) e = fileError(errno, "chmod", f); // sshd wants it so
#endif
      return [done, e] { done(true, e); };
    });
  }

  void takeAllOut(const Next &next) { out("", "", next); }
  void takeOut(const std::string &id, const Next &next) { out(" macshare:" + plainId(id), id, next); }
  void out(const std::string &marker, const std::string &id, const Next &next) { // "": every line we added, whoever's
    if (!js::truthy(w_->cfg()["installedKey"])) return next();
    const auto done = [this, marker, id, next](const std::string &why) {
      if (!why.empty()) message_ = w_->win && marker.empty() && cancelled(why) ? "The administrator prompt was declined: {name}’s key is still installed" : "{Name}’s key is still installed: " + why;
      else if (!marker.empty()) mark("", id);
      else w_->h.keep("terminal", Json{{"installedKeys", kNone}, {"installedKey", ""}}), message_.clear();
      next();
    };
    if (w_->win && admin_.yes()) {
      ps::Args a{{"Path", adminKeys()}};
      if (marker.empty()) a.emplace_back("All", true);
      else a.emplace_back("Marker", marker);
      return elevated("sshd-key", a, 120000, done);
    }
    w_->turn([f = authorized(), marker, done]() -> Next {
      if (!exists(f)) return [done] { done(""); };
      Lines keep;
      for (const auto &l : split(places::read(f))) if (!l.empty() && !(marker.empty() ? bool(marked(l)) : ends(l, marker))) keep.push_back(l);
      return [done, e = put(f, joined(keep))] { done(e); };
    });
  }

  void tell(const std::string &id, bool enabled, const std::string &why, const Next &next) {
    const auto send = [this, id, enabled, why, next](Json m) {
      w_->h.send(id, m);
      infos_[id] = Json{{"enabled", enabled}, {"why", why}};
      changed(), next();
    };
    Json m{{"t", "ssh.info"}, {"enabled", enabled}};
    if (!enabled) return m.set("why", why), send(m);
    m.set("user", w_->sys.user);
    const auto files = [this, m, send](const std::string &dir, const std::string &conf) {
      w_->away([dir, conf, said = m, send]() -> Next {
        Json m = said;
        m.set("port", conf.empty() ? 22 : portOf(conf)), m.set("hostKeys", keysIn(dir, !conf.empty()));
        return [m, send] { send(m); };
      });
    };
    if (!w_->win) return files(w_->file("etc/ssh"), w_->file("etc/ssh/sshd_config"));
    // Asked from the server itself: the files are an administrator's.
    w_->sys.run({w_->windows("ssh-keyscan.exe"), "-p", "22", "127.0.0.1"}, 10000, w_->mine([said = m, send, files, dir = sshData()](const Firewall::Ran &r) {
      Json keys = Json::List{};
      for (const auto &l : split(r.out)) {
        const Lines w = words(l);
        if (l.empty() || l[0] == '#' || w.size() < 3) continue;
        if (base64ish(w[2])) keys.push(w[1] + " " + w[2]);
      }
      if (keys.list().empty()) return files(dir, "");
      Json m = said;
      m.set("port", 22), m.set("hostKeys", keys);
      send(m);
    }));
  }

  static int portOf(const std::string &conf) { // /^\s*Port\s+(\d+)/mi
    for (const auto &l : split(places::read(conf))) {
      const Lines w = words(l);
      if (w.size() < 2 || js::lower(w[0]) != "port" || !(w[1][0] >= '0' && w[1][0] <= '9')) continue;
      return atoi(w[1].substr(0, 6).c_str());
    }
    return 22;
  }
  static Json keysIn(const std::string &dir, bool checked) {
    Json o = Json::List{};
    Lines names = places::names(dir);
    std::sort(names.begin(), names.end());
    for (const auto &n : names) {
      if (!begins(n, "ssh_host_") || !ends(n, "_key.pub") || n.size() < 18) continue;
      const std::string type = n.substr(9, n.size() - 17);
      if (!std::all_of(type.begin(), type.end(), [](char c) { return word(c) || c == '_'; })) continue;
      const std::string k = firstTwo(places::read(at(dir, n)));
      if (!checked ? !k.empty() : keyLine(k, [](const std::string &) { return true; })) o.push(k);
    }
    return o;
  }

  static std::string sshData() { return at(env("ProgramData", "C:\\ProgramData"), "ssh"); }
  static std::string adminKeys() { return at(sshData(), "administrators_authorized_keys"); }
  void script(const std::string &name, const ps::Args &a, ps::Done done) { w_->sys.ps(ps::script(w_->sys.scripts, name, a), 60000, w_->mine(std::move(done))); }
  void elevated(const std::string &name, const ps::Args &a, int ms, std::function<void(const std::string &why)> done) {
    const std::string no = ps::refuse(w_->sys.portable ? w_->sys.portable() : ps::Portable{}, name);
    if (!no.empty()) return done(no);
    w_->sys.ps(ps::elevated(w_->sys.scripts, name, a), ms, w_->mine([done = std::move(done)](const std::string &why, const std::string &) { done(why); }));
  }

  std::string service_ = "unknown", message_, last_ = "mac"; // last_: Windows, one at a time: who was here last
  bool busy_ = false;
  Json admin_; // Windows: whether they're an administrator; null: not looked yet
  std::vector<std::pair<std::string, std::string>> pending_; // device -> its last key
  std::map<std::string, Json> infos_; // device -> what it was told last
  std::deque<Step> steps_;
  bool stepping_ = false;
};

// mac/terminal.js. Remote Login is the system's switch: we only look whether it's on.
class HereMac final : public TermHere {
public:
  explicit HereMac(Way w) : TermHere(std::move(w)) { look(); }
  ~HereMac() override { w_->clock.cancel(timer_); }

  void key(const Json &m, const std::string &id) override {
    const std::string pub = js::trim(js::truthy(m["pub"]) ? js::str(m["pub"]) : "");
    const std::string k = checked(pub);
    if (k.empty() || js::length(pub) > 4096) return w_->h.log("[terminal] ignored a malformed ssh.key");
    const auto had = find(id);
    if (had != keys_.end()) had->second = k;
    else keys_.emplace_back(id, k);
    answer(id);
  }
  void gone(const std::string &id) override { forget(id); }
  void forget(const std::string &id) override {
    if (const auto had = find(id); had != keys_.end()) keys_.erase(had);
    remove(id);
  }
  void apply() override {
    w_->turn([this, f = authorized()]() -> Next {
      Lines ids;
      for (const auto &l : split(places::read(f), true)) if (const auto id = marked(l); id && !id->empty()) ids.push_back(*id);
      return [this, ids] {
        for (const auto &id : ids) if (!allowed(id)) remove(id); // off for a device: its key comes out, the others stay
        current();
        changed();
      };
    });
  }
  void view(Json &o) const override { o.set("remoteLogin", login_), o.set("installed", installed_), o.set("user", w_->sys.user); }

private:
  // /^(ssh-ed25519|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ssh-rsa) ([A-Za-z0-9+/]+={0,3})(?: .*)?$/, without what comes after them
  static std::string checked(const std::string &pub) {
    const size_t a = pub.find(' ');
    if (a == pub.npos) return "";
    const std::string type = pub.substr(0, a);
    if (type != "ssh-ed25519" && type != "ecdsa-sha2-nistp256" && type != "ecdsa-sha2-nistp384" && type != "ssh-rsa") return "";
    const size_t e = std::min(pub.find(' ', a + 1), pub.size());
    std::string_view k = std::string_view(pub).substr(a + 1, e - a - 1);
    size_t n = k.size();
    while (n > 0 && k[n - 1] == '=') n--;
    if (n == 0 || k.size() - n > 3 || !base64ish(k) || k.substr(0, n).find('=') != k.npos) return "";
    for (size_t at = e; at < pub.size();) if (const uint32_t u = js::letter(pub, at); u == '\n' || u == '\r' || u == 0x2028 || u == 0x2029) return "";
    return pub.substr(0, e);
  }
  bool allowed(const std::string &id) const { return w_->h.several ? w_->h.may(id, true) : js::truthy(w_->cfg()["allowPc"]); }

  static int count(const Lines &l) { return int(std::count_if(l.begin(), l.end(), [](const auto &x) { return x.find(" macshare:") != x.npos; })); }
  void look() { // every 15 seconds
    w_->away([this, f = authorized()]() -> Next {
      const bool up = answers(w_->sys.port, 600);
      return [this, up, n = count(split(places::read(f), true))] {
        timer_ = w_->clock.after(15000, [this] { look(); });
        const Json was = login_;
        if (login_.is(up) && n == installed_) return;
        login_ = up, installed_ = n;
        changed();
        if (was.is(false) && up) current(); // Remote Login was just turned on
      };
    });
  }

  // Replaces its line, or takes it out. Every other one stays.
  void write(const std::string &id, const std::string &line, std::function<void(const std::string &error)> done) {
    w_->turn([this, f = authorized(), mark = " macshare:" + plainId(id), line, done = std::move(done)]() -> Next {
      Lines keep;
      for (const auto &l : split(places::read(f), true)) if (!l.empty() && !ends(l, mark)) keep.push_back(l);
      if (!line.empty()) keep.push_back(line);
      const std::string dir = places::dir(f), tmp = f + ".macshare-tmp";
      std::string e = made(dir);
#ifndef _WIN32
      if (e.empty() && ::chmod(dir.c_str(), 0700) != 0) e = fileError(errno, "chmod", dir);
#endif
      if (e.empty()) e = put(tmp, keep.empty() ? "" : joined(keep));
      if (e.empty()) {
        std::error_code c;
        fs::rename(fs::u8path(tmp), fs::u8path(f), c);
        if (c) e = fileError(c.value(), "rename", tmp) + " -> '" + f + "'";
      }
      return [this, e, n = count(keep), done] {
        if (e.empty()) installed_ = n;
        else w_->h.log("[terminal] authorized_keys: " + e);
        done(e);
      };
    });
  }
  void remove(const std::string &id) {
    write(id, "", [this](const std::string &) { changed(); });
  }

  void answer(const std::string &id) {
    const auto k = find(id);
    if (k == keys_.end()) return;
    if (!allowed(id)) {
      remove(id);
      return tell(id, false, "not_allowed");
    }
    write(id, "no-agent-forwarding,no-X11-forwarding " + k->second + " macshare:" + plainId(id), [this, id](const std::string &e) {
      if (!e.empty()) return tell(id, false, "not_allowed");
      w_->away([this, id]() -> Next {
        return [this, id, up = answers(w_->sys.port, 600)] {
          login_ = up;
          changed();
          if (!allowed(id)) return answer(id); // turned off while we looked
          tell(id, up, up ? "" : "remote_login_off");
        };
      });
    });
  }
  void tell(const std::string &id, bool enabled, const std::string &why) {
    w_->away([this, id, enabled, why, dir = w_->file("etc/ssh")]() -> Next {
      Json keys = Json::List{};
      for (const char *t : {"ed25519", "ecdsa", "rsa"}) if (const Lines l = words(places::read(at(dir, std::string("ssh_host_") + t + "_key.pub"))); l.size() > 1) keys.push(l[0] + " " + l[1]);
      Json m{{"t", "ssh.info"}, {"user", w_->sys.user}, {"port", 22}, {"hostKeys", keys}, {"enabled", enabled}};
      if (!why.empty()) m.set("why", why);
      return [this, id, m] { w_->h.send(id, m); };
    });
  }
  void current() { // each that sent its key and is here
    const Lines up = w_->h.several ? w_->h.connected() : Lines{w_->h.selected()};
    Lines ids;
    for (const auto &[id, k] : keys_) if (std::find(up.begin(), up.end(), id) != up.end()) ids.push_back(id);
    for (const auto &id : ids) answer(id);
  }

  std::vector<std::pair<std::string, std::string>>::iterator find(const std::string &id) { return std::find_if(keys_.begin(), keys_.end(), [&](const auto &x) { return x.first == id; }); }

  Json login_; // null: not looked yet
  int installed_ = 0, timer_ = 0;
  std::vector<std::pair<std::string, std::string>> keys_; // device -> the key it sent since we started
};

} // namespace

// ---- nicknames, the same on every computer ----

class TermNames {
public:
  TermNames(std::shared_ptr<Terminals::Way> w, std::function<void(const Lines &ids)> change)
      : w_(std::move(w)), change_(std::move(change)), pool_(w_->h.id, w_->clock.now(), w_->h.pool) {}

  static Json clean(const Json &l) {
    Json o = kNone;
    if (l.kind() != Json::Object) return o;
    // Two computers never share an alias (set() refuses a taken one): a list that comes with one twice keeps the first (PR 995).
    std::set<std::string> taken;
    for (const auto &[id, v] : l.map()) {
      const std::string n = v.kind() == Json::String ? ssh::nickname(v.s()) : "";
      if (idOk(id) && !n.empty() && taken.insert(ssh::aliasFor(n, id)).second) o.set(id, n);
      if (o.map().size() >= 32) break;
    }
    return o;
  }
  Json list() const { return clean(cfg()["list"]); }
  std::string nick(const std::string &id) const { return list()[id].s(); }
  std::string alias(const std::string &id, const std::string &name) const {
    const std::string n = nick(id);
    return ssh::aliasFor(n.empty() ? name : n, id);
  }

  Json set(const std::string &id, const std::string &nick) { // {ok, why?}
    if (!idOk(id)) return no("bad");
    const std::string n = ssh::nickname(nick);
    if (!nick.empty() && n.empty()) return no("bad");
    const Json was = list();
    Json l = was;
    if (!n.empty()) {
      const std::string want = ssh::aliasFor(n, id);
      std::map<std::string, std::string> names{{w_->h.id, w_->h.name}};
      const Json peers = w_->h.peers();
      for (const Json &d : peers.list()) if (!phone(d["os"].s())) names[d["id"].s()] = d["name"].s();
      for (const auto &[other, v] : l.map()) names[other] = v.s();
      for (const auto &[other, name] : names) if (other != id && ssh::aliasFor(name, other) == want) return no("taken");
      l.set(id, n);
    } else l.erase(id);
    keep(l, std::max(double(w_->clock.now()), js::number(cfg()["at"]) + 1));
    publish();
    change_(differ(was, l));
    return Json{{"ok", true}};
  }

  void publish() {
    const Json &g = cfg();
    if (js::truthy(g["at"])) pool_.publish(Json{{"t", "term.names"}, {"list", clean(g["list"])}, {"at", g["at"]}});
  }
  void heard(const Json &m, const std::string &from) {
    if (const auto p = w_->h.peer(from); p && phone(p->os)) return;
    const auto r = pool_.receive(from, m);
    if (!r || (*r)["o"].is(w_->h.id)) return;
    const double at = js::number(m["at"]), ours = js::number(cfg()["at"]);
    if (at <= ours) {
      if (at < ours) publish(); // ours is newer: theirs catches up
      return;
    }
    const Json was = list(), l = clean(m["list"]);
    keep(l, at);
    change_(differ(was, l));
  }
  static bool phone(const std::string &os) { return os == "android" || os == "ios"; }

private:
  static bool idOk(const std::string &id) { return !id.empty() && id.size() <= 64 && std::all_of(id.begin(), id.end(), [](char c) { return word(c) || c == '_' || c == '-'; }); }
  static Json no(const char *why) { return Json{{"ok", false}, {"why", why}}; }
  static Lines differ(const Json &a, const Json &b) {
    Lines o;
    for (const auto &[id, v] : a.map()) if (!b[id].is(v.s())) o.push_back(id);
    for (const auto &[id, v] : b.map()) if (!a.has(id)) o.push_back(id);
    return o;
  }
  const Json &cfg() const { return w_->h.settings()["termNames"]; }
  void keep(const Json &l, double at) { w_->h.keep("termNames", Json{{"list", l}, {"at", at}}); }

  const std::shared_ptr<Terminals::Way> w_;
  const std::function<void(const Lines &)> change_;
  clip::Pool pool_;
};

// ---- together ----

Terminals::Terminals(Clock &clock, TermSystem sys, Hooks h) : way_(std::make_shared<Way>(clock, std::move(sys), std::move(h))) {
  Way &w = *way_;
  // Older versions wrote a `macshare` command; `ssh twindesk` replaces it.
  if (!w.mac) w.turn([f = w.win ? at(at(w.sys.data, "bin"), "macshare.cmd") : at(at(at(w.sys.home, ".local"), "bin"), "macshare"), win = w.win]() -> Next {
    if (win || places::read(f).find("written by the TwinDesk app") != std::string::npos) drop(f);
    return {};
  });
  if (w.mac) here_ = std::make_unique<HereMac>(way_);
  else here_ = std::make_unique<HereWindow>(way_);
  if (w.h.several) names_ = std::make_unique<TermNames>(way_, [this](const Lines &ids) { renamed(ids); });
  else there_.emplace_back("", w.mac ? std::unique_ptr<TermThere>(std::make_unique<ThereMac>(way_, "", ssh::kAlias)) : std::make_unique<ThereWindow>(way_, "", ssh::kAlias));
}
Terminals::~Terminals() { way_->alive = false; }

TermThere *Terminals::there(const std::string &id) const {
  for (const auto &x : there_) if (x.first == id || !way_->h.several) return x.second.get();
  return nullptr;
}
TermThere *Terminals::shown() const { return there(way_->h.selected()); }

void Terminals::renamed(const std::vector<std::string> &ids) {
  for (const auto &id : ids) {
    TermThere *const u = there(id);
    const auto p = u ? way_->h.peer(id) : std::nullopt;
    if (p) u->rename(names_->alias(id, p->name));
  }
  way_->h.push();
}

void Terminals::welcome(const std::string &id) {
  const auto p = way_->h.peer(id);
  here_->welcome(id);
  if (names_) names_->publish();
  if (way_->h.several && !there(id) && p && !TermNames::phone(p->os) && !id.empty()) {
    const std::string alias = names_->alias(id, p->name);
    there_.emplace_back(id, way_->mac ? std::unique_ptr<TermThere>(std::make_unique<ThereMac>(way_, id, alias)) : std::make_unique<ThereWindow>(way_, id, alias));
  }
  if (TermThere *const u = there(id)) u->welcome();
}
void Terminals::transport(const std::string &id) { if (TermThere *const u = there(id)) u->transport(); }
void Terminals::closed(const std::string &id) {
  here_->closed(id);
  if (TermThere *const u = there(id)) u->closed();
}
void Terminals::selected(const std::string &id) {
  if (!way_->h.several) return;
  if (TermThere *const u = there(id)) u->takeDefault();
  else way_->turn([home = way_->sys.home]() -> Next { ssh::setHost(home, nullptr); return {}; });
}

bool Terminals::message(const Json &m, const std::string &from) {
  if (m["t"].is("ssh.key")) here_->key(m, from);
  else if (m["t"].is("ssh.forget")) here_->gone(from);
  else if (m["t"].is("term.names")) { if (names_) names_->heard(m, from); }
  else if (m["t"].is("ssh.info")) { if (TermThere *const u = there(from)) u->info(m); }
  else return false;
  return true;
}

void Terminals::apply(bool there) {
  here_->apply();
  if (there) for (const auto &x : there_) x.second->apply();
}
void Terminals::forget(const std::string &id) { here_->forget(id); }

bool Terminals::act(const std::string &name, const Json &args, std::function<void(Json)> done) {
  if (name == "openTerminal" || name == "openPcShell") { if (TermThere *const u = shown()) u->open(); }
  else if (name == "setupSshd") here_->setup();
  else if (name == "termMesh") {
    const Json &o = args.at(0);
    if (o["nick"]["id"].kind() == Json::String) {
      const Json r = names_ ? names_->set(o["nick"]["id"].s(), js::truthy(o["nick"]["name"]) ? js::str(o["nick"]["name"]) : "") : Json{{"ok", false}, {"why", "bad"}};
      way_->h.push();
      return done(r), true;
    }
    if (o["answer"]["id"].kind() == Json::String) {
      if (way_->h.answer) way_->h.answer(o["answer"]["id"].s(), o["answer"]["yes"].yes());
      way_->h.push();
    }
  } else return false;
  done(Json());
  return true;
}

Json Terminals::view() const {
  Json o = kNone;
  const Json cfg = way_->cfg();
  for (const auto &[k, v] : cfg.map()) o.set(k, v);
  const TermThere *const u = shown();
  if (way_->mac) {
    here_->view(o);
    o.set("toPc", u ? u->view() : Json{{"ready", false}, {"why", Json()}, {"user", Json()}, {"alias", ssh::kAlias}});
    return o;
  }
  const Json v = u ? u->view() : Json{{"status", "no_mac"}, {"message", ""}, {"user", Json()}, {"command", std::string("ssh ") + ssh::kAlias}};
  for (const auto &[k, x] : v.map()) o.set(k, x);
  here_->view(o);
  return o;
}

Json Terminals::mesh() const {
  if (!way_->h.several) return Json();
  const Hooks &h = way_->h;
  Json list = Json::List{}, asks = Json::List{};
  const Json all = h.asks ? h.asks() : Json(), peers = h.peers();
  const auto short8 = [](const std::string &id) { return js::cut(id, 8); };
  for (const Json &d : peers.list()) {
    const std::string id = d["id"].s(), name = d["name"].s();
    if (id.empty() || id == h.id || TermNames::phone(d["os"].s()) || list.list().size() >= 32) continue;
    const TermThere *const u = there(id);
    Json x{{"id", id}, {"name", name.empty() ? short8(id) : name}, {"nick", names_->nick(id)}, {"alias", names_->alias(id, name)}, {"connected", js::truthy(d["connected"])},
      {"here", h.may(id, true)}, {"there", h.may(id, false)}, {"ready", false}, {"why", ""}, {"asked", false}};
    if (u) {
      const Json at = u->unit();
      x.set("ready", at["ready"]), x.set("why", at["why"]);
    }
    for (const Json &a : all.list()) if (a["feature"].is("terminal") && a["id"].is(id)) x.set("asked", true);
    list.push(x);
  }
  for (const Json &a : all.list()) {
    if (!a["feature"].is("terminal")) continue;
    std::string name;
    for (const Json &d : list.list()) if (d["id"].is(a["id"].s())) name = d["name"].s();
    asks.push(Json{{"id", a["id"]}, {"name", name.empty() ? short8(a["id"].s()) : name}, {"at", a["at"]}});
  }
  return Json{{"me", Json{{"id", h.id}, {"name", h.name}, {"nick", names_->nick(h.id)}, {"alias", names_->alias(h.id, h.name)}}}, {"devices", list}, {"asks", asks}};
}

bool ssh::answers(int port, int ms) { return td::answers(port, ms); }

std::vector<std::vector<std::string>> terminalWays(const std::string &os, const std::string &title, const std::vector<std::string> &command) {
  const auto with = [&](Lines l) { return l.insert(l.end(), command.begin(), command.end()), l; };
  if (os == "win32") {
    std::string name;
    for (const char c : title) if (!strchr("\"&|<>^;", c)) name += c; // ; begins another tab there
    return {with({"wt.exe", "--title", name}), with({"cmd.exe", "/c", "start", ""})};
  }
  if (os == "darwin") {
    std::string line;
    for (const std::string &x : command) {
      const bool plain = !x.empty() && std::all_of(x.begin(), x.end(), [](char c) { return word(c) || strchr("-./:@", c); });
      std::string q = x;
      for (size_t at = 0; !plain && (at = q.find('\'', at)) != q.npos; at += 4) q.replace(at, 1, "'\\''");
      line += (line.empty() ? "" : " ") + (plain ? x : "'" + q + "'");
    }
    std::string said;
    for (const char c : line) said += c == '"' || c == '\\' ? std::string("\\") + c : std::string(1, c);
    return {{"/usr/bin/osascript", "-e", "tell application \"Terminal\" to do script \"" + said + "\"", "-e", "tell application \"Terminal\" to activate"}};
  }
  static const std::vector<Lines> kTerminals = { // what goes before the command
    {"x-terminal-emulator", "-e"}, {"gnome-terminal", "--"}, {"kgx", "--"}, {"ptyxis", "--"}, {"konsole", "-e"},
    {"xfce4-terminal", "-x"}, {"mate-terminal", "-x"}, {"tilix", "-e"}, {"kitty"}, {"alacritty", "-e"},
    {"wezterm", "start", "--"}, {"foot"}, {"xterm", "-e"}};
  for (const Lines &t : kTerminals) if (which(t[0], "/usr/bin:/bin")) return {with(t)};
  return {};
}

} // namespace td
