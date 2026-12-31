// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "watchdog.h"
#include <chrono>
#ifdef _WIN32
#define NOMINMAX
#include <windows.h>
#include <psapi.h>
#else
#include <cerrno>
#include <csignal>
#include <fcntl.h>
#include <spawn.h>
#include <unistd.h>
#ifdef __APPLE__
#include <crt_externs.h>
#include <mach/mach.h>
#include <sys/sysctl.h>
#define environ (*_NSGetEnviron())
#else
#include <sys/sysinfo.h>
extern char **environ;
#endif
#endif

namespace td {

namespace {
constexpr const char *kFrom = "TWINDESK_WATCHDOG_FROM"; // the stuck one → the one it started: {pid, stuckMs, history}
constexpr int kStart = 4; // × the limit, before the first beat
constexpr int kTimes = 3;
constexpr int64_t kWithin = 10 * 60 * 1000;
std::vector<double> before; // when it was stuck, from the ones before

int64_t wall() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count(); }
std::string secs(double ms) {
  char b[40];
  snprintf(b, sizeof b, "%.1f s", ms / 1000);
  return b;
}
int64_t self() {
#ifdef _WIN32
  return int64_t(GetCurrentProcessId());
#else
  return int64_t(getpid());
#endif
}
bool alive(double pid) {
  if (!(pid > 0) || pid != std::floor(pid) || pid > 4294967295.0) return false;
#ifdef _WIN32
  const HANDLE p = OpenProcess(SYNCHRONIZE, FALSE, DWORD(pid));
  if (!p) return GetLastError() == ERROR_ACCESS_DENIED;
  const bool there = WaitForSingleObject(p, 0) == WAIT_TIMEOUT;
  CloseHandle(p);
  return there;
#else
  return pid <= 2147483647.0 && (::kill(pid_t(pid), 0) == 0 || errno == EPERM);
#endif
}
std::string memory() { // the computer's, and ours
  double up = 0, all = 0, available = 0, ours = 0;
#ifdef _WIN32
  MEMORYSTATUSEX m{};
  m.dwLength = sizeof m;
  GlobalMemoryStatusEx(&m);
  PROCESS_MEMORY_COUNTERS c{};
  K32GetProcessMemoryInfo(GetCurrentProcess(), &c, sizeof c);
  up = double(GetTickCount64()) / 1000, all = double(m.ullTotalPhys), available = double(m.ullAvailPhys), ours = double(c.WorkingSetSize);
#elif defined(__APPLE__)
  timeval t{};
  size_t n = sizeof t;
  if (sysctlbyname("kern.boottime", &t, &n, nullptr, 0) == 0) up = double(wall()) / 1000 - double(t.tv_sec);
  uint64_t mem = 0;
  n = sizeof mem;
  if (sysctlbyname("hw.memsize", &mem, &n, nullptr, 0) == 0) all = double(mem);
  const mach_port_t host = mach_host_self();
  vm_statistics64_data_t v{};
  mach_msg_type_number_t count = HOST_VM_INFO64_COUNT;
  if (host_statistics64(host, HOST_VM_INFO64, reinterpret_cast<host_info64_t>(&v), &count) == KERN_SUCCESS) available = double(v.free_count) * double(vm_kernel_page_size);
  mach_port_deallocate(mach_task_self(), host);
  mach_task_basic_info_data_t b{};
  count = MACH_TASK_BASIC_INFO_COUNT;
  if (task_info(mach_task_self(), MACH_TASK_BASIC_INFO, reinterpret_cast<task_info_t>(&b), &count) == KERN_SUCCESS) ours = double(b.resident_size);
#else
  struct sysinfo i{};
  sysinfo(&i);
  up = double(i.uptime), all = double(i.totalram) * i.mem_unit, available = double(i.freeram) * i.mem_unit;
  if (FILE *f = fopen("/proc/self/statm", "re")) {
    long size = 0, held = 0;
    if (fscanf(f, "%ld %ld", &size, &held) == 2) ours = double(held) * double(sysconf(_SC_PAGESIZE));
    fclose(f);
  }
#endif
  char b[200];
  snprintf(b, sizeof b, "computer up %.0f min, memory free %.0f of %.0f MB, rss %.0f MB", up / 60, available / 1048576, all / 1048576, ours / 1048576);
  return b;
}

// Started, and left alone. The new one's process, or 0 and why not.
int64_t again(const std::vector<std::string> &command, const std::string &from, std::string &why) {
  if (command.empty()) return why = "nothing to start", 0;
#ifdef _WIN32
  std::wstring line;
  for (const auto &a : command) { // as CommandLineToArgvW reads it
    const std::wstring w = std::filesystem::u8path(a).wstring();
    line += line.empty() ? L"\"" : L" \"";
    size_t slashes = 0;
    for (const wchar_t c : w) {
      if (c == L'"') line.append(slashes + 1, L'\\');
      slashes = c == L'\\' ? slashes + 1 : 0;
      line += c;
    }
    line.append(slashes, L'\\'), line += L'"';
  }
  SetEnvironmentVariableA(kFrom, from.c_str());
  STARTUPINFOW si{};
  si.cb = sizeof si;
  PROCESS_INFORMATION p{};
  const BOOL ok = CreateProcessW(nullptr, line.data(), nullptr, nullptr, FALSE, CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS, nullptr, nullptr, &si, &p);
  if (!ok) return why = "error " + std::to_string(GetLastError()), 0;
  CloseHandle(p.hThread), CloseHandle(p.hProcess);
  return int64_t(p.dwProcessId);
#else
  std::vector<std::string> env{std::string(kFrom) + "=" + from};
  for (char **e = environ; e && *e; e++) if (strncmp(*e, kFrom, strlen(kFrom)) != 0) env.emplace_back(*e);
  std::vector<char *> argv, envp;
  for (const auto &a : command) argv.push_back(const_cast<char *>(a.c_str()));
  for (auto &e : env) envp.push_back(e.data());
  argv.push_back(nullptr), envp.push_back(nullptr);
  posix_spawn_file_actions_t to;
  posix_spawnattr_t how;
  posix_spawn_file_actions_init(&to), posix_spawnattr_init(&how);
  posix_spawn_file_actions_addopen(&to, 0, "/dev/null", O_RDONLY, 0);
  posix_spawn_file_actions_addopen(&to, 1, "/dev/null", O_WRONLY, 0);
  posix_spawn_file_actions_addopen(&to, 2, "/dev/null", O_WRONLY, 0);
  sigset_t none, usual;
  sigemptyset(&none), sigemptyset(&usual), sigaddset(&usual, SIGPIPE);
  posix_spawnattr_setsigmask(&how, &none), posix_spawnattr_setsigdefault(&how, &usual), posix_spawnattr_setpgroup(&how, 0);
  short flags = POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_SETSIGDEF;
#ifdef POSIX_SPAWN_SETSID
  flags |= POSIX_SPAWN_SETSID;
#else
  flags |= POSIX_SPAWN_SETPGROUP;
#endif
#ifdef __APPLE__
  flags |= POSIX_SPAWN_CLOEXEC_DEFAULT; // our port isn't the new one's
#endif
  posix_spawnattr_setflags(&how, flags);
  pid_t pid = 0;
  const int e = posix_spawnp(&pid, argv[0], &to, &how, argv.data(), envp.data());
  posix_spawn_file_actions_destroy(&to), posix_spawnattr_destroy(&how);
  if (e) return why = strerror(e), 0;
  return pid;
#endif
}

void endNow() {
#ifdef _WIN32
  TerminateProcess(GetCurrentProcess(), 9);
#else
  ::kill(getpid(), SIGKILL);
#endif
}
} // namespace

