// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "program.h"
#include "js.h"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <thread>
#ifdef _WIN32
#include "windows/text.h"
#else
#include <cerrno>
#include <csignal>
#include <cstring>
#include <fcntl.h>
#include <poll.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
extern char **environ;
#endif
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif

namespace td {

using Steady = std::chrono::steady_clock;

struct Program::State {
  std::mutex lock;
  Loop *loop; // null: nobody waits for it any more
  Options o;
  Done done;
  std::string name; // the command as text, for errors
  bool ended = false, over = false; // told to end; it has
  bool hard = false; // … whatever it does
  std::string more; // under lock: from write()
  std::atomic<size_t> waiting{0}, onWay{0}; // onWay: read, not with `out` yet
  std::atomic<bool> paused{false};
  static constexpr size_t kFlow = 1024 * 1024;
  bool full() const { return o.flow && (paused || onWay > kFlow); }
  void wrote(size_t n, const std::shared_ptr<State> &me) {
    const size_t was = waiting.fetch_sub(n);
    if (o.drain && was >= kFlow / 4 && was - n < kFlow / 4) tell([](State &s) { s.o.drain(); }, me);
  }
  void nudge() { // under lock: something for its thread to see
#ifdef _WIN32
    SetEvent(fed), SetEvent(room);
#else
    if (wake[1] >= 0) (void)!::write(wake[1], "r", 1);
#endif
  }
#ifdef _WIN32
  HANDLE process = nullptr;
  const HANDLE loose = CreateEventW(nullptr, TRUE, FALSE, nullptr); // hold no longer
  const HANDLE fed = CreateEventW(nullptr, FALSE, FALSE, nullptr), room = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  ~State() { CloseHandle(loose), CloseHandle(fed), CloseHandle(room); }
#else
  pid_t pid = -1;
  int wake[2] = {-1, -1};
#endif

