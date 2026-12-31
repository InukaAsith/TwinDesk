// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugwatch.h"
#include <cerrno>
#include <cstring>
#include <map>
#include <mutex>
#include <vector>
#ifdef _WIN32
#include "windows/text.h"
#include <thread>
#elif defined(__APPLE__)
#include <CoreServices/CoreServices.h>
#include <climits>
#include <cstdlib>
#include <sys/stat.h>
#else
#include <dirent.h>
#include <sys/inotify.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace td::plug {

#ifdef _WIN32

struct Watcher::State {
  std::mutex lock;
  Loop *loop;
  Said said;
  std::string only; // a file: its name
  HANDLE dir = INVALID_HANDLE_VALUE, stop = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  int error = 0;
  ~State() {
    if (dir != INVALID_HANDLE_VALUE) CloseHandle(dir);
    CloseHandle(stop);
  }
  void tell(const std::shared_ptr<State> &me, const char *what, std::string name) {
    std::lock_guard<std::mutex> l(lock);
    if (loop) loop->post([me, what, name = std::move(name)] { if (me->loop) me->said(what, name); });
  }
};
Watcher::Watcher(Loop &loop, const std::string &path, bool deep, Said said) : s_(std::make_shared<State>()) {
  s_->loop = &loop, s_->said = std::move(said);
  std::wstring w = wide(path);
  for (wchar_t &c : w) if (c == L'/') c = L'\\';
  const DWORD a = GetFileAttributesW(w.c_str());
  if (a == INVALID_FILE_ATTRIBUTES) {
    s_->error = ENOENT;
    return;
  }
  if (!(a & FILE_ATTRIBUTE_DIRECTORY)) {
    const size_t at = w.rfind(L'\\');
    s_->only = narrow(w.substr(at + 1)), w = at == std::wstring::npos ? L"." : w.substr(0, at), deep = false;
  }
  s_->dir = CreateFileW(w.c_str(), FILE_LIST_DIRECTORY, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED, nullptr);
  if (s_->dir == INVALID_HANDLE_VALUE) {
    s_->error = EPERM;
    return;
  }
  std::thread([s = s_, deep] {
    std::vector<DWORD> b(16384);
    const HANDLE done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    for (;;) {
      OVERLAPPED o{};
      o.hEvent = done;
      ResetEvent(done);
      DWORD n = 0;
      if (!ReadDirectoryChangesW(s->dir, b.data(), DWORD(b.size() * sizeof(DWORD)), deep, FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME | FILE_NOTIFY_CHANGE_ATTRIBUTES | FILE_NOTIFY_CHANGE_SIZE | FILE_NOTIFY_CHANGE_LAST_WRITE | FILE_NOTIFY_CHANGE_CREATION | FILE_NOTIFY_CHANGE_SECURITY, nullptr, &o, nullptr)) {
        s->tell(s, "error", "EPERM: operation not permitted, watch");
        break;
      }
      const HANDLE either[2] = {s->stop, done};
      if (WaitForMultipleObjects(2, either, FALSE, INFINITE) != WAIT_OBJECT_0 + 1) {
        CancelIo(s->dir), GetOverlappedResult(s->dir, &o, &n, TRUE);
        break;
      }
      if (!GetOverlappedResult(s->dir, &o, &n, FALSE)) {
        s->tell(s, "error", "EPERM: operation not permitted, watch"); // the folder went
        break;
      }
      if (!n) {
        s->tell(s, "change", ""); // too much at once: anything may have changed
        continue;
      }
      for (const char *p = reinterpret_cast<const char *>(b.data());;) {
        const auto *i = reinterpret_cast<const FILE_NOTIFY_INFORMATION *>(p);
        std::string name = narrow({i->FileName, i->FileNameLength / sizeof(wchar_t)});
        if (s->only.empty() || s->only == name) s->tell(s, i->Action == FILE_ACTION_MODIFIED ? "change" : "rename", std::move(name));
        if (!i->NextEntryOffset) break;
        p += i->NextEntryOffset;
      }
    }
    CloseHandle(done);
  }).detach();
}
Watcher::~Watcher() {
  std::lock_guard<std::mutex> l(s_->lock);
  s_->loop = nullptr;
  SetEvent(s_->stop);
}

