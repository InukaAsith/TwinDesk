// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "wifi.h"
#include <algorithm>
#include <cerrno>
#include <chrono>
#include <csignal>
#include <cstring>
#include <fcntl.h>
#include <filesystem>
#include <fstream>
#include <poll.h>
#include <pwd.h>
#include <spawn.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

#ifdef __APPLE__ // it has no pipe2
static int pipe2(int *p, int) {
  if (pipe(p)) return -1;
  return fcntl(p[0], F_SETFD, FD_CLOEXEC), fcntl(p[1], F_SETFD, FD_CLOEXEC), 0;
}
#endif

namespace td {

namespace fs = std::filesystem;
namespace {

const char *const kHost = "TwinDesk host", *const kJoin = "TwinDesk link";
constexpr int kJoinMs = 45000;
constexpr size_t kOutput = 1024 * 1024;

int64_t now() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
bool space(char c) { return c == ' ' || (c >= '\t' && c <= '\r'); }
std::string trim(const std::string &s) {
  size_t a = 0, b = s.size();
  while (a < b && space(s[a])) a++;
  while (b > a && space(s[b - 1])) b--;
  return s.substr(a, b - a);
}
std::vector<std::string> split(const std::string &s) { // into lines
  std::vector<std::string> o;
  size_t at = 0;
  for (size_t e; (e = s.find('\n', at)) != std::string::npos; at = e + 1) o.push_back(s.substr(at, e - at));
  o.push_back(s.substr(at));
  return o;
}
bool has(const std::string &out, const std::string &end) { // a line that ends so
  for (const std::string &l : split(out)) {
    const std::string t = trim(l);
    if (t.size() >= end.size() && t.compare(t.size() - end.size(), end.size(), end) == 0) return true;
  }
  return false;
}
std::string at(const std::vector<std::string> &l, size_t k) { return k < l.size() ? l[k] : ""; }
bool exists(const std::string &file) { return access(file.c_str(), F_OK) == 0; }
std::string user() {
  passwd pw{}, *r = nullptr;
  std::vector<char> b(16384);
  return getpwuid_r(getuid(), &pw, b.data(), b.size(), &r) == 0 && r ? r->pw_name : "";
}

// shared/pkexec.js: an app that was started so that nothing it starts may gain rights asks the user's systemd to.
std::vector<std::string> mayAsk(std::vector<std::string> command) {
  if (command[0] != "pkexec") return command;
  std::ifstream f("/proc/self/status");
  bool held = false;
  for (std::string l; std::getline(f, l);) if (l.rfind("NoNewPrivs:", 0) == 0) held = trim(l.substr(11)) == "1";
  if (!held) return command;
  for (const char *by : {"/usr/bin/systemd-run", "/bin/systemd-run", "/run/current-system/sw/bin/systemd-run"}) if (exists(by)) {
    std::vector<std::string> o{by, "--user", "--wait", "--pipe", "--collect", "--quiet", "--"};
    o.insert(o.end(), command.begin(), command.end());
    return o;
  }
  return command;
}

struct Folder { // for one file only we can read, gone after
  std::string path;
  Folder() {
    std::string t = (fs::temp_directory_path() / "twindesk-XXXXXX").string();
    if (mkdtemp(t.data())) path = t;
  }
  ~Folder() {
    std::error_code e;
    if (!path.empty()) fs::remove_all(path, e);
  }
};

} // namespace

thread_local Wifi::Task *Wifi::me_ = nullptr;

std::string Wifi::defaultTool() {
  if (const char *t = getenv("TWINDESK_WIFIAP"); t && *t) return t;
  const char *nix = "/run/wrappers/bin/twindesk-wifiap";
  return exists(nix) ? nix : "/usr/local/libexec/twindesk-wifiap";
}

// ---- taking turns ----

Wifi::Wifi(Loop &loop, Options o) : loop_(loop), o_(std::move(o)) {
  if (pipe(wake_) == 0) for (const int fd : wake_) fcntl(fd, F_SETFD, FD_CLOEXEC);
  // Left over from a run that didn't end well: nobody needs them.
  for (const char *name : {kHost, kJoin}) go([this, name] { nmcli({"connection", "delete", "id", name}, 8000); });
  refresh();
}
Wifi::~Wifi() {
  *alive_ = false;
  {
    std::lock_guard<std::mutex> l(m_);
    stopping_ = true;
    if (wake_[1] >= 0) ::close(wake_[1]);
  }
  turn_.notify_all();
  for (Task &t : tasks_) t.thread.join();
  if (wake_[0] >= 0) ::close(wake_[0]);
}

void Wifi::go(std::function<void()> fn) {
  if (me_) return begin(me_->lock, std::move(fn));
  std::unique_lock<std::mutex> l(m_);
  for (auto t = tasks_.begin(); t != tasks_.end();) {
    if (!t->over) {
      ++t;
      continue;
    }
    t->thread.join(); // it has nothing left to do
    t = tasks_.erase(t);
  }
  begin(l, std::move(fn));
}
void Wifi::begin(std::unique_lock<std::mutex> &l, std::function<void()> fn) {
  if (stopping_) return;
  Task &t = tasks_.emplace_back();
  running_++;
  t.thread = std::thread([this, &t, fn = std::move(fn)] {
    t.lock = std::unique_lock<std::mutex>(m_);
    me_ = &t;
    try {
      fn();
    } catch (const Failed &) {
    } catch (const Stopped &) {
    }
    t.over = true;
    park(t);
    t.lock.unlock();
  });
  if (me_) turn_.wait(l, [&] { return t.parked || stopping_; });
  else turn_.wait(l, [&] { return !running_ || stopping_; });
}
void Wifi::park(Task &t) {
  t.parked = true, t.turn = false;
  running_--;
  turn_.notify_all();
}
void Wifi::away(const std::function<void()> &wait) {
  Task &t = *me_;
  if (stopping_) throw Stopped{};
  park(t);
  t.lock.unlock();
  wait();
  t.lock.lock();
  if (stopping_) throw Stopped{};
  loop_.post([this, &t, alive = alive_] {
    if (!*alive) return;
    std::unique_lock<std::mutex> l(m_);
    t.parked = false, t.turn = true;
    running_++;
    turn_.notify_all();
    turn_.wait(l, [&] { return !running_; });
  });
  turn_.wait(t.lock, [&] { return t.turn || stopping_; });
  if (stopping_) throw Stopped{};
}
void Wifi::sleep(int ms) {
  away([&] {
    pollfd p{wake_[0], POLLIN, 0};
    poll(&p, 1, std::max(1, ms / o_.hurry));
  });
}
void Wifi::say(std::function<void()> fn) {
  if (!stopping_) loop_.post(std::move(fn));
}
void Wifi::changed() {
  if (o_.onChange) say(o_.onChange);
}
void Wifi::radio(const std::function<void()> &fn) {
  const int mine = tickets_++;
  if (serving_ != mine) {
    queue_.insert(mine);
    park(*me_);
    turn_.wait(me_->lock, [&] { return serving_ == mine || stopping_; });
    me_->parked = false;
    if (stopping_) throw Stopped{};
  }
  struct Next {
    Wifi &w;
    ~Next() { w.serving_++, w.running_ += int(w.queue_.erase(w.serving_)), w.turn_.notify_all(); }
  } next{*this};
  fn();
}

// ---- other programs ----

std::string Wifi::exec(Args command, int ms, bool nm) {
  command = mayAsk(std::move(command));
  std::string line, out, err;
  for (const auto &a : command) line += (line.empty() ? "" : " ") + a;
  int so[2] = {-1, -1}, se[2] = {-1, -1}, status = -1, failed = 0;
  pid_t pid = -1;
  if (pipe2(so, O_CLOEXEC) == 0 && pipe2(se, O_CLOEXEC) == 0) {
    posix_spawn_file_actions_t to;
    posix_spawn_file_actions_init(&to);
    posix_spawn_file_actions_addopen(&to, 0, "/dev/null", O_RDONLY, 0);
    posix_spawn_file_actions_adddup2(&to, so[1], 1);
    posix_spawn_file_actions_adddup2(&to, se[1], 2);
    std::vector<char *> argv, env;
    for (auto &a : command) argv.push_back(a.data());
    argv.push_back(nullptr);
    std::string c = "LC_ALL=C";
    for (char **e = environ; *e; e++) if (!nm || strncmp(*e, "LC_ALL=", 7) != 0) env.push_back(*e);
    if (nm) env.push_back(c.data());
    env.push_back(nullptr);
    failed = posix_spawnp(&pid, argv[0], &to, nullptr, argv.data(), env.data());
    posix_spawn_file_actions_destroy(&to);
  } else failed = errno;
  for (const int fd : {so[1], se[1]}) if (fd >= 0) ::close(fd);
  if (failed) {
    for (const int fd : {so[0], se[0]}) if (fd >= 0) ::close(fd);
    away([] {});
    throw Failed{"spawn " + command[0] + (failed == ENOENT ? " ENOENT" : std::string(" ") + strerror(failed)), -1};
  }
  const auto wait = [&] {
    pollfd p[3] = {{so[0], POLLIN, 0}, {se[0], POLLIN, 0}, {wake_[0], POLLIN, 0}};
    bool killed = false;
    for (int64_t end = now() + ms; p[0].fd >= 0 || p[1].fd >= 0;) {
      const int64_t left = end - now();
      if (left <= 0) {
        kill(pid, killed ? SIGKILL : SIGTERM); // what it started may still hold its output
        if (killed) break;
        killed = true, end = now() + 2000;
        continue;
      }
      if (poll(p, 3, int(left)) < 0 && errno != EINTR) break;
      if (p[2].revents) break; // the app ends: it goes on without us
      for (int k = 0; k < 2; k++) if (p[k].fd >= 0 && p[k].revents) {
        char b[8192];
        std::string &to = k ? err : out;
        const ssize_t n = ::read(p[k].fd, b, sizeof b);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) p[k].fd = -1;
        else if (to.size() < kOutput) to.append(b, size_t(n));
      }
    }
    for (const int fd : {so[0], se[0]}) ::close(fd);
    while (!p[2].revents && waitpid(pid, &status, 0) < 0 && errno == EINTR) {}
    if (killed) status = SIGTERM;
  };
  away(wait);
  if (status == 0) return nm ? out : trim(out);
  std::string why = !err.empty() ? err : nm && !out.empty() ? out : "Command failed: " + line;
  why = split(trim(why)).back();
  if (nm && why.rfind("Error:", 0) == 0) why = trim(why.substr(6));
  throw Failed{nm && why.empty() ? "nmcli failed" : why, WIFEXITED(status) ? WEXITSTATUS(status) : -1};
}
std::string Wifi::nmcli(Args args, int ms) {
  args.insert(args.begin(), "nmcli");
  return exec(std::move(args), ms, true);
}
std::string Wifi::tried(Args command, int ms, bool nm) {
  try {
    return nm ? nmcli(std::move(command), ms) : run(std::move(command), ms);
  } catch (const Failed &) {
    return "";
  }
}
// nmcli -t: fields split on ':'; one inside a field, or a '\', has a '\' before it.
std::vector<std::string> Wifi::fields(const std::string &line) {
  std::vector<std::string> o{""};
  for (size_t k = 0; k < line.size(); k++) {
    if (line[k] == '\\' && k + 1 < line.size()) o.back() += line[++k];
    else if (line[k] == ':') o.push_back("");
    else o.back() += line[k];
  }
  return o;
}
// `nmcli connection up` with the network's password from a file only we can read.
void Wifi::up(const std::string &name, const std::string &pass, const std::string &ifname, int wait) {
  const Folder dir;
  const std::string file = dir.path + "/pass", text = "802-11-wireless-security.psk:" + pass + "\n";
  const int fd = dir.path.empty() ? -1 : open(file.c_str(), O_CREAT | O_EXCL | O_WRONLY | O_CLOEXEC, 0600);
  const bool ok = fd >= 0 && write(fd, text.data(), text.size()) == ssize_t(text.size());
  const std::string why = ok ? "" : strerror(errno);
  if (fd >= 0) ::close(fd);
  if (!ok) throw Failed{why, -1};
  Args a{"--wait", std::to_string(wait), "connection", "up", "id", name};
  if (!ifname.empty()) a.insert(a.end(), {"ifname", ifname});
  a.insert(a.end(), {"passwd-file", file});
  nmcli(std::move(a), (wait + 5) * 1000);
}

