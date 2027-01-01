// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "disk.h"
#include <cerrno>
#include <cstring>

namespace td {

constexpr size_t kThreads = 4;

Disk::~Disk() {
  {
    std::lock_guard<std::mutex> g(lock_);
    over_ = true;
    jobs_.clear();
  }
  wake_.notify_all();
  for (auto &t : threads_) t.join();
}
void Disk::run(std::function<std::function<void()>()> job) {
  std::lock_guard<std::mutex> g(lock_);
  jobs_.push_back(std::move(job));
  if (jobs_.size() > free_ && threads_.size() < kThreads) threads_.emplace_back([this] { work(); }); // started when there's work
  wake_.notify_one();
}
void Disk::work() {
  std::unique_lock<std::mutex> g(lock_);
  for (;;) {
    free_++;
    wake_.wait(g, [this] { return over_ || !jobs_.empty(); });
    free_--;
    if (over_) return;
    {
      auto job = std::move(jobs_.front());
      jobs_.pop_front();
      g.unlock();
      loop_.post(job());
    }
    g.lock();
  }
}

std::string fileError(int e, const char *call, const std::string &path) {
  static const struct {
    int code;
    const char *text;
  } known[] = {
      {ENOENT, "ENOENT: no such file or directory"}, {EACCES, "EACCES: permission denied"}, {EPERM, "EPERM: operation not permitted"},
      {EISDIR, "EISDIR: illegal operation on a directory"}, {ENOTDIR, "ENOTDIR: not a directory"}, {ENOSPC, "ENOSPC: no space left on device"},
      {EIO, "EIO: i/o error"}, {EROFS, "EROFS: read-only file system"}, {EFBIG, "EFBIG: file too large"},
      {EMFILE, "EMFILE: too many open files"}, {ENFILE, "ENFILE: file table overflow"}, {ENXIO, "ENXIO: no such device or address"},
      {ELOOP, "ELOOP: too many symbolic links encountered"}, {EINVAL, "EINVAL: invalid argument"}, {EBADF, "EBADF: bad file descriptor"},
#ifndef _WIN32
      {EDQUOT, "EDQUOT: disk quota exceeded"},
#endif
      {EEXIST, "EEXIST: file already exists"}, {EBUSY, "EBUSY: resource busy or locked"}, {EXDEV, "EXDEV: cross-device link not permitted"},
      {ETXTBSY, "ETXTBSY: text file is busy"}, {ENAMETOOLONG, "ENAMETOOLONG: name too long"},
  };
  std::string o = "EUNKNOWN: " + std::string(strerror(e));
  for (const auto &k : known) if (k.code == e) o = k.text;
  o += std::string(", ") + call;
  std::string at = path;
#ifdef _WIN32
  for (char &c : at) if (c == '/') c = '\\';
#endif
  return path.empty() ? o : o + " '" + at + "'";
}

} // namespace td