#elif defined(__APPLE__)

struct Watcher::State {
  std::mutex lock;
  Loop *loop;
  Said said;
  std::string root, only;
  bool deep;
  FSEventStreamRef stream = nullptr;
  int error = 0;
  std::weak_ptr<State> me;
};
Watcher::Watcher(Loop &loop, const std::string &path, bool deep, Said said) : s_(std::make_shared<State>()) {
  s_->loop = &loop, s_->said = std::move(said), s_->deep = deep, s_->me = s_;
  char real[PATH_MAX];
  struct stat st;
  if (!realpath(path.c_str(), real) || ::stat(real, &st) != 0) {
    s_->error = errno;
    return;
  }
  s_->root = real;
  if (!S_ISDIR(st.st_mode)) {
    const size_t at = s_->root.rfind('/');
    s_->only = s_->root.substr(at + 1), s_->root.resize(at ? at : 1);
  }
  const CFStringRef p = CFStringCreateWithCString(nullptr, s_->root.c_str(), kCFStringEncodingUTF8);
  const CFArrayRef list = CFArrayCreate(nullptr, reinterpret_cast<const void *const *>(&p), 1, &kCFTypeArrayCallBacks);
  using Held = std::shared_ptr<State>;
  FSEventStreamContext c{0, new Held(s_), nullptr, [](const void *h) { delete static_cast<const Held *>(h); }, nullptr};
  s_->stream = FSEventStreamCreate(nullptr, [](ConstFSEventStreamRef, void *h, size_t n, void *paths, const FSEventStreamEventFlags *flags, const FSEventStreamEventId *) {
    const Held s = *static_cast<Held *>(h);
    for (size_t k = 0; k < n; k++) {
      std::string name = static_cast<char **>(paths)[k];
      if (name.rfind(s->root, 0) != 0) continue;
      name.erase(0, s->root.size());
      while (!name.empty() && name[0] == '/') name.erase(0, 1);
      if (name.empty() || (!s->deep && name.find('/') != std::string::npos) || (!s->only.empty() && s->only != name)) continue;
      const bool moved = flags[k] & (kFSEventStreamEventFlagItemCreated | kFSEventStreamEventFlagItemRemoved | kFSEventStreamEventFlagItemRenamed);
      std::lock_guard<std::mutex> l(s->lock);
      if (s->loop) s->loop->post([s, moved, name] { if (s->loop) s->said(moved ? "rename" : "change", name); });
    }
  }, &c, list, kFSEventStreamEventIdSinceNow, 0.05, kFSEventStreamCreateFlagNoDefer | kFSEventStreamCreateFlagFileEvents);
  CFRelease(list), CFRelease(p);
  if (!s_->stream) {
    s_->error = EMFILE;
    return;
  }
  FSEventStreamSetDispatchQueue(s_->stream, dispatch_get_global_queue(QOS_CLASS_UTILITY, 0));
  if (!FSEventStreamStart(s_->stream)) s_->error = EMFILE;
}
Watcher::~Watcher() {
  FSEventStreamRef f;
  {
    std::lock_guard<std::mutex> l(s_->lock);
    s_->loop = nullptr;
    f = std::exchange(s_->stream, nullptr);
  }
  if (f) FSEventStreamStop(f), FSEventStreamInvalidate(f), FSEventStreamRelease(f);
}

#else

struct Watcher::State {
  Loop *loop;
  Said said;
  int fd = -1, error = 0;
  bool deep = false, file = false;
  std::string root;
  std::map<int, std::string> dirs; // each watched one, from the folder on
  std::shared_ptr<bool> alive = std::make_shared<bool>(true);