std::optional<Watchdog::Judge::Said> Watchdog::Judge::look(unsigned count, int64_t dt, int64_t now) {
  if (!seen_) {
    if (!count) {
      if (dt > pause_) return {};
      boot_ += dt;
      if (boot_ < limit_ * kStart || fired_) return {};
      fired_ = true;
      return Said{'s', boot_, now - boot_, true};
    }
    seen_ = count;
    if (boot_ >= warn_) return Said{'b', boot_, now - boot_, true};
    return {};
  }
  if (count != *seen_) {
    std::optional<Said> held;
    if (stuck_ >= warn_) held = Said{'h', stuck_, since_, false};
    seen_ = count, stuck_ = 0, fired_ = false;
    return held;
  }
  if (dt > pause_) return {}; // asleep, or stopped in a debugger
  if (!stuck_) since_ = now - dt;
  stuck_ += dt;
  if (stuck_ < limit_ || fired_) return {};
  fired_ = true;
  return Said{'s', stuck_, since_, false};
}

std::string Watchdog::cameFrom() {
  const char *raw = getenv(kFrom);
  if (!raw) return "";
  const std::string text = raw;
#ifdef _WIN32
  _putenv_s(kFrom, "");
#else
  unsetenv(kFrom); // what we start doesn't carry it
#endif
  Json from;
  if (!Json::parse(text, from) || from.kind() != Json::Object) return "";
  before.clear();
  for (const auto &t : from["history"].list()) if (t.kind() == Json::Number && before.size() < 20) before.push_back(t.num());
  const double pid = from["pid"].num();
  for (int n = 0; n < 100 && alive(pid); n++) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  return "[watchdog] started again: the TwinDesk before (pid " + from["pid"].text() + ") was stuck " + secs(from["stuckMs"].num()) + " (see crash.log)";
}

