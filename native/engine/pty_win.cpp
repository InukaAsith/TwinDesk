// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ConPTY: looked up as it runs, so an older Windows still starts TwinDesk and only says it has none.
#ifdef _WIN32
#include "pty.h"
#include <condition_variable>
#include <mutex>
#include <thread>
#include <vector>
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

namespace td {
namespace {

using Con = void *; // HPCON
struct Api {
  HRESULT(WINAPI *create)(COORD, HANDLE, HANDLE, DWORD, Con *) = nullptr;
  HRESULT(WINAPI *size)(Con, COORD) = nullptr;
  void(WINAPI *close)(Con) = nullptr;
};
const Api &api() {
  static const Api a = [] {
    Api x;
    if (const HMODULE k = GetModuleHandleW(L"kernel32.dll")) {
      x.create = reinterpret_cast<decltype(x.create)>(reinterpret_cast<void *>(GetProcAddress(k, "CreatePseudoConsole")));
      x.size = reinterpret_cast<decltype(x.size)>(reinterpret_cast<void *>(GetProcAddress(k, "ResizePseudoConsole")));
      x.close = reinterpret_cast<decltype(x.close)>(reinterpret_cast<void *>(GetProcAddress(k, "ClosePseudoConsole")));
    }
    return x;
  }();
  return a;
}
constexpr DWORD_PTR kPseudoConsole = 0x00020016; // PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE
COORD coord(int c, int r) { return {SHORT(c), SHORT(r)}; }

class Shell final : public Pty {
public:
  struct Shared { // with its threads, which may outlive it a little
    std::mutex lock;
    std::condition_variable more;
    Shell *shell = nullptr; // null: it's gone. Used on the loop only
    Loop *loop = nullptr; // under lock; null: nothing more is said
    std::string in;
    bool paused = false, over = false;
    HANDLE write = nullptr, read = nullptr, process = nullptr;
    Con con = nullptr;
    size_t coming = 0; // posted to the loop, not handled yet
  };
  Shell(Loop &loop, Hooks h, std::shared_ptr<Shared> s) : h_(std::move(h)), s_(std::move(s)) {
    s_->shell = this, s_->loop = &loop;
    std::thread([s = s_] { // what's drawn
      std::vector<char> b(16384);
      for (;;) {
        {
          std::unique_lock<std::mutex> l(s->lock);
          s->more.wait(l, [&] { return s->over || (!s->paused && s->coming < 1024 * 1024); });
        }
        DWORD n = 0;
        if (!ReadFile(s->read, b.data(), DWORD(b.size()), &n, nullptr) || !n) break; // over: read to its end all the same, which ClosePseudoConsole waits for
        std::lock_guard<std::mutex> l(s->lock);
        if (!s->loop) continue;
        s->coming += n;
        s->loop->post([s, t = std::string(b.data(), n)] {
          { std::lock_guard<std::mutex> l(s->lock); s->coming -= t.size(); }
          s->more.notify_all();
          if (s->shell && s->shell->h_.out) std::function<void(const std::string &)>(s->shell->h_.out)(t);
        });
      }
      CloseHandle(s->read);
    }).detach();
    std::thread([s = s_] { // what's typed
      for (;;) {
        std::string t;
        {
          std::unique_lock<std::mutex> l(s->lock);
          s->more.wait(l, [&] { return s->over || !s->in.empty(); });
          if (s->over) break;
          t.swap(s->in);
        }
        DWORD n = 0;
        for (size_t at = 0; at < t.size() && WriteFile(s->write, t.data() + at, DWORD(t.size() - at), &n, nullptr); at += n) {}
      }
      CloseHandle(s->write);
    }).detach();
    std::thread([s = s_] { // until the shell ends, by itself or by us
      WaitForSingleObject(s->process, INFINITE);
      CloseHandle(s->process);
      api().close(s->con); // what it drew last comes first
      std::lock_guard<std::mutex> l(s->lock);
      s->over = true, s->more.notify_all();
      if (s->loop) s->loop->post([s] { if (s->shell && s->shell->h_.end) std::function<void()>(s->shell->h_.end)(); });
    }).detach();
  }
  ~Shell() override {
    s_->shell = nullptr;
    std::lock_guard<std::mutex> l(s_->lock);
    s_->loop = nullptr;
    if (!s_->over) TerminateProcess(s_->process, 0); // its thread closes the console, and with it what runs in there
    s_->over = true, s_->more.notify_all();
  }
  void write(const std::string &b) override {
    std::lock_guard<std::mutex> l(s_->lock);
    s_->in += b, s_->more.notify_all();
  }
  void size(int cols, int rows) override {
    std::lock_guard<std::mutex> l(s_->lock);
    if (!s_->over) api().size(s_->con, coord(cols, rows));
  }
  void pause(bool on) override {
    std::lock_guard<std::mutex> l(s_->lock);
    s_->paused = on, s_->more.notify_all();
  }

private:
  const Hooks h_;
  const std::shared_ptr<Shared> s_;
};

std::wstring variable(const wchar_t *n) {
  std::wstring b(32768, 0);
  b.resize(GetEnvironmentVariableW(n, b.data(), DWORD(b.size())));
  return b;
}

} // namespace

std::unique_ptr<Pty> Pty::open(Loop &loop, int cols, int rows, Hooks h, std::string &why) {
  if (!api().create || !api().size || !api().close) return why = "It needs Windows 10 version 1809 or later", nullptr;
  auto s = std::make_shared<Shell::Shared>();
  HANDLE in = nullptr, out = nullptr;
  const auto bad = [&](const char *what) {
    why = std::string(what) + " (" + std::to_string(GetLastError()) + ")";
    if (s->con) api().close(s->con);
    for (const HANDLE x : {in, out, s->read, s->write}) if (x) CloseHandle(x);
    return nullptr;
  };
  if (!CreatePipe(&in, &s->write, nullptr, 0) || !CreatePipe(&s->read, &out, nullptr, 0)) return bad("CreatePipe");
  if (FAILED(api().create(coord(cols, rows), in, out, 0, &s->con))) return s->con = nullptr, bad("CreatePseudoConsole");
  CloseHandle(in), CloseHandle(out), in = out = nullptr; // the console has its own
  SIZE_T room = 0;
  InitializeProcThreadAttributeList(nullptr, 1, 0, &room);
  std::vector<char> list(room);
  STARTUPINFOEXW si{};
  si.StartupInfo.cb = sizeof si;
  si.StartupInfo.dwFlags = STARTF_USESTDHANDLES; // none: not ours, which the shell would write to instead
  si.lpAttributeList = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(list.data());
  if (!InitializeProcThreadAttributeList(si.lpAttributeList, 1, 0, &room)) return bad("InitializeProcThreadAttributeList");
  if (!UpdateProcThreadAttribute(si.lpAttributeList, 0, kPseudoConsole, s->con, sizeof s->con, nullptr, nullptr)) return bad("UpdateProcThreadAttribute");
  const std::wstring home = variable(L"USERPROFILE");
  std::wstring line = L"\"" + variable(L"SystemRoot") + L"\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\" -NoLogo";
  PROCESS_INFORMATION p{};
  const BOOL ok = CreateProcessW(nullptr, line.data(), nullptr, nullptr, FALSE, EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT, nullptr, home.empty() ? nullptr : home.c_str(), &si.StartupInfo, &p);
  const DWORD error = GetLastError();
  DeleteProcThreadAttributeList(si.lpAttributeList);
  if (!ok) return SetLastError(error), bad("CreateProcess");
  CloseHandle(p.hThread);
  s->process = p.hProcess;
  return std::make_unique<Shell>(loop, std::move(h), std::move(s));
}

} // namespace td
#endif