// ---- the tool that makes a second interface ----

bool Wifi::installed() const { return exists(o_.tool); }
Json Wifi::side() {
  const bool keep = o_.keepWifi && o_.keepWifi();
  std::lock_guard<std::mutex> l(m_);
  return Json{{"possible", both_}, {"ready", both_ && current()}, {"current", current()}, {"keep", keep}, {"setup", setup_}};
}
void Wifi::bleTimeout() {
  go([this] { doBleTimeout(); });
}
// Bluetooth LE links we open: 5 s of silence before they drop. Only with the tool already set up: no prompt.
void Wifi::doBleTimeout() {
  if (!current()) return;
  std::string error;
  try {
    run({o_.tool, "bletimeout"}, 5000);
  } catch (const Failed &e) {
    error = e.what;
  }
  if (error != bleError_ && !error.empty()) log("Bluetooth timeout: " + error);
  bleError_ = error;
}
std::string Wifi::askVersion() {
  const std::string v = installed() ? tried({o_.tool, "version"}, 5000, false) : "";
  version_ = v;
  return v;
}
bool Wifi::haveTool() {
  if (installed() && askVersion() == kVersion) return true;
  return setup_ != "declined" && doSetup();
}
void Wifi::setup(std::function<void(bool)> done) {
  go([this, done] {
    const bool ok = doSetup();
    if (done) say([done, ok] { done(ok); });
  });
}
bool Wifi::doSetup() {
  if (setup_ == "asking") return false;
  setup_ = "asking";
  changed();
  bool ok = false;
  try {
    // Copied out first: root can't read an AppImage's mount.
    const Folder dir;
    const std::string src = dir.path + "/twindesk-wifiap";
    std::error_code e;
    if (dir.path.empty()) throw Failed{strerror(errno), -1};
    if (fs::copy_file(o_.toolSource, src, e); e) throw Failed{e.message(), -1};
    chmod(src.c_str(), 0755);
    run({"pkexec", "/bin/sh", "-c", "install -D -o root -g root -m 0755 \"$0\" " + o_.tool + " && setcap cap_net_admin+ep " + o_.tool, src}, 120000);
    setup_.clear();
    askVersion();
    go([this] { doBleTimeout(); });
    ok = true;
  } catch (const Failed &e) {
    setup_ = e.code == 126 || e.code == 127 ? "declined" : e.what.empty() ? "failed" : e.what; // the prompt was dismissed; not allowed
    log("setup: " + setup_);
  }
  changed();
  return ok;
}
// Can this adapter host beside its network? Asked once for each.
void Wifi::checkBoth(const std::string &dev) {
  if (dev.empty() || dev == bothDev_) return;
  bothDev_ = dev;
  both_ = tried({exists(o_.toolSource) ? o_.toolSource : o_.tool, "check", dev}, 8000, false) == "yes";
}