Watchdog::Watchdog(Loop &loop, AppLog &log, Options o) : loop_(loop), log_(log), o_(std::move(o)), began_(wall()) {
  timer_ = loop_.after(o_.beat, [this] { beat(); });
  thread_ = std::thread([this] { work(); });
}

Watchdog::~Watchdog() {
  loop_.cancel(timer_);
  {
    const std::lock_guard<std::mutex> l(lock_);
    over_ = true;
  }
  wake_.notify_all();
  thread_.join();
}

void Watchdog::beat() {
  beats_++;
  timer_ = loop_.after(o_.beat, [this] { beat(); });
}

void Watchdog::work() {
  Judge judge(o_.warn, o_.limit, o_.pause);
  int64_t last = wall();
  std::unique_lock<std::mutex> l(lock_);
  while (!wake_.wait_for(l, std::chrono::milliseconds(std::max(50, o_.beat / 2)), [this] { return over_; })) {
    const int64_t now = wall(), dt = now - last;
    last = now;
    const auto s = judge.look(beats_, dt, now);
    if (!s) continue;
    if (s->what == 'h') log_.say("[watchdog] the main thread was held up " + secs(double(s->ms)) + " (from " + AppLog::stamp(s->since) + "), and is back", AppLog::Warn);
    else if (s->what == 'b') log_.say("[watchdog] the main thread took " + secs(double(s->ms)) + " to start (to its first beat)", AppLog::Warn);
    else stuck(*s);
  }
}

void Watchdog::stuck(const Judge::Said &s) {
  const int64_t now = wall();
  const std::string pid = std::to_string(self());
  log_.crash("watchdog", s.start ? "the main thread never got going (started " + AppLog::stamp(s.since) + ", no beat in " + secs(double(s.ms)) + ")"
                                 : "the main thread stopped answering at " + AppLog::stamp(s.since) + " and has been stuck " + secs(double(s.ms)));
  log_.say("[watchdog] pid " + pid + ", up " + secs(double(now - began_)) + ", " + memory());
  Json::List recent;
  for (const double t : before) if (double(now) - t < double(kWithin)) recent.push_back(t);
  const bool start = int(recent.size()) + 1 < kTimes;
  if (!start) log_.crash("watchdog", "stuck " + std::to_string(recent.size() + 1) + " times in 10 min: ended, not started again (start TwinDesk by hand)");
  if (o_.dry) return log_.say("[watchdog] test: would " + std::string(start ? "start again and " : "") + "end pid " + pid);
  if (start) {
    recent.push_back(now);
    std::string why;
    const int64_t next = again(o_.command, Json{{"pid", self()}, {"stuckMs", s.ms}, {"history", recent}}.text(), why);
    if (next) log_.say("[watchdog] starting TwinDesk again (pid " + std::to_string(next) + "), ending this one");
    else log_.crash("watchdog", "could not start TwinDesk again: " + why + "; ending this one");
  }
  log_.flush();
  endNow();
}

} // namespace td
