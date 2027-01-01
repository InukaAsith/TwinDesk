// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The capture's side of portal.h.
#include "../../engine/json.h"
#include "portal.h"
#include <cstddef>
#include <cstring>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

namespace td {

int portalAsk(const std::string &at, const std::string &id) {
  sockaddr_un a{};
  a.sun_family = AF_UNIX;
  if (at.empty() || at.size() + 1 > sizeof a.sun_path) return -1;
  memcpy(a.sun_path + 1, at.data(), at.size()); // starts with a 0: no file
  const int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
  if (fd < 0) return -1;
  const std::string line = id + "\n";
  if (connect(fd, reinterpret_cast<sockaddr *>(&a), socklen_t(offsetof(sockaddr_un, sun_path) + 1 + at.size())) == 0 && send(fd, line.data(), line.size(), MSG_NOSIGNAL) == ssize_t(line.size())) return fd;
  close(fd);
  return -1;
}

bool portalAnswer(int fd, int &pipewire, uint32_t &node, std::string &why) {
  pipewire = -1;
  std::string got;
  while (got.find('\n') == std::string::npos) {
    char b[2048];
    alignas(cmsghdr) char c[CMSG_SPACE(sizeof(int))];
    iovec v{b, sizeof b};
    msghdr m{};
    m.msg_iov = &v, m.msg_iovlen = 1, m.msg_control = c, m.msg_controllen = sizeof c;
    const ssize_t n = recvmsg(fd, &m, MSG_CMSG_CLOEXEC);
    if (n < 0 && errno == EINTR) continue;
    for (cmsghdr *h = n >= 0 ? CMSG_FIRSTHDR(&m) : nullptr; h; h = CMSG_NXTHDR(&m, h))
      if (h->cmsg_level == SOL_SOCKET && h->cmsg_type == SCM_RIGHTS && h->cmsg_len == CMSG_LEN(sizeof(int))) {
        if (pipewire >= 0) close(pipewire);
        memcpy(&pipewire, CMSG_DATA(h), sizeof(int));
      }
    if (n <= 0 || got.size() > 8192) break;
    got.append(b, size_t(n));
  }
  Json a;
  const double at = Json::parse(got, a) ? a["node"].num(-1) : -1;
  if (pipewire >= 0 && at >= 0 && at < 4294967295.0) return node = uint32_t(at), true;
  if (pipewire >= 0) close(pipewire);
  pipewire = -1;
  why = a["error"].s().empty() ? "the desktop didn’t give its screen" : a["error"].s();
  return false;
}

} // namespace td