// ---- what this computer can do ----

void Wifi::refresh(std::function<void(bool)> done) {
  go([this, done] {
    const bool other = doRefresh();
    if (done) say([done, other] { done(other); });
  });
}
bool Wifi::doRefresh() {
  const auto all = [this] { return std::to_string(ok_) + std::to_string(apOk_) + std::to_string(both_) + std::to_string(band5_); };
  const std::string was = all();
  std::string dev;
  bool busy = false;
  for (const std::string &line : split(tried({"-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device"}, 8000, true))) {
    const auto f = fields(line);
    const std::string d = at(f, 0), state = at(f, 2), conn = at(f, 3);
    if (at(f, 1) != "wifi" || state == "unavailable" || state == "unmanaged") continue;
    if (!dev.empty() && d != dev_) continue;
    dev = d;
    busy = state.rfind("connect", 0) == 0 && conn != kHost && conn != kJoin; // on its own network, or getting there
  }
  dev_ = dev;
  ok_ = !dev.empty();
  apOk_ = false;
  busy_ = busy;
  if (ok_) {
    const std::string props = tried({"-t", "-f", "WIFI-PROPERTIES", "device", "show", dev}, 8000, true);
    apOk_ = has(props, ".AP:yes");
    band5_ = !has(props, ".5GHZ:no");
    if (apOk_) checkBoth(dev);
    if (!version_) askVersion();
    if (!cleaned_ && both_ && installed()) {
      cleaned_ = true;
      tried({o_.tool, "del", dev}, 8000, false);
    }
  }
  return was != all();
}