  static constexpr uint32_t kAll = IN_ATTRIB | IN_CREATE | IN_MODIFY | IN_DELETE | IN_DELETE_SELF | IN_MOVE_SELF | IN_MOVED_FROM | IN_MOVED_TO;
  bool add(const std::string &rel, bool fresh) { // fresh: what's in it already is news
    const std::string at = rel.empty() ? root : root + "/" + rel;
    const int w = inotify_add_watch(fd, at.c_str(), kAll | (rel.empty() ? 0 : IN_ONLYDIR | IN_DONT_FOLLOW));
    if (w < 0) return false;
    dirs[w] = rel;
    if (!deep || file) return true;
    DIR *d = opendir(at.c_str());
    if (!d) return true;
    std::vector<std::pair<std::string, bool>> in;
    while (const dirent *x = readdir(d)) {
      const std::string n = x->d_name;
      if (n == "." || n == "..") continue;
      struct stat s;
      in.emplace_back(rel.empty() ? n : rel + "/" + n, x->d_type == DT_DIR || (x->d_type == DT_UNKNOWN && lstat((at + "/" + n).c_str(), &s) == 0 && S_ISDIR(s.st_mode)));
    }
    closedir(d);
    for (const auto &x : in) {
      if (fresh && *alive) said("rename", x.first);
      if (!*alive) return true;
      if (x.second) add(x.first, fresh);
    }
    return true;
  }
  void read() {
    alignas(inotify_event) char b[16384];
    const auto ok = alive;
    for (;;) {
      const ssize_t n = ::read(fd, b, sizeof b);
      if (n <= 0) return;
      for (ssize_t k = 0; k < n;) {
        const auto *e = reinterpret_cast<const inotify_event *>(b + k);
        k += ssize_t(sizeof *e + e->len);
        if (e->mask & IN_Q_OVERFLOW) {
          said("change", "");
          if (!*ok) return;
          continue;
        }
        const auto d = dirs.find(e->wd);
        if (d == dirs.end()) continue;
        if (e->mask & IN_IGNORED) {
          dirs.erase(d);
          continue;
        }
        const std::string dir = d->second, name = e->len ? e->name : "";
        if (!dir.empty() && name.empty()) continue; // the folder itself: its own folder says it
        const std::string rel = name.empty() ? root.substr(root.rfind('/') + 1) : dir.empty() ? name : dir + "/" + name;
        said(e->mask & (IN_ATTRIB | IN_MODIFY) ? "change" : "rename", rel);
        if (!*ok) return;
        if (deep && (e->mask & IN_ISDIR) && (e->mask & (IN_CREATE | IN_MOVED_TO))) add(rel, true);
        if (!*ok) return;
      }
    }
  }
};
Watcher::Watcher(Loop &loop, const std::string &path, bool deep, Said said) : s_(std::make_shared<State>()) {
  s_->loop = &loop, s_->said = std::move(said), s_->deep = deep, s_->root = path;
  while (s_->root.size() > 1 && s_->root.back() == '/') s_->root.pop_back();
  struct stat st;
  if (::stat(path.c_str(), &st) != 0) {
    s_->error = errno;
    return;
  }
  s_->file = !S_ISDIR(st.st_mode);
  s_->fd = inotify_init1(IN_NONBLOCK | IN_CLOEXEC);
  if (s_->fd < 0 || !s_->add("", false)) {
    s_->error = errno;
    return;
  }
  loop.watch(s_->fd, false, [s = std::weak_ptr<State>(s_)](bool, bool) { if (const auto x = s.lock()) x->read(); });
}
Watcher::~Watcher() {
  *s_->alive = false;
  if (s_->fd >= 0) s_->loop->unwatch(s_->fd), ::close(s_->fd);
}

#endif

int Watcher::error() const { return s_->error; }

} // namespace td::plug
