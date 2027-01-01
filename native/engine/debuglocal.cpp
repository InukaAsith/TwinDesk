// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "debuglocal.h"
#include "crypto.h"
#include "jsregex.h"
#include "netif.h"
#include <chrono>
#include <fstream>
#include <openssl/evp.h>
#ifdef _WIN32
#include <psapi.h>
#else
#include <netdb.h>
#include <sys/utsname.h>
#ifdef __APPLE__
#include <mach/mach.h>
#include <sys/sysctl.h>
#else
#include <sys/sysinfo.h>
#endif
#endif

namespace td {

namespace fs = std::filesystem;

namespace {
constexpr size_t kOut = 1024 * 1024; // of an output
constexpr double kPutMost = 1024.0 * 1024 * 1024; // an installer
constexpr int64_t kGrant = 10 * 60 * 1000; // one received whole may be installed that long after, switch or not
constexpr int kPutIdle = 2 * 60 * 1000; // let go after that long without a piece
constexpr int kDiag = 60000, kRunMost = 120000;
const char *const kLogs[] = {"TwinDesk.log", "TwinDesk.1.log", "TwinDesk.2.log", "crash.log", "crash.1.log", "link-stats.log", "link-stats.1.log"};

DebugAnswer fail(const std::string &e) { return {{}, "", e}; }
std::string join(const std::vector<std::string> &l, const char *by, size_t from = 0) {
  std::string o;
  for (size_t k = from; k < l.size(); k++) o += (k > from ? by : "") + l[k];
  return o;
}
std::string tail(std::string s) { // trimEnd()
  const std::string t = js::trim(s);
  const size_t at = t.empty() ? std::string::npos : s.rfind(t);
  return at == std::string::npos ? "" : s.substr(0, at + t.size());
}
template <class F> void lines(std::string_view s, F fn) { // split('\n')
  for (size_t k = 0;;) {
    const size_t end = s.find('\n', k);
    fn(s.substr(k, end == s.npos ? s.npos : end - k));
    if (end == s.npos) return;
    k = end + 1;
  }
}
template <class F> std::string keep(std::string_view s, F fn) { // filter, and join('\n')
  std::string o;
  bool any = false;
  lines(s, [&](std::string_view l) {
    if (!fn(l)) return;
    if (any) o += '\n';
    any = true, o += l;
  });
  return o;
}
bool absolute(const std::string &s) { return !s.empty() && s[0] == '/'; }
bool there(const std::string &name) { // on the PATH
#ifdef _WIN32
  constexpr char by = ';';
#else
  constexpr char by = ':';
#endif
  const char *path = getenv("PATH");
  std::string all = path ? path : "", one;
  all += by;
  for (const char c : all) {
    if (c != by) { one += c; continue; }
    std::error_code e;
    if (!one.empty() && fs::is_regular_file(fs::u8path(one) / name, e)) return true;
    one.clear();
  }
  return false;
}
// Windows' console tools write in the OEM code page, not UTF-8.
std::string decoded(const std::string &b) {
  std::string s = js::utf8(b);
#ifdef _WIN32
  if (s != b) {
    std::wstring w(b.size() + 1, 0);
    const int n = MultiByteToWideChar(CP_OEMCP, 0, b.data(), int(b.size()), w.data(), int(w.size()));
    if (n > 0) {
      std::string o(size_t(n) * 4, 0);
      const int m = WideCharToMultiByte(CP_UTF8, 0, w.data(), n, o.data(), int(o.size()), nullptr, nullptr);
      return o.resize(size_t(std::max(0, m))), o;
    }
  }
#endif
  if (s.compare(0, 3, "\xef\xbb\xbf") == 0) s.erase(0, 3);
  return s;
}
std::string cardOf(const char *a, const char *b) { // the first network adapter whose name begins so
  std::string o;
  net::addresses([&](const net::Address &x) { if (o.empty() && (x.name.rfind(a, 0) == 0 || x.name.rfind(b, 0) == 0)) o = x.name; });
  return o;
}
std::string baseName(const Json &v) {
  const std::string s = js::orNone(v);
#ifdef _WIN32
  const size_t at = s.find_last_of("/\\");
#else
  const size_t at = s.find_last_of('/');
#endif
  return at == s.npos ? s : s.substr(at + 1);
}
bool installer(const std::string &s) { // a plain name that ends in .dmg, .exe, .AppImage or .deb
  const std::string l = js::lower(s);
  bool ok = false;
  for (const char *e : {".dmg", ".exe", ".appimage", ".deb"}) ok |= l.size() >= strlen(e) && l.compare(l.size() - strlen(e), strlen(e), e) == 0;
  for (const char c : s) ok &= (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || strchr("_.@+ -", c);
  return ok;
}
bool wholeNumber(const Json &v, double &o) { return o = v.kind() == Json::Number || v.kind() == Json::String || v.kind() == Json::Bool ? js::number(v) : NAN, std::isfinite(o) && o == std::floor(o); }
} // namespace

// ---- the diagnostics ----

struct DebugLocal::Step {
  enum Kind { Command, Ps, Tcp, FullKvm, WifiPower, Any, Filter, Pids } kind = Command;
  std::vector<std::string> command; // {hours}, {address} and {ethernet} are filled in. Ps: the script; Any: said when there's none
  std::vector<std::vector<std::string>> any{}; // the first that's there
  bool hours = false, exe = false, syslog = false, since = false; // Ps: with these; Any: else the system's log; Filter: only the last hours
  const char *filter = nullptr, *flags = "";
};
struct DebugLocal::Diag {
  const char *name, *label;
  bool peer;
  std::vector<Step> win, linux, mac;
};

const std::vector<DebugLocal::Diag> &DebugLocal::all() {
  const auto cmd = [](std::vector<std::string> c) { return Step{Step::Command, std::move(c)}; };
  const auto of = [](Step::Kind k) { return Step{k, {}}; };
  const auto ps = [](const char *script, bool hours, bool exe) { Step s{Step::Ps, {script}}; return s.hours = hours, s.exe = exe, s; };
  const auto any = [](std::vector<std::vector<std::string>> a, std::string none, bool syslog = false) { Step s{Step::Any, {}}; if (!none.empty()) s.command = {std::move(none)}; return s.any = std::move(a), s.syslog = syslog, s; };
  const auto only = [](const char *f, const char *flags, bool since = false) { Step s{Step::Filter, {}}; return s.filter = f, s.flags = flags, s.since = since, s; };
  static const std::vector<Diag> d{
    {"network", "Network: addresses, routes, Wi-Fi", false,
      {cmd({"ipconfig", "/all"}), cmd({"netsh", "wlan", "show", "interfaces"})},
      {cmd({"ip", "-br", "addr"}), cmd({"ip", "route"}), cmd({"nmcli", "-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "dev"})},
      {cmd({"ifconfig"}), cmd({"networksetup", "-getinfo", "Wi-Fi"})}},
    {"adapter-power", "Network adapters: power saving", false,
      {ps("debug-adapter-power", false, false)}, {of(Step::WifiPower), cmd({"ethtool", "--show-eee", "{ethernet}"})}, {cmd({"pmset", "-g"})}},
    {"events", "Sleep, wake and network events (last hours)", false,
      {ps("debug-events", true, false)},
      {any({{"journalctl", "-b", "--no-pager", "-q", "-o", "short-iso", "--since", "-{hours}h", "-u", "NetworkManager", "-u", "systemd-logind", "-u", "systemd-suspend", "-u", "wpa_supplicant", "-u", "iwd"}}, "", true)},
      // pmset's own Sleep, Wake and DarkWake lines, not the Assertions that name a Sleep.
      {cmd({"pmset", "-g", "log"}), only("^\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d [+-]\\d{4} (Sleep|Wake|DarkWake|Wake Requests)\\s", "", true)}},
    {"reach", "Reach a device of the mesh", true,
      {cmd({"ping", "-n", "3", "{address}"}), of(Step::Tcp)}, {cmd({"ping", "-c", "3", "-W", "2", "{address}"}), of(Step::Tcp)}, {cmd({"ping", "-c", "3", "-t", "6", "{address}"}), of(Step::Tcp)}},
    {"sockets", "TwinDesk’s sockets", false,
      {cmd({"netstat", "-ano", "-p", "TCP"}), of(Step::Pids)}, {cmd({"ss", "-tunp"}), only("TwinDesk|twindesk|electron|macshare", "i")}, {cmd({"lsof", "-i", "-nP"}), only("TwinDesk", "i")}},
    {"firewall", "Firewall", false,
      {ps("firewall-status", false, true)}, {any({{"firewall-cmd", "--list-all"}, {"ufw", "status", "verbose"}}, "no firewall-cmd or ufw (nftables and iptables need root to read)")},
      {cmd({"/usr/libexec/ApplicationFirewall/socketfilterfw", "--getglobalstate"})}},
    {"processes", "TwinDesk’s processes", false,
      {cmd({"tasklist", "/fo", "csv", "/fi", "imagename eq TwinDesk*"}), cmd({"tasklist", "/fi", "imagename eq twindesk-fullkvm*"})},
      {cmd({"ps", "-eo", "pid,ppid,user,etime,rss,args"}), only("twindesk|TwinDesk|macshare", "i")}, {cmd({"ps", "-axo", "pid,ppid,user,etime,rss,args"}), only("TwinDesk", "i")}},
    {"fullkvm", "Full KVM service", false,
      {of(Step::FullKvm)}, {any({{"systemctl", "status", "--no-pager", "-n", "20", "twindesk-fullkvm"}, {"rc-service", "twindesk-fullkvm", "status"}}, ""), of(Step::FullKvm)}, {}},
  };
  return d;
}

struct DebugLocal::Running {
  std::string name;
  const std::vector<Step> *steps = nullptr;
  size_t at = 0;
  double hours = 3;
  Peer peer;
  std::vector<std::string> said;
  const Step *filter = nullptr;
  DebugDone done;
};

const std::vector<DebugLocal::Step> *DebugLocal::steps(const Diag &d) const {
  const auto &l = s_.platform == "win32" ? d.win : s_.platform == "darwin" ? d.mac : d.linux;
  return l.empty() || (!strcmp(d.name, "fullkvm") && !s_.fullkvm) ? nullptr : &l;
}

DebugLocal::DebugLocal(Loop &loop, AppLog &log, System s) : loop_(loop), log_(log), s_([&s] {
#ifdef _WIN32
  if (s.pid.empty()) s.pid = std::to_string(GetCurrentProcessId());
#else
  if (s.pid.empty()) s.pid = std::to_string(getpid()), s.ppid = std::to_string(getppid());
#endif
  return std::move(s);
}()), began_(loop.now()) {}

DebugLocal::~DebugLocal() {
  *alive_ = false;
  loop_.cancel(idle_), loop_.cancel(restart_);
}

Json::List DebugLocal::names() const {
  Json::List o;
  for (const Diag &d : all()) if (steps(d)) o.push_back(Json{{"name", d.name}, {"label", d.label}, {"peer", d.peer}});
  return o;
}

void DebugLocal::hello(DebugDone done) {
  updateInfo([this, done = std::move(done)](Json u) {
    done({Json{{"name", s_.name()}, {"version", s_.version}, {"os", s_.platform}, {"edition", s_.edition()}, {"uptime", std::floor(double(loop_.now() - began_) / 1000 + 0.5)}, {"diags", names()}, {"update", u}}, "", ""});
  });
}

// How this copy updates, and whether it looks for new ones and installs them by itself.
void DebugLocal::updateInfo(std::function<void(Json)> done) {
  const auto say = [this, alive = alive_, done = std::move(done)](const std::string &kind) {
    if (!*alive) return;
    const Json c = s_.updates ? s_.updates() : Json();
    done(Json{{"kind", kind}, {"auto", !(c["auto"].kind() == Json::Bool && !c["auto"].yes())}, {"install", c["install"].yes()}});
  };
  if (s_.updateKind) s_.updateKind(say);
  else say("");
}

// ---- status ----

Json DebugLocal::process() const {
  double rss = 0, up = 0;
  std::string release;
  Json::List load{0, 0, 0};
#ifdef _WIN32
  PROCESS_MEMORY_COUNTERS c{};
  if (K32GetProcessMemoryInfo(GetCurrentProcess(), &c, sizeof c)) rss = double(c.WorkingSetSize);
  up = double(GetTickCount64()) / 1000;
  RTL_OSVERSIONINFOW v{};
  v.dwOSVersionInfoSize = sizeof v;
  if (const auto fn = reinterpret_cast<LONG(WINAPI *)(PRTL_OSVERSIONINFOW)>(reinterpret_cast<void *>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion")))) fn(&v);
  release = std::to_string(v.dwMajorVersion) + "." + std::to_string(v.dwMinorVersion) + "." + std::to_string(v.dwBuildNumber);
#else
  utsname u{};
  uname(&u);
  release = u.release;
  double l[3] = {0, 0, 0};
  if (getloadavg(l, 3) == 3) load = {l[0], l[1], l[2]};
#ifdef __APPLE__
  timeval t{};
  size_t n = sizeof t;
  if (sysctlbyname("kern.boottime", &t, &n, nullptr, 0) == 0) up = double(time(nullptr) - t.tv_sec);
  mach_task_basic_info_data_t b{};
  mach_msg_type_number_t count = MACH_TASK_BASIC_INFO_COUNT;
  if (task_info(mach_task_self(), MACH_TASK_BASIC_INFO, reinterpret_cast<task_info_t>(&b), &count) == KERN_SUCCESS) rss = double(b.resident_size);
#else
  struct sysinfo i{};
  if (sysinfo(&i) == 0) up = double(i.uptime);
  std::ifstream f("/proc/self/statm");
  double size = 0, held = 0;
  if (f >> size >> held) rss = held * double(sysconf(_SC_PAGESIZE));
#endif
#endif
  return Json{{"uptime", std::floor(double(loop_.now() - began_) / 1000 + 0.5)}, {"pid", js::number(s_.pid)}, {"rss", rss},
    {"system", Json{{"platform", s_.platform}, {"release", release}, {"uptime", std::floor(up + 0.5)}, {"loadavg", load}}}};
}

void DebugLocal::status(DebugDone done) {
  auto all = std::make_shared<Json>(Json{{"at", AppLog::stamp(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count())}, {"process", process()}, {"verbose", log_.verbose()}});
  more(all, 0, std::move(done));
}
void DebugLocal::more(std::shared_ptr<Json> all, size_t k, DebugDone done) {
  if (k >= parts_.size()) return done({*all, "", ""});
  parts_[k].second([this, alive = alive_, all, k, done = std::move(done)](Json v) {
    if (!*alive) return;
    all->set(parts_[k].first, std::move(v));
    more(all, k + 1, done);
  });
}

// ---- the logs ----

void DebugLocal::files(std::function<void(std::vector<DebugFile>, std::string)> done) {
  std::vector<DebugFile> l;
  for (const char *name : kLogs) {
    std::error_code e;
    const auto n = fs::file_size(log_.dir() / name, e);
    if (!e) l.push_back({name, double(n)});
  }
  if (!s_.serviceFiles) return done(std::move(l), "");
  s_.serviceFiles([l = std::move(l), done = std::move(done)](std::vector<DebugFile> its) mutable {
    l.insert(l.end(), its.begin(), its.end());
    done(std::move(l), "");
  });
}

void DebugLocal::read(const std::string &file, double from, double len, DebugDone done) {
  if (std::find(std::begin(kLogs), std::end(kLogs), file) == std::end(kLogs)) return s_.serviceRead ? s_.serviceRead(file, from, len, std::move(done)) : done(fail("no such log"));
  s_.away([p = log_.dir() / file, from, len, done = std::move(done)]() -> std::function<void()> {
    std::ifstream f(p, std::ios::binary);
    auto b = std::make_shared<std::string>(size_t(std::max(0.0, len)), 0);
    f.seekg(std::streamoff(from)), f.read(b->data(), std::streamsize(b->size()));
    b->resize(size_t(std::max<std::streamsize>(0, f.gcount())));
    return [b, done, ok = f.is_open()] { done(ok ? DebugAnswer{{}, std::move(*b), ""} : fail("it couldn’t be read")); };
  });
}

void DebugLocal::act(const std::string &op, const Json &args, std::string bin, DebugDone done) {
  if (op == "status") return status(std::move(done));
  if (op == "verbose") {
    const double min = std::max(0.0, std::min(120.0, js::number(args["minutes"])));
    std::vector<std::string> tags;
    for (const auto &t : args["tags"].list()) if (t.kind() == Json::String) tags.push_back(t.s());
    const Json state = log_.verbose(tags, double(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count()) + min * 60000);
    if (s_.saveVerbose) s_.saveVerbose(state);
    return done({state, "", ""});
  }
  if (op == "shot") return shot(args, std::move(done));
  if (op == "diag") return diag(args, std::move(done));
  if (op == "run") return run(args, std::move(done));
  if (op == "put") return put(args, std::move(bin), std::move(done));
  if (op == "update") return update(args, std::move(done));
  if (op == "restart") {
    // Only the app: the Full KVM service needs an administrator, and nobody may be there to say yes. The answer leaves first.
    if (!args["what"].is("app")) return done(fail("restart: only the app"));
    log_.say("[debug] restarting TwinDesk (asked through Debug)");
    loop_.cancel(restart_);
    restart_ = loop_.after(1500, [this] { restart_ = 0; if (s_.relaunch) s_.relaunch(); });
    return done({Json{{"restarting", "app"}}, "", ""});
  }
  done(fail("unknown op"));
}

// ---- programs ----

// Both of its outputs together, cut at 1 MB. A missing one: that, in words.
void DebugLocal::exec(const std::vector<std::string> &command, int ms, Ran done) {
  struct Heard { std::string out, err; int64_t from; bool much = false; };
  const auto h = std::make_shared<Heard>();
  h->from = loop_.now();
  const int id = ++next_;
  const auto take = [this, h, id](std::string &to, const std::string &piece) {
    if (h->much) return;
    to += piece;
    if (to.size() <= kOut * 2) return;
    to.resize(kOut * 2), h->much = true;
    if (const auto p = programs_.find(id); p != programs_.end() && p->second) p->second->end();
  };
  Program::Options o;
  o.ms = ms;
  o.out = [take, h](const std::string &b) { take(h->out, b); }, o.err = [take, h](const std::string &b) { take(h->err, b); };
  programs_[id] = std::make_unique<Program>(loop_, command, o, [this, alive = alive_, h, id, ms, done = std::move(done)](const Program::Result &r) {
    if (!*alive) return;
    const bool late = r.code < 0 && !h->much && r.err.rfind("spawn ", 0) != 0 && loop_.now() - h->from >= ms;
    const std::string a = decoded(h->out), b = decoded(h->err);
    std::string out = a + (b.empty() ? "" : (a.empty() ? "" : "\n") + b);
    if (r.code != 0 && out.empty()) out = late ? "(timed out after " + std::to_string((ms + 500) / 1000) + " s)" : r.err;
    if (out.size() > kOut && js::length(out) > kOut) out = js::cut(out, kOut) + "\n(cut at 1 MB)";
    loop_.post([this, alive, id] { if (*alive) programs_.erase(id); }); // not inside its own call
    done(late ? Json("timeout") : Json(r.code < 0 ? 1 : r.code), out);
  });
}

void DebugLocal::run(const Json &args, DebugDone done) {
  const std::string cmd = args["cmd"].kind() == Json::String ? args["cmd"].s() : "";
  if (js::trim(cmd).empty()) return done(fail("no command"));
  log_.say("[debug] running: " + js::cut(cmd, 500));
  const double s = js::number(args["timeout"]);
  const int ms = int(std::max(1000.0, std::min(double(kRunMost), (s != 0 ? s : 30) * 1000)));
  std::vector<std::string> c{s_.platform == "darwin" ? "/bin/zsh" : "/bin/sh", "-c", cmd};
#ifdef _WIN32
  // cmd.exe reads its own command line: written to a file of ours, it needs no quotes at all.
  static int count = 0;
  const auto file = fs::temp_directory_path() / ("twindesk-run-" + s_.pid + "-" + std::to_string(++count) + ".cmd");
  {
    std::ofstream f(file, std::ios::binary | std::ios::trunc);
    f << "@echo off\r\nchcp 65001 >nul\r\n" << cmd << "\r\n";
  }
  const char *shell = getenv("ComSpec");
  c = {shell ? shell : "cmd.exe", "/d", "/c", file.u8string()};
#endif
  exec(c, ms, [=](Json code, std::string out) {
#ifdef _WIN32
    std::error_code e;
    fs::remove(file, e);
#endif
    done({Json{{"cmd", cmd}, {"code", std::move(code)}, {"out", std::move(out)}}, "", ""});
  });
}

// ---- a diagnostic ----

void DebugLocal::diag(const Json &args, DebugDone done) {
  const auto d = std::find_if(all().begin(), all().end(), [&](const Diag &x) { return args["name"].is(x.name); });
  const auto *l = d == all().end() ? nullptr : steps(*d);
  if (!l) return done(fail("no such diagnostic here"));
  auto r = std::make_shared<Running>();
  r->name = d->name, r->steps = l, r->done = std::move(done);
  const double h = js::number(args["hours"]);
  r->hours = std::max(1.0, std::min(48.0, h != 0 ? h : 3));
  if (d->peer) {
    const auto all = s_.peers();
    const auto p = std::find_if(all.begin(), all.end(), [&](const Peer &x) { return args["peer"].is(x.id.c_str()) || args["peer"].is(x.name.c_str()); });
    if (p == all.end() || p->address.empty()) return r->done(fail("that device has no address here"));
    r->peer = *p;
    std::string &a = r->peer.address; // its port goes
    const size_t at = a.rfind(':');
    if (at != a.npos && at + 1 < a.size() && a.find_first_not_of("0123456789", at + 1) == a.npos) a.resize(at);
  }
  next(r);
}

void DebugLocal::next(const std::shared_ptr<Running> &r) {
  for (; r->at < r->steps->size(); r->at++) {
    const Step &s = (*r->steps)[r->at];
    if (s.kind == Step::Filter || s.kind == Step::Pids) { r->filter = &s; continue; }
    r->at++;
    return step(s, r, [this, alive = alive_, r](const std::string &out) {
      if (!*alive) return;
      r->said.push_back(out);
      next(r);
    });
  }
  std::string out = join(r->said, "\n");
  if (const Step *f = r->filter) {
    const js::Regex only(f->kind == Step::Pids ? "\\s(" + s_.pid + (s_.ppid.empty() ? "" : "|" + s_.ppid) + ")\\s*$" : f->filter, f->flags);
    const double from = double(loop_.now()) - r->hours * 3600000;
    out = keep(out, [&](std::string_view l) {
      if (l.substr(0, 2) != "$ " && !only.test(js::utf16(l))) return false;
      if (!f->since || l.size() < 25) return true; // 2026-01-02 03:04:05 +0100
      const std::string t = std::string(l.substr(0, 10)) + "T" + std::string(l.substr(11, 8)) + std::string(l.substr(20, 3)) + ":" + std::string(l.substr(23, 2));
      const int64_t at = js::when(t);
      return !at || double(at) >= from;
    });
    bool any = false;
    lines(out, [&](std::string_view l) { any |= !js::trim(l).empty() && l.substr(0, 2) != "$ "; });
    if (!any) out += "\n(nothing of this in the last " + Json::number(r->hours) + " h)"; // a Mac kept awake has none at all
  }
  if (out.size() > kOut) out = js::cut(out, kOut);
  r->done({Json{{"name", r->name}, {"out", out}}, "", ""});
}

void DebugLocal::program(std::vector<std::string> c, Said done) {
  if (!absolute(c[0]) && s_.platform != "win32" && !there(c[0])) return done("$ " + c[0] + ": not installed");
  exec(c, kDiag, [c, done = std::move(done)](const Json &code, const std::string &out) {
    done("$ " + c[0] + " " + join(c, " ", 1) + "\n" + tail(out) + (code.is(0) ? "" : "\n(exit " + js::str(code) + ")"));
  });
}

void DebugLocal::step(const Step &s, const std::shared_ptr<Running> &r, Said done) {
  const auto filled = [&](std::vector<std::string> c) {
    for (auto &a : c) {
      if (a == "{address}") a = r->peer.address;
      if (const size_t at = a.find("{hours}"); at != a.npos) a.replace(at, 7, Json::number(r->hours));
    }
    return c;
  };
  switch (s.kind) {
  case Step::Command: {
    auto c = filled(s.command);
    if (c.back() == "{ethernet}") {
      if ((c.back() = cardOf("en", "eth")).empty()) return done("$ ethtool: no wired adapter");
    }
    return program(std::move(c), std::move(done));
  }
  case Step::Any: {
    for (const auto &c : s.any) if (absolute(c[0]) || there(c[0])) return program(filled(c), std::move(done));
    if (s.syslog) return syslog(r->hours, std::move(done));
    std::vector<std::string> l;
    for (const auto &c : s.any) l.push_back(c[0]);
    return done("$ " + (s.command.empty() ? join(l, ", ") + ": not installed" : s.command[0]));
  }
  case Step::Ps: {
    const std::string &name = s.command[0];
    if (s_.scripts.empty()) return done("$ " + name + ": no PowerShell here");
    const char *windows = getenv("SystemRoot");
    std::vector<std::string> c{std::string(windows ? windows : "C:\\Windows") + "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", (s_.scripts / (name + ".ps1")).u8string()};
    if (s.hours) c.insert(c.end(), {"-Hours", Json::number(r->hours)});
    if (s.exe) c.insert(c.end(), {"-Exe", s_.exe});
    return exec(c, kDiag, [name, done = std::move(done)](const Json &, const std::string &out) { done("$ " + name + "\n" + tail(out)); });
  }
  case Step::WifiPower: {
    const std::string card = cardOf("wl", "wlan");
    if (card.empty()) return done("$ iw: no Wi-Fi adapter");
    if (!there("iw")) return done("$ iw: not installed");
    return exec({"iw", "dev", card, "get", "power_save"}, kDiag, [card, done = std::move(done)](const Json &, const std::string &out) { done("$ iw dev " + card + " get power_save\n" + tail(out)); });
  }
  case Step::Tcp: return reach(r->peer.address, r->peer.port, std::move(done));
  case Step::FullKvm:
    return s_.fullkvm([done = std::move(done)](const Json &state, const std::string &error) { done("$ Full KVM state\n" + (error.empty() ? state.text(1) : error)); });
  case Step::Filter: case Step::Pids: break;
  }
  done("");
}

// Without systemd: the system log's lines on the network, sleep and wake. Such a file has no year and often no zone.
void DebugLocal::syslog(double hours, Said done) {
  s_.away([root = s_.root, now = loop_.now(), hours, done = std::move(done)]() -> std::function<void()> {
    std::string name, text;
    for (const char *f : {"/var/log/syslog", "/var/log/messages"}) {
      std::ifstream in(root.empty() ? fs::path(f) : root / (f + 1), std::ios::binary);
      if (!in) continue;
      name = f;
      in.seekg(0, std::ios::end);
      const std::streamoff size = in.tellg(), len = std::min<std::streamoff>(size, 4 * 1024 * 1024);
      text.resize(size_t(std::max<std::streamoff>(0, len)));
      in.seekg(size - len), in.read(text.data(), std::streamsize(text.size()));
      break;
    }
    if (name.empty()) return [done] { done("$ events: no journalctl, and the system log isn’t readable"); };
    text = js::utf8(text);
    const js::Regex skip("\\b(veth[0-9a-f]+|docker\\d|br-[0-9a-f]{12})\\b"); // containers' own adapters
    const js::Regex want("NetworkManager|wpa_supplicant|iwd|dhcpcd|dhclient|elogind|logind|suspend|resum|PM: |ACPI|wlan|wlp|enp|eth\\d|carrier|link (is )?(up|down)|twindesk", "i");
    const auto year = [&] { const std::string s = AppLog::stamp(now + js::offset(now)); return atoi(s.c_str()); }();
    const auto timeOf = [&](std::string_view l) -> int64_t { // 0: it has none
      if (l.size() > 11 && l[4] == '-' && l[7] == '-' && l[10] == 'T') return js::when(std::string(l.substr(0, std::min<size_t>(32, l.find(' ')))));
      static const std::string_view months = "JanFebMarAprMayJunJulAugSepOctNovDec";
      if (l.size() < 15) return 0;
      const size_t m = months.find(l.substr(0, 3));
      const auto two = [&](size_t k) { return l[k + 1] < '0' || l[k + 1] > '9' ? -1 : (l[k] == ' ' ? 0 : l[k] - '0') * 10 + l[k + 1] - '0'; };
      const int d = two(4), h = two(7), min = two(10), s = two(13);
      if (m == months.npos || m % 3 || l[3] != ' ' || l[6] != ' ' || l[9] != ':' || l[12] != ':' || d < 1 || d > 31 || h < 0 || h > 23 || min < 0 || min > 59 || s < 0 || s > 59) return 0;
      const int64_t t = js::local(year, int(m / 3), d, h, min, s);
      return t > now + 86400000 ? js::local(year - 1, int(m / 3), d, h, min, s) : t; // last year's
    };
    const double since = double(now) - hours * 3600000;
    std::vector<std::string> l;
    lines(text, [&](std::string_view x) {
      const auto u = js::utf16(x);
      if (!want.test(u) || skip.test(u)) return;
      const int64_t t = timeOf(x);
      if (!t || double(t) >= since) l.emplace_back(x);
    });
    const std::string out = "$ " + name + " (the network, sleep and wake, the last " + Json::number(hours) + " h)\n" + join(l, "\n", l.size() > 2000 ? l.size() - 2000 : 0);
    return [done, out] { done(out); };
  });
}

void DebugLocal::reach(const std::string &host, int port, Said done) {
  s_.away([host, port, done = std::move(done)]() -> std::function<void()> {
    std::string what = "ENOTFOUND";
    net::start();
    addrinfo want{}, *a = nullptr;
    want.ai_socktype = SOCK_STREAM, want.ai_flags = AI_NUMERICHOST;
    if (getaddrinfo(host.c_str(), std::to_string(port).c_str(), &want, &a) == 0 && a) {
      const auto from = std::chrono::steady_clock::now();
      const auto gone = [&] { return int(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - from).count()); };
      const int fd = net::socket(a->ai_family, SOCK_STREAM);
      net::nonblock(fd);
      int e = net::connect(fd, a->ai_addr, socklen_t(a->ai_addrlen)) == 0 ? 0 : net::error();
      if (net::pending(e)) {
        e = -1;
        while (e < 0 && gone() < 5000) {
#ifdef _WIN32
          WSAPOLLFD p{SOCKET(fd), POLLOUT, 0};
          if (WSAPoll(&p, 1, 5000 - gone()) > 0) e = net::failed(fd);
#else
          pollfd p{fd, POLLOUT, 0};
          if (::poll(&p, 1, 5000 - gone()) > 0) e = net::failed(fd);
#endif
        }
      }
      net::close(fd);
      what = e == 0 ? "connected in " + std::to_string(gone()) + " ms" : e < 0 ? "no answer in 5 s" : e == ECONNREFUSED ? "ECONNREFUSED" : e == EHOSTUNREACH ? "EHOSTUNREACH" : e == ENETUNREACH ? "ENETUNREACH" : e == ETIMEDOUT ? "ETIMEDOUT" : e == ECONNRESET ? "ECONNRESET" : strerror(e);
    }
    if (a) freeaddrinfo(a);
    return [done, out = "$ connect " + host + ":" + std::to_string(port) + "\n" + what] { done(out); };
  });
}

// ---- a picture of the screen ----

void DebugLocal::shot(const Json &args, DebugDone done) {
  if (s_.platform == "linux" && s_.wayland) return tool(std::move(done)); // no program may read the screen: one that's installed takes it, all displays in one
  if (!s_.shot) return done(fail("no screen"));
  const double d = js::number(args["display"]);
  s_.shot(int(std::max(0.0, std::min(100.0, d))), std::move(done));
}

std::vector<std::string> DebugLocal::screenTool(const std::string &file) {
  for (const std::vector<std::string> &t : {std::vector<std::string>{"spectacle", "-b", "-n", "-f", "-o", file}, {"grim", file}, {"gnome-screenshot", "-f", file}}) if (there(t[0])) return t;
  return {};
}
void DebugLocal::tool(DebugDone done) {
  static int count = 0;
  const auto file = fs::temp_directory_path() / ("twindesk-shot-" + s_.pid + "-" + std::to_string(++count) + ".png");
  const auto t = screenTool(file.u8string());
  if (t.empty()) return done(fail("wayland: no screenshot tool (spectacle, grim or gnome-screenshot)"));
  exec(t, 20000, [this, file, name = t[0], done = std::move(done)](const Json &, const std::string &out) {
    s_.away([file, name, out, done]() -> std::function<void()> {
      std::ifstream f(file, std::ios::binary);
      auto b = std::make_shared<std::string>((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
      const bool ok = f.is_open();
      f.close();
      std::error_code e;
      fs::remove(file, e);
      const std::string t = js::trim(out), why = t.substr(0, t.find('\n'));
      return [b, ok, name, why, done] { done(ok ? DebugAnswer{Json{{"display", 0}, {"displays", 1}, {"tool", name}}, std::move(*b), ""} : fail(name + ": " + (why.empty() ? "no picture" : why))); };
    });
  });
}

// ---- an update sent from another device ----

struct DebugLocal::Put {
  std::string name, sha;
  double size = 0, got = 0;
  std::set<double> at;
  fs::path part;
  std::mutex lock;
  std::fstream file; // open from the first piece to the last: Windows' antivirus looks through it at each close
};

void DebugLocal::letGo() { // a later piece starts it over
  loop_.cancel(idle_), idle_ = 0;
  if (!put_) return;
  s_.away([p = std::exchange(put_, nullptr)]() -> std::function<void()> {
    const std::lock_guard<std::mutex> l(p->lock);
    if (p->file.is_open()) p->file.close();
    return [] {};
  });
}

void DebugLocal::put(const Json &args, std::string bin, DebugDone done) {
  const std::string name = baseName(args["name"]), sha = js::lower(js::orNone(args["sha256"]));
  double size, at;
  if (!installer(name)) return done(fail("put: not an installer name"));
  if (!wholeNumber(args["size"], size) || size <= 0 || size > kPutMost) return done(fail("put: bad size"));
  if (!isHex(sha, 64)) return done(fail("put: no sha256"));
  if (!wholeNumber(args["at"], at) || at < 0 || at + double(bin.size()) > size) return done(fail("put: bad piece"));
  const bool begins = at == 0 || !put_ || put_->name != name || put_->size != size || put_->sha != sha;
  if (begins) {
    letGo();
    put_ = std::make_shared<Put>();
    put_->name = name, put_->sha = sha, put_->size = size, put_->part = updateDir() / (name + ".part");
    log_.say("[debug] receiving " + name + " (" + Json::number(size) + " bytes) for an update");
  }
  loop_.cancel(idle_);
  idle_ = loop_.after(kPutIdle, [this] { letGo(); });
  const auto p = put_;
  s_.away([this, alive = alive_, p, begins, at, bin = std::move(bin), dir = updateDir(), done = std::move(done)]() -> std::function<void()> {
    std::string error;
    {
      const std::lock_guard<std::mutex> l(p->lock);
      if (begins) {
        std::error_code e;
        fs::remove_all(dir, e), fs::create_directories(dir, e);
        p->file.open(p->part, std::ios::binary | std::ios::in | std::ios::out | std::ios::trunc);
      }
      p->file.seekp(std::streamoff(at)), p->file.write(bin.data(), std::streamsize(bin.size())), p->file.flush();
      if (!p->file) error = "put: it couldn’t be written", p->file.close();
    }
    return [this, alive, p, at, n = double(bin.size()), error, done, dir] {
      if (!*alive) return;
      if (!error.empty()) {
        if (put_ == p) letGo();
        return done(fail(error));
      }
      if (p->at.insert(at).second) p->got += n;
      if (p->got < p->size) return done({Json{{"name", p->name}, {"got", p->got}, {"size", p->size}, {"done", false}}, "", ""});
      if (put_ == p) loop_.cancel(idle_), put_ = nullptr;
      s_.away([this, alive, p, done, dir]() -> std::function<void()> { // the whole of it
        const std::lock_guard<std::mutex> l(p->lock);
        if (p->file.is_open()) p->file.close();
        std::ifstream f(p->part, std::ios::binary);
        std::vector<char> b(1024 * 1024);
        unsigned char o[32];
        unsigned len = 0;
        EVP_MD_CTX *c = EVP_MD_CTX_new();
        EVP_DigestInit_ex(c, EVP_sha256(), nullptr);
        while (f.read(b.data(), std::streamsize(b.size())), f.gcount() > 0) EVP_DigestUpdate(c, b.data(), size_t(f.gcount()));
        EVP_DigestFinal_ex(c, o, &len), EVP_MD_CTX_free(c);
        f.close();
        std::error_code e;
        const bool ok = toHex(std::string(reinterpret_cast<char *>(o), 32)) == p->sha;
        if (ok) fs::rename(p->part, dir / p->name, e);
        else fs::remove(p->part, e);
        return [this, alive, p, done, ok, bad = bool(e)] {
          if (!*alive) return;
          if (!ok || bad) return done(fail(ok ? "put: it couldn’t be written" : "put: the file didn’t arrive whole (SHA-256)"));
          received_ = {p->name, loop_.now()};
          log_.say("[debug] " + p->name + " received whole");
          done({Json{{"name", p->name}, {"got", p->got}, {"size", p->size}, {"done", true}}, "", ""});
        };
      });
    };
  });
}

// What was let in while any command was allowed may go on: a later piece of the file being received, or installing the one received whole.
bool DebugLocal::granted(const std::string &op, const Json &args) {
  const std::string name = baseName(args["name"]);
  if (op == "put") return put_ && put_->name == name && put_->sha == js::lower(js::orNone(args["sha256"]));
  return op == "update" && !received_.first.empty() && received_.first == name && loop_.now() - received_.second < kGrant;
}

// Answers once it's under way: the app quits a little later, or the Windows installer closes it.
void DebugLocal::update(const Json &args, DebugDone done) {
  const std::string name = baseName(args["name"]);
  const auto file = updateDir() / fs::u8path(name);
  std::error_code e;
  if (name.empty() || name == "." || name == ".." || !fs::exists(file, e)) return done(fail("update: send the file first"));
  const auto go = [this, alive = alive_, name, file, force = js::truthy(args["force"]), done = std::move(done)](const std::string &kind) {
    if (!*alive) return;
    if (kind.empty()) return done(fail("update: this copy of TwinDesk can’t update itself (as it was installed)"));
    if (!s_.updateFits(name)) return done(fail("update: " + name + " isn’t what a " + kind + " install takes"));
    const std::string l = js::lower(name);
    const bool full = s_.edition() == "fullkvm", its = l.find("fullkvm") != l.npos || l.find("full-kvm") != l.npos;
    if (!force && its != full) return done(fail("update: " + name + " is " + (full ? "not " : "") + "the Full KVM edition, this computer's is " + (full ? "Full KVM" : "standard") + " (force to change it)"));
    log_.say("[debug] updating TwinDesk " + s_.version + " with " + name + " (asked through Debug)");
    s_.install(file.u8string(), 2500, [alive, done, kind, name, was = s_.version](const std::string &error) {
      if (!*alive) return;
      done(error.empty() ? DebugAnswer{Json{{"installing", kind}, {"file", name}, {"was", was}}, "", ""} : fail(error));
    });
  };
  if (s_.updateKind) s_.updateKind(go);
  else go("");
}

} // namespace td