// Hosting beside the adapter's network: the second interface's name, or "": on the adapter itself.
std::string Wifi::aside() {
  if (!busy_ || !both_ || !o_.keepWifi || !o_.keepWifi() || !joined_.empty() || !haveTool()) return "";
  const auto name = [this]() -> std::string {
    const std::string idx = run({o_.tool, "add", dev_}, 8000);
    sleep(1000); // udev may rename it
    std::error_code e;
    for (const auto &n : fs::directory_iterator("/sys/class/net", e)) {
      std::ifstream f(n.path() / "ifindex");
      std::string l;
      if (std::getline(f, l) && trim(l) == idx) return n.path().filename().string();
    }
    throw Failed{"it went", -1};
  };
  try {
    std::string vif;
    try {
      vif = name();
    } catch (const Failed &e) {
      std::string low = e.what;
      for (char &c : low) c = c >= 'A' && c <= 'Z' ? char(c + 32) : c;
      if (low.find("not permitted") == std::string::npos || !doSetup()) throw; // installed without the capability (a copy)
      vif = name();
    }
    for (int k = 0; k < 20; k++) { // NetworkManager picks it up
      std::string state;
      bool there = false;
      for (const std::string &l : split(tried({"-t", "-f", "DEVICE,STATE", "device"}, 5000, true))) if (const auto f = fields(l); !there && f[0] == vif) there = true, state = at(f, 1);
      if (there && state == "unmanaged") tried({"device", "set", vif, "managed", "yes"}, 5000, true);
      else if (there && state.find("unavailable") == std::string::npos) return vif;
      sleep(250);
    }
    throw Failed{"NetworkManager didn’t take " + vif, -1};
  } catch (const Failed &e) {
    log("hosting beside the network: " + e.what);
    tried({o_.tool, "del", dev_}, 8000, false);
    return "";
  }
}
// The channel the adapter is on: the access point beside it has to use the same one.
std::optional<Wifi::Channel> Wifi::channel() {
  for (const std::string &l : split(tried({"-t", "-f", "IN-USE,CHAN,FREQ", "device", "wifi", "list", "ifname", dev_, "--rescan", "no"}, 8000, true))) {
    if (l.empty() || l[0] != '*') continue;
    const auto f = fields(l);
    return Channel{atoi(at(f, 1).c_str()), atoi(at(f, 2).c_str()) >= 4900 ? "a" : "bg"};
  }
  return std::nullopt;
}
// The Wi-Fi connection the adapter is on now (not ours), to go back to after.
std::string Wifi::network() {
  for (const std::string &l : split(tried({"-t", "-f", "NAME,TYPE,DEVICE", "connection", "show", "--active"}, 8000, true))) {
    const auto f = fields(l);
    if (at(f, 1) == "802-11-wireless" && (dev_.empty() || at(f, 2) == dev_) && f[0] != kJoin && f[0] != kHost) return f[0];
  }
  return "";
}
void Wifi::back() {
  if (!holds_.empty()) return;
  if (!previous_.empty()) go([this, to = previous_] { nmcli({"connection", "up", "id", to}, 30000); });
  previous_.clear();
}

