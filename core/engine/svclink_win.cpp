// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// svclink.h's pipe on Windows: both ways at once on one handle, so each waits on its own event, on a thread of its own.
#include "svclink.h"
#include "windows/text.h"
#include <condition_variable>
#include <mutex>
#include <thread>

namespace td {
namespace {

struct Pipe { // the threads hold it as well
  HANDLE h = INVALID_HANDLE_VALUE;
  std::mutex lock;
  std::condition_variable more;
  std::string rest;
  bool over = false;
  ~Pipe() { if (h != INVALID_HANDLE_VALUE) CloseHandle(h); }

  void end() { // under lock
    over = true, rest.clear();
    CancelIoEx(h, nullptr), more.notify_all();
  }
  DWORD one(bool write, char *b, DWORD size) { // 0: it's over
    OVERLAPPED o{};
    o.hEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    DWORD n = 0;
    {
      std::lock_guard<std::mutex> l(lock); // so that end() cancels it, or it isn't begun
      if (over || (!(write ? WriteFile(h, b, size, nullptr, &o) : ReadFile(h, b, size, nullptr, &o)) && GetLastError() != ERROR_IO_PENDING)) return CloseHandle(o.hEvent), 0;
    }
    if (!GetOverlappedResult(h, &o, &n, TRUE)) n = 0;
    CloseHandle(o.hEvent);
    return n;
  }
  void writes() {
    for (;;) {
      std::string b;
      {
        std::unique_lock<std::mutex> l(lock);
        more.wait(l, [&] { return over || !rest.empty(); });
        if (over) return;
        b.swap(rest);
      }
      for (size_t at = 0; at < b.size();) {
        const DWORD n = one(true, b.data() + at, DWORD(b.size() - at));
        if (!n) {
          std::lock_guard<std::mutex> l(lock);
          return end(); // the reading side tells of it
        }
        at += n;
      }
    }
  }
};

struct Wire final : SvcLink::Wire {
  std::shared_ptr<Pipe> p = std::make_shared<Pipe>();
  std::shared_ptr<bool> alive = std::make_shared<bool>(true);
  ~Wire() override {
    *alive = false;
    std::lock_guard<std::mutex> l(p->lock);
    p->end();
  }
  void write(const std::string &b) override {
    std::lock_guard<std::mutex> l(p->lock);
    if (!p->over) p->rest += b, p->more.notify_all();
  }
};

} // namespace

std::unique_ptr<SvcLink::Wire> svcPipe(Loop &loop, const std::string &where, std::function<void()> connected, std::function<void(const std::string &)> data, std::function<void(const std::string &)> closed) {
  auto w = std::make_unique<Wire>();
  w->p->h = CreateFileW(wide(where).c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, nullptr); // who's behind it can't act as us
  if (w->p->h == INVALID_HANDLE_VALUE) {
    const DWORD e = GetLastError();
    loop.post([alive = w->alive, closed, e] { if (*alive) closed(e == ERROR_FILE_NOT_FOUND ? "ENOENT" : e == ERROR_ACCESS_DENIED ? "EPERM" : e == ERROR_PIPE_BUSY ? "EBUSY" : "UNKNOWN"); });
    return w;
  }
  loop.post([alive = w->alive, connected] { if (*alive) connected(); });
  std::thread([p = w->p] { p->writes(); }).detach();
  std::thread([p = w->p, &loop, weak = std::weak_ptr<bool>(w->alive), data, closed] {
    char b[16384];
    for (;;) {
      const DWORD n = p->one(false, b, sizeof b);
      std::lock_guard<std::mutex> l(p->lock);
      const auto a = weak.lock();
      if (!a) return; // nobody listens any more, and the loop may be gone
      loop.post([weak, data, closed, s = std::string(b, n)] {
        const auto a = weak.lock();
        if (a && *a) s.empty() ? closed("") : data(s);
      });
      if (!n) return;
    }
  }).detach();
  return w;
}

} // namespace td