  void tell(std::function<void(State &)> fn, const std::shared_ptr<State> &me) {
    std::lock_guard<std::mutex> l(lock);
    if (loop) loop->post([me, fn = std::move(fn)] {
      if (me->loop) fn(*me); // only the loop's own thread takes it away
    });
  }
  void end() { // under lock
    if (over || std::exchange(ended, true)) return;
#ifdef _WIN32
    if (process) TerminateProcess(process, 1);
    nudge();
#else
    if (pid > 0) ::kill(pid, SIGTERM);
    if (wake[1] >= 0) (void)!::write(wake[1], "x", 1);
#endif
  }
  // What came of one of the two; false: too much.
  bool took(const std::shared_ptr<State> &me, bool isErr, std::string &all, std::string piece) {
    const auto &fn = isErr ? o.err : o.out;
    if (fn && o.flow && !isErr) {
      onWay += piece.size();
      return tell([piece = std::move(piece)](State &s) {
        const size_t was = s.onWay.fetch_sub(piece.size());
        if (was > kFlow && was - piece.size() <= kFlow) {
          std::lock_guard<std::mutex> l(s.lock);
          s.nudge();
        }
        s.o.out(piece);
      }, me), true;
    }
    if (fn) return tell([isErr, piece = std::move(piece)](State &s) { (isErr ? s.o.err : s.o.out)(piece); }, me), true;
    all += piece;
    if (all.size() <= o.most) return true;
    all.resize(o.most);
    return false;
  }
  void finish(const std::shared_ptr<State> &me, Result r, const std::string &why) {
    if (r.err.empty() && r.code != 0) r.err = why.empty() ? "Command failed: " + name + "\n" : why;
    r.out = js::utf8(r.out), r.err = js::utf8(r.err);
    tell([r = std::move(r)](State &s) {
      const auto done = std::exchange(s.done, nullptr);
      if (done) done(r);
    }, me);
  }
};

#ifdef _WIN32

namespace {
void shut(HANDLE &h) {
  if (h) CloseHandle(h);
  h = nullptr;
}
HANDLE job() { // what we start ends with us, but not what that starts: adb's server stays for the others who use it
  static const HANDLE j = [] {
    const HANDLE j = CreateJobObjectW(nullptr, nullptr);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION l{};
    l.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK;
    if (j) SetInformationJobObject(j, JobObjectExtendedLimitInformation, &l, sizeof l);
    return j;
  }();
  return j;
}
std::wstring line(const std::vector<std::string> &command) {
  std::wstring text;
  for (const auto &a : command) quote(text, wide(a));
  return text;
}

std::wstring block(const std::vector<std::string> &env) { // in order, as Windows wants them
  std::vector<std::wstring> all;
  for (const auto &e : env) all.push_back(wide(e));
  std::sort(all.begin(), all.end(), [](const std::wstring &a, const std::wstring &b) { return _wcsicmp(a.c_str(), b.c_str()) < 0; });
  std::wstring o;
  for (const auto &e : all) o += e, o += L'\0';
  return o + (o.empty() ? std::wstring(2, L'\0') : std::wstring(1, L'\0'));
}

void work(const std::shared_ptr<Program::State> &s, const std::vector<std::string> &command) {
  HANDLE in = nullptr, inOurs = nullptr, pipe[2] = {}, ours[2] = {}, process = nullptr;
  SECURITY_ATTRIBUTES mine{sizeof mine, nullptr, TRUE};
  Program::Result r;
  const bool *const same = s->o.ours;
  const auto own = [](DWORD which, HANDLE &h) { // our own, for it to have
    const HANDLE x = GetStdHandle(which);
    if (!x || x == INVALID_HANDLE_VALUE || !DuplicateHandle(GetCurrentProcess(), x, GetCurrentProcess(), &h, 0, TRUE, DUPLICATE_SAME_ACCESS)) h = nullptr;
    return true;
  };
  bool ok = (same[0] ? own(STD_INPUT_HANDLE, in) : CreatePipe(&in, &inOurs, &mine, 0)) && (same[1] ? own(STD_OUTPUT_HANDLE, pipe[0]) : CreatePipe(&ours[0], &pipe[0], &mine, 0)) &&
    (same[2] ? own(STD_ERROR_HANDLE, pipe[1]) : CreatePipe(&ours[1], &pipe[1], &mine, 0));
  DWORD why = ok ? 0 : GetLastError();
  if (ok) {
    for (const HANDLE h : {inOurs, ours[0], ours[1]}) if (h) SetHandleInformation(h, HANDLE_FLAG_INHERIT, 0);
    HANDLE give[3] = {};
    size_t gives = 0;
    for (const HANDLE h : {in, pipe[0], pipe[1]}) if (h) give[gives++] = h;
    const DWORD window = (same[0] || same[1] || same[2]) && GetConsoleCP() ? 0 : CREATE_NO_WINDOW; // in our console, if it's to have it and we have one
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
    std::vector<char> room(size);
    STARTUPINFOEXW si{};
    si.StartupInfo.cb = sizeof si, si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    si.StartupInfo.hStdInput = in, si.StartupInfo.hStdOutput = pipe[0], si.StartupInfo.hStdError = pipe[1];
    si.lpAttributeList = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(room.data());
    ok = InitializeProcThreadAttributeList(si.lpAttributeList, 1, 0, &size);
    if (ok) {
      ok = UpdateProcThreadAttribute(si.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, give, gives * sizeof *give, nullptr, nullptr);
      auto text = line(command), env = block(s->o.env.value_or(std::vector<std::string>{}));
      const auto cwd = wide(s->o.cwd);
      PROCESS_INFORMATION p{};
      ok = ok && CreateProcessW(nullptr, text.data(), nullptr, nullptr, TRUE, window | CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT, s->o.env ? env.data() : nullptr, cwd.empty() ? nullptr : cwd.c_str(), &si.StartupInfo, &p);
      if (!ok) why = GetLastError();
      DeleteProcThreadAttributeList(si.lpAttributeList);
      if (ok) {
        if (job()) AssignProcessToJobObject(job(), p.hProcess);
        std::lock_guard<std::mutex> l(s->lock);
        process = s->process = p.hProcess;
        ResumeThread(p.hThread);
        CloseHandle(p.hThread);
        if (s->ended) TerminateProcess(process, 1);
        r.started = true;
      }
    }
  }
  shut(in), shut(pipe[0]), shut(pipe[1]);
  if (!ok) {
    shut(inOurs), shut(ours[0]), shut(ours[1]);
    return s->finish(s, r, "spawn " + command[0] + (why == ERROR_FILE_NOT_FOUND || why == ERROR_PATH_NOT_FOUND ? " ENOENT" : " UNKNOWN"));
  }
  if (s->o.up) s->tell([pid = int64_t(GetProcessId(process))](Program::State &s) { s.o.up(pid); }, s);
  std::atomic<bool> much[2] = {{false}, {false}};
  std::thread writes([&] {
    if (!inOurs) return;
    const auto give = [&](const std::string &b, bool counted) {
      for (size_t at = 0; at < b.size();) {
        DWORD n = 0;
        if (!WriteFile(inOurs, b.data() + at, DWORD(std::min<size_t>(b.size() - at, 64 * 1024)), &n, nullptr) || !n) return false;
        at += n;
        if (counted) s->wrote(n, s);
      }
      return true;
    };
    bool ok = give(s->o.input.value_or(""), false);
    const HANDLE either[3] = {process, s->fed, s->loose};
    while (s->o.hold) {
      std::string b;
      {
        std::lock_guard<std::mutex> l(s->lock);
        b.swap(s->more);
      }
      if (!b.empty()) {
        if (ok && !(ok = give(b, true))) shut(inOurs); // it doesn't read any more
        continue;
      }
      const DWORD w = WaitForMultipleObjects(3, either, FALSE, INFINITE);
      if (w == WAIT_OBJECT_0 + 1) continue;
      std::lock_guard<std::mutex> l(s->lock);
      if (w != WAIT_OBJECT_0 + 2 || s->more.empty()) break;
    }
    shut(inOurs);
  });
  const auto reads = [&](int k, std::string &all) {
    if (!ours[k]) return;
    char b[16384];
    DWORD n = 0;
    const auto may = [&] { // flow: not while there's no room
      while (k == 0 && s->full()) {
        {
          std::lock_guard<std::mutex> l(s->lock);
          if (s->ended || !s->loop) return true;
        }
        WaitForSingleObject(s->room, 1000);
      }
      return true;
    };
    while (may() && ReadFile(ours[k], b, sizeof b, &n, nullptr) && n) if (!s->took(s, k == 1, all, std::string(b, n))) {
      much[k] = true;
      std::lock_guard<std::mutex> l(s->lock);
      s->end();
    }
  };
  std::thread first([&] { reads(0, r.out); }), second([&] { reads(1, r.err); });
  const bool late = WaitForSingleObject(process, s->o.ms ? DWORD(s->o.ms) : INFINITE) == WAIT_TIMEOUT;
  if (late) {
    std::lock_guard<std::mutex> l(s->lock);
    s->end();
  }
  WaitForSingleObject(process, INFINITE);
  bool ended;
  {
    std::lock_guard<std::mutex> l(s->lock);
    ended = s->ended;
  }
  // Something it started may hold on to its pipes: once it was ended that isn't waited for.
  if (ended) for (auto *t : {&writes, &first, &second}) for (int k = 0; k < 50 && WaitForSingleObject(HANDLE(t->native_handle()), 10) == WAIT_TIMEOUT; k++) CancelSynchronousIo(HANDLE(t->native_handle()));
  writes.join(), first.join(), second.join();
  DWORD code = 0;
  GetExitCodeProcess(process, &code);
  {
    std::lock_guard<std::mutex> l(s->lock);
    s->over = true, s->process = nullptr;
  }
  shut(ours[0]), shut(ours[1]), shut(process);
  r.code = ended ? -1 : int(code);
  s->finish(s, std::move(r), much[0] ? "stdout maxBuffer length exceeded" : much[1] ? "stderr maxBuffer length exceeded" : "");
}
} // namespace

bool Program::aloneIn(const std::vector<std::string> &command, const std::string &cwd, const std::optional<std::vector<std::string>> &env) {
  auto text = line(command), vars = block(env.value_or(std::vector<std::string>{}));
  const auto at = wide(cwd);
  STARTUPINFOW si{};
  si.cb = sizeof si;
  PROCESS_INFORMATION p{};
  if (!CreateProcessW(nullptr, text.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP | CREATE_UNICODE_ENVIRONMENT, env ? vars.data() : nullptr, cwd.empty() ? nullptr : at.c_str(), &si, &p)) return false;
  CloseHandle(p.hThread), CloseHandle(p.hProcess);
  return true;
}

#else

namespace {
void shut(int &fd) {
  if (fd >= 0) ::close(fd);
  fd = -1;
}
bool pipes(int p[2]) {
  if (::pipe(p) != 0) return false;
  fcntl(p[0], F_SETFD, FD_CLOEXEC), fcntl(p[1], F_SETFD, FD_CLOEXEC);
  return true;
}
constexpr int kOurs = -2;
int start(const std::vector<std::string> &command, int in, int out, int err, pid_t &pid, bool apart, const std::string &cwd, const std::optional<std::vector<std::string>> &env) { // 0, or why not
  posix_spawn_file_actions_t to;
  posix_spawnattr_t how;
  posix_spawn_file_actions_init(&to), posix_spawnattr_init(&how);
  int fd = 0;
  for (const int from : {in, out, err}) {
    if (from == kOurs) { // it has it as it is
#ifdef __APPLE__
      posix_spawn_file_actions_addinherit_np(&to, fd);
#endif
    }
    else if (from < 0) posix_spawn_file_actions_addopen(&to, fd, "/dev/null", fd ? O_WRONLY : O_RDONLY, 0);
    else posix_spawn_file_actions_adddup2(&to, from, fd);
    fd++;
  }
  sigset_t pipe, none;
  sigemptyset(&pipe), sigemptyset(&none), sigaddset(&pipe, SIGPIPE);
  posix_spawnattr_setsigdefault(&how, &pipe), posix_spawnattr_setsigmask(&how, &none); // the loop ignores it; it mustn't
  posix_spawnattr_setpgroup(&how, 0);
  int flags = POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK | (apart ? POSIX_SPAWN_SETPGROUP : 0);
#ifdef __APPLE__
  // No pipe2 there: one that starts while another's pipes are being made had them too, and that one's output didn't end before both had.
  flags |= POSIX_SPAWN_CLOEXEC_DEFAULT;
#endif
  posix_spawnattr_setflags(&how, short(flags));
  std::vector<char *> argv;
  for (const auto &a : command) argv.push_back(const_cast<char *>(a.c_str()));
  argv.push_back(nullptr);
  std::vector<char *> envp;
  if (env) {
    for (const auto &a : *env) envp.push_back(const_cast<char *>(a.c_str()));
    envp.push_back(nullptr);
  }
#ifdef __clang__
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations" // the Mac has a new name for it since 26
#endif
  if (!cwd.empty()) posix_spawn_file_actions_addchdir_np(&to, cwd.c_str());
#ifdef __clang__
#pragma clang diagnostic pop
#endif
  const int e = posix_spawnp(&pid, argv[0], &to, &how, argv.data(), env ? envp.data() : environ);
  posix_spawn_file_actions_destroy(&to), posix_spawnattr_destroy(&how);
  return e;
}

void work(const std::shared_ptr<Program::State> &s, const std::vector<std::string> &command) {
  int in[2] = {-1, -1}, out[2] = {-1, -1}, err[2] = {-1, -1};
  const bool *const same = s->o.ours;
  const bool said = !same[0] && (s->o.input.has_value() || s->o.hold);
  int why = 0;
  pid_t pid = -1;
  // A socket for its stdin: writing to one that has ended is an error there, not a signal here.
  if ((!same[1] && !pipes(out)) || (!same[2] && !pipes(err)) || (said && socketpair(AF_UNIX, SOCK_STREAM, 0, in) != 0)) why = errno;
  for (const int fd : in) if (fd >= 0) fcntl(fd, F_SETFD, FD_CLOEXEC);
#ifdef SO_NOSIGPIPE
  const int yes = 1;
  if (said) setsockopt(in[0], SOL_SOCKET, SO_NOSIGPIPE, &yes, sizeof yes);
#endif
  if (!why) why = start(command, same[0] ? kOurs : in[1], same[1] ? kOurs : out[1], same[2] ? kOurs : err[1], pid, false, s->o.cwd, s->o.env);
  shut(in[1]), shut(out[1]), shut(err[1]);
  Program::Result r;
  if (why) {
    shut(in[0]), shut(out[0]), shut(err[0]);
    return s->finish(s, r, "spawn " + command[0] + (why == ENOENT ? " ENOENT" : why == EACCES ? " EACCES" : " UNKNOWN"));
  }
  int wake;
  {
    std::lock_guard<std::mutex> l(s->lock);
    s->pid = pid, wake = s->wake[0];
    r.started = true;
    if (s->ended) ::kill(pid, s->hard ? SIGKILL : SIGTERM);
  }
  if (s->o.up) s->tell([pid](Program::State &s) { s.o.up(pid); }, s);
  for (const int fd : {in[0], out[0], err[0]}) if (fd >= 0) fcntl(fd, F_SETFL, O_NONBLOCK);
  const auto until = Steady::now() + std::chrono::milliseconds(s->o.ms);
  std::string give = s->o.input.value_or("");
  bool counted = false; // give came by write()
  size_t given = 0;
  const char *much = nullptr;
  bool ended = false, exited = false, hold = s->o.hold;
  int status = 0;
  const auto stop = [&] {
    std::lock_guard<std::mutex> l(s->lock);
    s->end();
    ended = true;
  };
  const auto woken = [&] { // told to end, or only that its stdin closes
    char c = 0;
    if (::read(wake, &c, 1) != 1) ended = true;
    else if (c == 'l') hold = false;
    else if (c != 'r') ended = true;
  };
  while (!ended && (out[0] >= 0 || err[0] >= 0)) {
    if (given == give.size() && s->o.hold) {
      std::lock_guard<std::mutex> l(s->lock);
      if (!s->more.empty()) give = std::exchange(s->more, {}), given = 0, counted = true;
    }
    if (in[0] >= 0 && given == give.size() && !hold) shut(in[0]);
    pollfd p[4] = {{s->full() ? -1 : out[0], POLLIN, 0}, {err[0], POLLIN, 0}, {given < give.size() ? in[0] : -1, POLLOUT, 0}, {wake, POLLIN, 0}};
    const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(until - Steady::now()).count();
    if (s->o.ms && left <= 0) { stop(); break; }
    if (::poll(p, 4, s->o.ms ? int(left) + 1 : -1) < 0) continue;
    if (p[3].revents) { woken(); continue; }
    if (p[2].revents) {
#ifdef MSG_NOSIGNAL
      const ssize_t n = ::send(in[0], give.data() + given, give.size() - given, MSG_NOSIGNAL);
#else
      const ssize_t n = ::send(in[0], give.data() + given, give.size() - given, 0);
#endif
      if (n > 0) {
        given += size_t(n);
        if (counted) s->wrote(size_t(n), s);
      }
      else if (errno != EAGAIN && errno != EINTR) shut(in[0]);
    }
    for (int k = 0; k < 2; k++) if (p[k].revents) {
      int &fd = k ? err[0] : out[0];
      char b[16384];
      const ssize_t n = ::read(fd, b, sizeof b);
      if (n > 0 && !s->took(s, k == 1, k ? r.err : r.out, std::string(b, size_t(n)))) {
        much = k ? "stderr maxBuffer length exceeded" : "stdout maxBuffer length exceeded";
        stop();
        break;
      }
      if (n == 0 || (n < 0 && errno != EAGAIN && errno != EINTR)) shut(fd);
    }
  }
  shut(out[0]), shut(err[0]);
  // It may go on with both closed: until its time is up, or it's told to end.
  while (!exited) {
    if (!hold || ended) shut(in[0]);
    const pid_t w = ::waitpid(pid, &status, WNOHANG);
    if (w == pid || (w < 0 && errno != EINTR)) { exited = true; break; }
    if (!ended && s->o.ms && Steady::now() >= until) stop();
    pollfd p{ended ? -1 : wake, POLLIN, 0};
    if (::poll(&p, 1, 5) > 0) woken();
  }
  shut(in[0]);
  {
    std::lock_guard<std::mutex> l(s->lock);
    s->over = true, s->pid = -1;
    shut(s->wake[0]), shut(s->wake[1]);
  }
  r.code = !much && WIFEXITED(status) ? WEXITSTATUS(status) : -1;
  if (WIFSIGNALED(status)) r.signal = WTERMSIG(status);
  s->finish(s, std::move(r), much ? much : "");
}
} // namespace

bool Program::aloneIn(const std::vector<std::string> &command, const std::string &cwd, const std::optional<std::vector<std::string>> &env) {
  pid_t pid = -1;
  if (start(command, -1, -1, -1, pid, true, cwd, env) != 0) return false;
  std::thread([pid] { int s; while (::waitpid(pid, &s, 0) < 0 && errno == EINTR) {} }).detach();
  return true;
}

#endif

namespace {
std::shared_ptr<Program::State> go(Loop &loop, const std::vector<std::string> &command, Program::Options o, Program::Done done) {
  auto s = std::make_shared<Program::State>();
  s->loop = &loop, s->o = std::move(o), s->done = std::move(done);
  for (const auto &a : command) s->name += (s->name.empty() ? "" : " ") + a;
#ifndef _WIN32
  if (!pipes(s->wake)) s->wake[0] = s->wake[1] = -1;
#endif
  std::thread([s, command] { work(s, command); }).detach();
  return s;
}
} // namespace

namespace {
// pkexec where the app was started so that nothing it starts may gain rights (Deepin's launcher): the user's own systemd isn't held back,
// so it starts pkexec, which still asks for the password as always (shared/pkexec.js). Any other command stays as it is.
std::vector<std::string> mayAsk(const std::vector<std::string> &c) {
#ifdef __linux__
  if (c.empty() || c[0].substr(c[0].rfind('/') + 1) != "pkexec") return c;
  static const std::string by = [] {
    std::ifstream f("/proc/self/status");
    for (std::string l; std::getline(f, l);)
      if (l.rfind("NoNewPrivs:", 0) == 0 && l.find_first_not_of(" \t", 11) != l.npos && l[l.find_first_not_of(" \t", 11)] == '1')
        for (const char *x : {"/usr/bin/systemd-run", "/bin/systemd-run", "/run/current-system/sw/bin/systemd-run"}) if (!access(x, F_OK)) return std::string(x);
    return std::string();
  }();
  if (!by.empty()) {
    std::vector<std::string> o{by, "--user", "--wait", "--pipe", "--collect", "--quiet", "--"};
    o.insert(o.end(), c.begin(), c.end());
    return o;
  }
#endif
  return c;
}
} // namespace

Program::Program(Loop &loop, const std::vector<std::string> &command, Options o, Done done) : s_(go(loop, mayAsk(command), std::move(o), std::move(done))) {}
Program::~Program() {
  std::lock_guard<std::mutex> l(s_->lock);
  s_->loop = nullptr;
  s_->end();
}
void Program::end() {
  std::lock_guard<std::mutex> l(s_->lock);
  s_->end();
}

void Program::write(std::string b) {
  std::lock_guard<std::mutex> l(s_->lock);
  if (s_->over || s_->ended || b.empty()) return;
  s_->waiting += b.size();
  const bool first = s_->more.empty();
  s_->more += b;
  if (first) s_->nudge();
}
size_t Program::waiting() const { return s_->waiting; }
void Program::pause(bool on) {
  if (s_->paused.exchange(on) == on || on) return;
  std::lock_guard<std::mutex> l(s_->lock);
  if (!s_->over) s_->nudge();
}

void Program::letGo() {
  std::lock_guard<std::mutex> l(s_->lock);
  if (s_->over || s_->ended) return;
#ifdef _WIN32
  SetEvent(s_->loose);
#else
  if (s_->wake[1] >= 0) (void)!::write(s_->wake[1], "l", 1);
#endif
}

void Program::kill() {
  std::lock_guard<std::mutex> l(s_->lock);
  s_->hard = true;
  s_->end();
#ifndef _WIN32
  if (!s_->over && s_->pid > 0) ::kill(s_->pid, SIGKILL);
#endif
}

std::string Program::self() {
#ifdef _WIN32
  std::wstring w(32768, 0);
  w.resize(GetModuleFileNameW(nullptr, w.data(), DWORD(w.size())));
  return narrow(w);
#elif defined(__APPLE__)
  std::string s(4096, 0);
  uint32_t n = uint32_t(s.size());
  return _NSGetExecutablePath(s.data(), &n) == 0 ? std::filesystem::weakly_canonical(s.c_str()).u8string() : "";
#else
  std::string s(4096, 0);
  const ssize_t n = readlink("/proc/self/exe", s.data(), s.size());
  return s.substr(0, n > 0 ? size_t(n) : 0);
#endif
}
bool Program::alone(const std::vector<std::string> &command) { return aloneIn(command, {}, std::nullopt); }

} // namespace td