// ---- hosting ----

void Wifi::host(const std::string &ssid, const std::string &pass, Done done) {
  go([this, ssid, pass, done] {
    std::string error;
    try {
      doHost(ssid, pass);
    } catch (const Failed &e) {
      error = e.what;
    }
    say([done, error] { done(error); });
  });
}
void Wifi::doHost(const std::string &ssid, const std::string &pass) {
  hold("host");
  vif_ = aside();
  const std::optional<Channel> ch = vif_.empty() ? std::nullopt : channel();
  if (vif_.empty()) if (const std::string on = network(); !on.empty()) previous_ = on; // else straight from joining: still the one before
  const std::string ifname = vif_.empty() ? dev_ : vif_;
  log("hosting " + ssid + " on " + (ifname.empty() ? "any adapter" : ifname) + (vif_.empty() ? "" : " beside the network (channel " + (ch ? std::to_string(ch->chan) : "?") + ")"));
  try {
    tried({"connection", "delete", "id", kHost}, 8000, true);
    Args a{"connection", "add", "type", "wifi", "ifname", ifname.empty() ? "*" : ifname, "con-name", kHost, "autoconnect", "no", "ssid", ssid,
      "connection.permissions", "user:" + user(), "802-11-wireless.mode", "ap", "802-11-wireless.band", ch ? ch->band : "bg"};
    if (ch && ch->chan) a.insert(a.end(), {"802-11-wireless.channel", std::to_string(ch->chan)});
    a.insert(a.end(), {"ipv4.method", "shared", "ipv6.method", "ignore", "wifi-sec.key-mgmt", "wpa-psk", "wifi-sec.proto", "rsn", "wifi-sec.pairwise", "ccmp", "wifi-sec.group", "ccmp", "wifi-sec.psk-flags", "2"});
    nmcli(std::move(a));
    up(kHost, pass, ifname, 30);
  } catch (const Failed &e) {
    const std::string why = e.what;
    doUnhost();
    throw Failed{"Couldn’t start the Wi-Fi network: " + why, -1};
  }
}
void Wifi::unhost(std::function<void()> done) {
  go([this, done] {
    doUnhost();
    if (done) say(done);
  });
}
void Wifi::doUnhost() {
  tried({"connection", "delete", "id", kHost}, 10000, true);
  if (!vif_.empty()) {
    vif_.clear();
    tried({o_.tool, "del", dev_}, 8000, false);
  }
  release("host");
  back();
}

