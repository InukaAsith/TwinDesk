// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The engine's process (node/start.js) and the three pipes to it (node/wire.js says what's on them).
// What it asks comes to `on` on the thread that started it, in order (post does that).
#pragma once
#include "../engine/json.h"
#include <cerrno>
#include <condition_variable>
#include <deque>
#include <functional>
#include <mutex>
#include <thread>
#ifdef _WIN32
#include "../engine/windows/text.h"
#else
#include <fcntl.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;
#endif

namespace td {

class Engine {
public:
  using Post = std::function<void(std::function<void()>)>; // runs it on the window thread
#ifdef _WIN32
  using End = HANDLE;
  using Pid = DWORD;
#else
  using End = int;
  using Pid = pid_t;
#endif
  std::function<void(Json)> on;
  std::function<void(int status)> ended; // waitpid's; on Windows its exit code

  Engine(const std::vector<std::string> &argv, const std::vector<std::string> &env, Post post) : post_(std::move(post)) {
#ifdef _WIN32
    HANDLE out, in, answers;
    if (!CreatePipe(&requests_, &out, nullptr, 1 << 16) || !CreatePipe(&in, &events_, nullptr, 1 << 16) || !CreatePipe(&answers, &answers_, nullptr, 1 << 16)) return;
    start(argv, env, {out, in, answers});
    for (HANDLE h : {out, in, answers}) CloseHandle(h);
    if (!process_) return;
#else
    int out[2], in[2], answers[2];
    if (pipe(out) || socketpair(AF_UNIX, SOCK_STREAM, 0, in) || pipe(answers)) return;
    for (int fd : {out[0], out[1], in[0], in[1], answers[0], answers[1]}) fcntl(fd, F_SETFD, FD_CLOEXEC);
    requests_ = out[0], events_ = in[0], answers_ = answers[1];
    // Above 5 first: one of ours may be 3, 4 or 5 itself.
    const int a = fcntl(out[1], F_DUPFD_CLOEXEC, 20), b = fcntl(in[1], F_DUPFD_CLOEXEC, 20), c = fcntl(answers[0], F_DUPFD_CLOEXEC, 20);
    posix_spawn_file_actions_t f;
    posix_spawn_file_actions_init(&f);
    posix_spawn_file_actions_adddup2(&f, a, 3);
    posix_spawn_file_actions_adddup2(&f, b, 4);
    posix_spawn_file_actions_adddup2(&f, c, 5);
    std::vector<char *> av, ev;
    for (const auto &x : argv) av.push_back(const_cast<char *>(x.c_str()));
    av.push_back(nullptr);
    for (char **e = environ; *e; e++) {
      const std::string_view v(*e);
      bool ours = false;
      for (const auto &x : env) ours |= v.substr(0, x.find('=') + 1) == std::string_view(x).substr(0, x.find('=') + 1);
      if (!ours) ev.push_back(*e);
    }
    for (const auto &x : env) ev.push_back(const_cast<char *>(x.c_str()));
    ev.push_back(nullptr);
    if (posix_spawnp(&pid_, av[0], &f, nullptr, av.data(), ev.data())) pid_ = 0;
    posix_spawn_file_actions_destroy(&f);
    for (int fd : {a, b, c, out[1], in[1], answers[0]}) close(fd);
    if (!pid_) return;
    signal(SIGPIPE, SIG_IGN);
#endif
    writer_ = std::thread([this] { writes(); });
    reader_ = std::thread([this] { reads(); });
  }
  ~Engine() {
    {
      std::lock_guard<std::mutex> l(m_);
      stop_ = true;
    }
    more_.notify_all();
#ifdef _WIN32
    if (events_) CancelIoEx(events_, nullptr);
#else
    if (events_ >= 0) shutdown(events_, SHUT_RDWR);
#endif
    if (writer_.joinable()) writer_.join();
    if (reader_.joinable()) reader_.join(); // it ends with the engine, whose end of the pipe closes
#ifdef _WIN32
    for (HANDLE h : {requests_, events_, answers_, process_}) if (h) CloseHandle(h);
#else
    for (int fd : {requests_, events_, answers_}) if (fd >= 0) close(fd);
#endif
  }
  Engine(const Engine &) = delete;
#ifndef _WIN32
  // The other end, in a program that was started so (linux/pages.cpp): what it's asked comes in on 4, what it says goes out on 3.
  explicit Engine(Post post) : post_(std::move(post)), requests_(4), events_(3) {
    for (const int fd : {3, 4, 5}) fcntl(fd, F_SETFD, FD_CLOEXEC);
    signal(SIGPIPE, SIG_IGN);
    writer_ = std::thread([this] { writes(); });
    reader_ = std::thread([this] { reads(); });
  }
#endif

  bool ok() const { return pid_ != 0; }
  Pid pid() const { return pid_; }

  void event(Json m) { queue(m.text()); }
  void result(const Json &id, Json v) { event({{"r", id}, {"v", std::move(v)}}); }
  void failed(const Json &id, const std::string &why) { event({{"r", id}, {"err", why.empty() ? "failed" : why}}); }
  // To the one waiting in wire.ask: at once (it reads nothing else until then).
  void answer(Json v) {
    if (answers_ == End(-1)) return event({{"a", std::move(v)}}); // the other end: linux/main.cpp hands it on
    std::string b = frame(Json{{"v", std::move(v)}}.text());
    all(answers_, b);
  }

private:
  static std::string frame(const std::string &s) {
    const uint32_t n = uint32_t(s.size());
    std::string b(4, 0);
    for (int k = 0; k < 4; k++) b[size_t(k)] = char(n >> (8 * k));
    return b + s;
  }
  static bool all(End fd, const std::string &b) {
    for (size_t at = 0; at < b.size();) {
#ifdef _WIN32
      DWORD n = 0;
      if (!WriteFile(fd, b.data() + at, DWORD(b.size() - at), &n, nullptr) || !n) return false;
#else
      const ssize_t n = ::write(fd, b.data() + at, b.size() - at);
      if (n < 0 && errno == EINTR) continue;
      if (n <= 0) return false;
#endif
      at += size_t(n);
    }
    return true;
  }
  static bool exactly(End fd, char *to, size_t n) {
    while (n) {
#ifdef _WIN32
      DWORD got = 0;
      if (!ReadFile(fd, to, DWORD(n), &got, nullptr) || !got) return false;
#else
      const ssize_t got = ::read(fd, to, n);
      if (got < 0 && errno == EINTR) continue;
      if (got <= 0) return false;
#endif
      to += got, n -= size_t(got);
    }
    return true;
  }

