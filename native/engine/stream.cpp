// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "stream.h"
#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

namespace td {

int Stream::connect(const std::string &path, int &error) {
  sockaddr_un a{};
  a.sun_family = AF_UNIX;
  if (path.size() >= sizeof a.sun_path) return error = ENAMETOOLONG, -1;
  memcpy(a.sun_path, path.data(), path.size());
  const int fd = ::socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) return error = errno, -1;
  fcntl(fd, F_SETFD, FD_CLOEXEC), fcntl(fd, F_SETFL, O_NONBLOCK);
  if (::connect(fd, reinterpret_cast<sockaddr *>(&a), sizeof a) != 0) return error = errno, ::close(fd), -1;
  return fd;
}

Stream::Stream(Loop &loop, int fd, Options o, std::function<void(const std::string &)> data, std::function<void(int)> ended) : loop_(loop), o_(o), data_(std::move(data)), ended_(std::move(ended)), fd_(fd) {
  fcntl(fd_, F_SETFL, fcntl(fd_, F_GETFL) | O_NONBLOCK);
#ifdef SO_NOSIGPIPE
  const int yes = 1;
  setsockopt(fd_, SOL_SOCKET, SO_NOSIGPIPE, &yes, sizeof yes);
#endif
  loop_.watch(fd_, false, [this](bool readable, bool writable) {
    const auto alive = alive_;
    if (writable) flush();
    if (*alive && fd_ >= 0 && readable) ready(true);
  });
  if (!o_.read) loop_.want(fd_, false, false);
}
Stream::~Stream() {
  *alive_ = false;
  if (fd_ >= 0) loop_.unwatch(fd_), ::close(fd_);
}
void Stream::over(int error) {
  if (fd_ < 0) return;
  loop_.unwatch(fd_), ::close(fd_), fd_ = -1;
  rest_.clear();
  loop_.post([this, alive = alive_, error] { if (*alive) ended_(error); });
}
void Stream::ready(bool) {
  if (!o_.read) return over(EPIPE); // only a hang-up or an error tells of itself there
  char b[65536];
  const ssize_t n = ::read(fd_, b, sizeof b);
  if (n > 0) return data_(std::string(b, size_t(n)));
  if (n == 0) return over(0);
  if (errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR) over(errno);
}
void Stream::write(const std::string &bytes) {
  if (fd_ < 0 || last_) return;
  const bool idle = rest_.empty();
  rest_ += bytes;
  if (rest_.size() > o_.most) return over(ENOBUFS);
  if (idle) flush();
}
void Stream::finish() {
  last_ = true;
  if (fd_ >= 0 && rest_.empty()) over(0);
}
void Stream::flush() {
  while (fd_ >= 0 && !rest_.empty()) {
#ifdef MSG_NOSIGNAL
    ssize_t n = ::send(fd_, rest_.data(), rest_.size(), MSG_NOSIGNAL);
    if (n < 0 && errno == ENOTSOCK) n = ::write(fd_, rest_.data(), rest_.size());
#else
    const ssize_t n = ::write(fd_, rest_.data(), rest_.size());
#endif
    if (n > 0) rest_.erase(0, size_t(n));
    else if (n < 0 && errno == EINTR) continue;
    else if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) return loop_.want(fd_, o_.read, true);
    else return over(n < 0 ? errno : EPIPE);
  }
  if (fd_ < 0) return;
  if (last_) return over(0);
  loop_.want(fd_, o_.read, false);
}

} // namespace td