// ---- joining ----

void Wifi::join(const std::string &ssid, const std::string &pass, Done done) {
  go([this, ssid, pass, done] {
    std::string error;
    try {
      doJoin(ssid, pass);
    } catch (const Failed &e) {
      error = e.what;
    }
    say([done, error] { done(error); });
  });
}
void Wifi::doJoin(const std::string &ssid, const std::string &pass) {
  hold("join");
  if (const std::string on = network(); !on.empty()) previous_ = on; // else straight from hosting: still the one before
  tried({"connection", "delete", "id", kJoin}, 8000, true);
  try {
    nmcli({"connection", "add", "type", "wifi", "ifname", dev_.empty() ? "*" : dev_, "con-name", kJoin, "autoconnect", "no", "ssid", ssid,
      "connection.permissions", "user:" + user(), "ipv6.method", "ignore", "wifi-sec.key-mgmt", "wpa-psk", "wifi-sec.psk-flags", "2"});
  } catch (const Failed &e) {
    const std::string why = e.what;
    doLeave();
    throw Failed{"Couldn’t join it: " + why, -1};
  }
  joined_ = ssid;
  std::string last;
  bool seen = false;
  for (const int64_t until = now() + kJoinMs / o_.hurry; now() < until;) {
    // Only once a scan shows it (a group that just came up takes a moment): asked to connect while it isn't there,
    // NetworkManager scans by itself, and the next try interrupts that.
    if (!visible(ssid)) {
      sleep(1500);
      continue;
    }
    seen = true;
    try {
      up(kJoin, pass, dev_, 20);
      sleep(1500); // let the route settle before discovery looks
      return;
    } catch (const Failed &e) {
      last = e.what;
      sleep(2000);
    }
  }
  doLeave();
  if (!seen) throw Failed{std::string("this computer’s Wi-Fi never saw it") + (band5_ ? "" : " (its adapter is 2.4 GHz only)"), -1};
  throw Failed{"NetworkManager didn’t connect to it" + (last.empty() ? "" : " (" + last + ")"), -1};
}
bool Wifi::visible(const std::string &ssid) {
  Args a{"-t", "-f", "SSID", "device", "wifi", "list"};
  if (!dev_.empty()) a.insert(a.end(), {"ifname", dev_});
  a.insert(a.end(), {"--rescan", "yes"});
  for (const std::string &l : split(tried(std::move(a), 15000, true))) if (fields(l)[0] == ssid) return true;
  return false;
}
void Wifi::leave(std::function<void()> done) {
  go([this, done] {
    doLeave();
    if (done) say(done);
  });
}
void Wifi::doLeave() {
  joined_.clear();
  tried({"connection", "delete", "id", kJoin}, 10000, true);
  release("join");
  back();
}

// Wi-Fi on while hosting or joining, and off again once neither needs it, when it was off.
void Wifi::hold(const char *who) {
  radio([&] {
    if (holds_.count(who)) return;
    if (holds_.empty()) {
      wasOff_ = trim(tried({"radio", "wifi"}, 5000, true)) == "disabled";
      if (wasOff_) {
        nmcli({"radio", "wifi", "on"}, 10000);
        sleep(3000); // the adapter comes back and scans
        doRefresh();
      }
    }
    holds_.insert(who);
  });
}
void Wifi::release(const char *who) {
  radio([&] {
    if (!holds_.erase(who) || !holds_.empty() || !wasOff_) return;
    wasOff_ = false;
    tried({"radio", "wifi", "off"}, 10000, true);
  });
}

} // namespace td