  void queue(const std::string &s) {
    {
      std::lock_guard<std::mutex> l(m_);
      queue_.push_back(frame(s));
    }
    more_.notify_one();
  }
  void writes() {
    for (;;) {
      std::string b;
      {
        std::unique_lock<std::mutex> l(m_);
        more_.wait(l, [this] { return stop_ || !queue_.empty(); });
        if (stop_) return;
        b = std::move(queue_.front());
        queue_.pop_front();
      }
      if (!all(events_, b)) return;
    }
  }
  void reads() {
    for (;;) {
      uint8_t h[4];
      if (!exactly(requests_, reinterpret_cast<char *>(h), 4)) break;
      const uint32_t n = uint32_t(h[0]) | uint32_t(h[1]) << 8 | uint32_t(h[2]) << 16 | uint32_t(h[3]) << 24;
      if (n > 256u << 20) break;
      std::string s(n, 0);
      if (!exactly(requests_, s.data(), n)) break;
      Json m;
      if (!Json::parse(s, m)) break;
      post_([this, m = std::move(m)] { if (on) on(m); });
    }
    int status = 0;
#ifdef _WIN32
    DWORD code = 1;
    WaitForSingleObject(process_, INFINITE);
    GetExitCodeProcess(process_, &code);
    status = int(code);
#else
    while (pid_ && waitpid(pid_, &status, 0) < 0 && errno == EINTR) {}
#endif
    post_([this, status] { if (ended) ended(status); });
  }

#ifdef _WIN32
  // Numbers 3, 4 and 5 there, as a C program on Windows gives them to another: beside the three it always has.
  void start(const std::vector<std::string> &argv, const std::vector<std::string> &env, const std::vector<HANDLE> &ours) {
    std::vector<HANDLE> give;
    std::string flags;
    const auto add = [&](HANDLE h) {
      HANDLE mine = nullptr;
      if (!h || h == INVALID_HANDLE_VALUE || !DuplicateHandle(GetCurrentProcess(), h, GetCurrentProcess(), &mine, 0, TRUE, DUPLICATE_SAME_ACCESS)) {
        SECURITY_ATTRIBUTES yes{sizeof yes, nullptr, TRUE};
        mine = CreateFileW(L"NUL", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &yes, OPEN_EXISTING, 0, nullptr);
      }
      const DWORD t = GetFileType(mine);
      give.push_back(mine), flags += char(1 | (t == FILE_TYPE_PIPE ? 8 : t == FILE_TYPE_CHAR ? 0x40 : 0));
    };
    for (const DWORD n : {STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE}) add(GetStdHandle(n));
    for (const HANDLE h : ours) add(h);
    const int n = int(give.size());
    std::string table(reinterpret_cast<const char *>(&n), sizeof n);
    table += flags, table.append(reinterpret_cast<const char *>(give.data()), give.size() * sizeof(HANDLE));

    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
    std::vector<char> room(size);
    STARTUPINFOEXW s{};
    s.StartupInfo.cb = sizeof s, s.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    s.StartupInfo.hStdInput = give[0], s.StartupInfo.hStdOutput = give[1], s.StartupInfo.hStdError = give[2];
    s.StartupInfo.cbReserved2 = WORD(table.size()), s.StartupInfo.lpReserved2 = reinterpret_cast<BYTE *>(table.data());
    s.lpAttributeList = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(room.data());
    std::wstring line;
    for (const auto &a : argv) quote(line, wide(a));
    for (const auto &e : env) SetEnvironmentVariableW(wide(e.substr(0, e.find('='))).c_str(), wide(e.substr(e.find('=') + 1)).c_str());
    PROCESS_INFORMATION p{};
    if (InitializeProcThreadAttributeList(s.lpAttributeList, 1, 0, &size)) {
      if (UpdateProcThreadAttribute(s.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, give.data(), give.size() * sizeof(HANDLE), nullptr, nullptr) &&
          CreateProcessW(nullptr, line.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT, nullptr, nullptr, &s.StartupInfo, &p)) {
        CloseHandle(p.hThread);
        process_ = p.hProcess, pid_ = p.dwProcessId;
      }
      DeleteProcThreadAttributeList(s.lpAttributeList);
    }
    for (const auto &e : env) SetEnvironmentVariableW(wide(e.substr(0, e.find('='))).c_str(), nullptr); // the engine's alone
    for (HANDLE h : give) CloseHandle(h);
  }
#endif

  Post post_;
  Pid pid_ = 0;
#ifdef _WIN32
  HANDLE process_ = nullptr;
  End requests_ = nullptr, events_ = nullptr, answers_ = nullptr;
#else
  End requests_ = -1, events_ = -1, answers_ = -1;
#endif
  std::mutex m_;
  std::condition_variable more_;
  std::deque<std::string> queue_;
  bool stop_ = false;
  std::thread writer_, reader_;
};

} // namespace td
