// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// child.h on Windows.
#include "child.h"
#include "net.h"
#include <condition_variable>
#include <mutex>
#include <thread>

namespace td {
namespace {

std::wstring wide(const std::string &s) {
  const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0);
  std::wstring o(size_t(n), 0);
  MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), o.data(), n);
  return o;
}
// So that the program's own reading of its command line gives the words back.
void quote(std::wstring &line, const std::wstring &w) {
  if (!line.empty()) line += L' ';
  if (!w.empty() && w.find_first_of(L" \t\n\v\"") == std::wstring::npos) return void(line += w);
  line += L'"';
  size_t back = 0;
  for (const wchar_t c : w) {
    if (c == L'\\') { back++; continue; }
    line.append(c == L'"' ? back * 2 + 1 : back, L'\\'), back = 0;
    line += c;
  }
  line.append(back * 2, L'\\');
  line += L'"';
}
void shut(HANDLE &h) {
  if (h) CloseHandle(h);
  h = nullptr;
}
HANDLE job() { // everything we start ends with us, however we end
  static const HANDLE j = [] {
    const HANDLE j = CreateJobObjectW(nullptr, nullptr);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION l{};
    l.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (j) SetInformationJobObject(j, JobObjectExtendedLimitInformation, &l, sizeof l);
    return j;
  }();
  return j;
}

} // namespace

// The two threads hold it as well: the Child is never waited for, nor they by it.
struct Child::Pipes {
  HANDLE process = nullptr, in = nullptr, out = nullptr;
  std::mutex lock;
  std::condition_variable more;
  std::string rest; // to say
  bool over = false;
  ~Pipes() { shut(in), shut(out), shut(process); }

  void writes() {
    for (;;) {
      std::string b;
      {
        std::unique_lock<std::mutex> l(lock);
        more.wait(l, [&] { return over || !rest.empty(); });
        if (rest.empty()) break;
        b.swap(rest);
      }
      for (size_t at = 0; at < b.size();) {
        DWORD n = 0;
        if (!WriteFile(in, b.data() + at, DWORD(b.size() - at), &n, nullptr) || !n) {
          std::lock_guard<std::mutex> l(lock);
          over = true, rest.clear();
          break;
        }
        at += n;
      }
    }
    shut(in); // its stdin has ended: two seconds to let go of the screen by itself
    if (WaitForSingleObject(process, 2000) == WAIT_TIMEOUT) TerminateProcess(process, 1);
  }
};

Child::Child(Loop &loop, const std::vector<std::string> &command, std::function<void(const Json &)> said, std::function<void()> gone, size_t line)
    : loop_(loop), line_(line), said_(std::move(said)), gone_(std::move(gone)), pipes_(std::make_shared<Pipes>()) {
  HANDLE in = nullptr, out = nullptr;
  SECURITY_ATTRIBUTES mine{sizeof mine, nullptr, TRUE};
  bool ok = CreatePipe(&in, &pipes_->in, &mine, 0) && CreatePipe(&pipes_->out, &out, &mine, 0);
  if (ok) {
    SetHandleInformation(pipes_->in, HANDLE_FLAG_INHERIT, 0), SetHandleInformation(pipes_->out, HANDLE_FLAG_INHERIT, 0);
    // Only these two go to it, not what another thread happens to have open.
    HANDLE give[2] = {in, out};
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
    std::vector<char> room(size);
    STARTUPINFOEXW s{};
    s.StartupInfo.cb = sizeof s, s.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    s.StartupInfo.hStdInput = in, s.StartupInfo.hStdOutput = out;
    s.lpAttributeList = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(room.data());
    ok = InitializeProcThreadAttributeList(s.lpAttributeList, 1, 0, &size);
    if (ok) {
      ok = UpdateProcThreadAttribute(s.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, give, sizeof give, nullptr, nullptr);
      std::wstring text;
      for (const auto &a : command) quote(text, wide(a));
      PROCESS_INFORMATION p{};
      ok = ok && CreateProcessW(nullptr, text.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT, nullptr, nullptr, &s.StartupInfo, &p);
      DeleteProcThreadAttributeList(s.lpAttributeList);
      if (ok) {
        if (job()) AssignProcessToJobObject(job(), p.hProcess);
        ResumeThread(p.hThread);
        CloseHandle(p.hThread);
        pipes_->process = p.hProcess, pid_ = p.dwProcessId;
      }
    }
  }
  shut(in), shut(out);
  if (!ok) {
    pipes_.reset();
    loop_.post([this, alive = alive_] { if (*alive) end(); });
    return;
  }
  std::thread([p = pipes_] { p->writes(); }).detach();
  std::thread([this, p = pipes_, loop = &loop_, alive = std::weak_ptr<bool>(alive_)] {
    char b[16384];
    for (;;) {
      DWORD n = 0;
      const bool more = ReadFile(p->out, b, sizeof b, &n, nullptr) && n;
      std::lock_guard<std::mutex> l(p->lock);
      if (p->over) return; // nobody listens any more, and the loop may be gone
      loop->post([this, alive, s = std::string(b, n), more] {
        const auto a = alive.lock();
        if (!a || !*a) return;
        got_ += s;
        more ? took() : end();
      });
      if (!more) return;
    }
  }).detach();
}

Child::~Child() {
  *alive_ = false;
  if (!pipes_) return;
  std::lock_guard<std::mutex> l(pipes_->lock);
  pipes_->over = true;
  pipes_->more.notify_all();
}

void Child::say(const Json &m) {
  if (!pipes_) return;
  std::lock_guard<std::mutex> l(pipes_->lock);
  if (pipes_->over) return;
  pipes_->rest += m.text() + "\n";
  pipes_->more.notify_all();
}

void Child::took() {
  const auto alive = alive_;
  for (size_t e; (e = got_.find('\n')) != std::string::npos;) {
    Json m;
    const bool ok = e < line_ && Json::parse(std::string_view(got_).substr(0, e), m) && m.kind() == Json::Object;
    got_.erase(0, e + 1);
    if (ok && said_) said_(m);
    if (!*alive) return;
  }
  if (got_.size() > line_) end();
}

void Child::end() {
  said_ = nullptr; // nothing after it
  const auto gone = std::move(gone_);
  gone_ = nullptr;
  if (gone) gone();
}

} // namespace td
