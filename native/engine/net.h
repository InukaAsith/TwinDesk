// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Sockets, the same on the three systems. Windows has its own headers, its own way to say what went wrong and to close one;
// its errors come out as everyone else's (ECONNRESET, …). A SOCKET is kept as an int: Windows' handles fit.
#pragma once
#include <cerrno>
#include <cstdint>
#include <cstring>
#include <memory>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <mstcpip.h>
#undef ERROR // a word windows.h takes for itself
#ifdef _MSC_VER
#include <BaseTsd.h>
using ssize_t = SSIZE_T;
#endif
#ifndef EHOSTDOWN
#define EHOSTDOWN 10064
#endif
#else
#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

namespace td::net {

// What a thread reads the network into: static thread_local const Room b. Made when the thread first reads; as an array of its own
// every thread of ours carried it, also those that never do.
struct Room {
  static constexpr size_t size = 65536;
  const std::unique_ptr<char[]> at{new char[size]};
  operator char *() const { return at.get(); }
};

#ifdef _WIN32

inline void start() { // before the first socket
  static const int up = [] { WSADATA d; return WSAStartup(MAKEWORD(2, 2), &d); }();
  (void)up;
}
inline int known(int e) {
  switch (e) {
  case WSAEWOULDBLOCK: return EAGAIN;
  case WSAEINTR: return EINTR;
  case WSAEINPROGRESS: return EINPROGRESS;
  case WSAECONNRESET: case WSAENETRESET: return ECONNRESET;
  case WSAECONNABORTED: return ECONNABORTED;
  case WSAESHUTDOWN: return EPIPE;
  case WSAETIMEDOUT: return ETIMEDOUT;
  case WSAECONNREFUSED: return ECONNREFUSED;
  case WSAEHOSTUNREACH: return EHOSTUNREACH;
  case WSAENETUNREACH: return ENETUNREACH;
  case WSAENETDOWN: return ENETDOWN;
  case WSAEHOSTDOWN: return EHOSTDOWN;
  case WSAEADDRINUSE: return EADDRINUSE;
  case WSAEADDRNOTAVAIL: return EADDRNOTAVAIL;
  case WSAEACCES: return EACCES;
  case WSAEMFILE: return EMFILE;
  case WSAENOBUFS: return ENOBUFS;
  case WSAEMSGSIZE: return EMSGSIZE;
  case WSAENOTCONN: return ENOTCONN;
  case WSAEINVAL: return EINVAL;
  default: return e;
  }
}
inline int error() { return known(WSAGetLastError()); }
inline void clear() { WSASetLastError(0); }
inline void close(int fd) { closesocket(SOCKET(fd)); }
inline void nonblock(int fd) {
  u_long on = 1;
  ioctlsocket(SOCKET(fd), FIONBIO, &on);
  SetHandleInformation(HANDLE(SOCKET(fd)), HANDLE_FLAG_INHERIT, 0); // not for the programs we start
}
inline int socket(int family, int type) {
  start();
  const int fd = int(::socket(family, type, 0));
  if (fd >= 0 && type == SOCK_DGRAM) { // somebody not there any more is no error of the next recvfrom
    DWORD off = 0, n = 0;
    WSAIoctl(SOCKET(fd), _WSAIOW(IOC_VENDOR, 12) /* SIO_UDP_CONNRESET */, &off, sizeof off, nullptr, 0, &n, nullptr, nullptr);
  }
  return fd;
}
inline int accept(int fd) { return int(::accept(SOCKET(fd), nullptr, nullptr)); }
inline ssize_t recv(int fd, void *b, size_t n, int flags = 0) { return ::recv(SOCKET(fd), static_cast<char *>(b), int(n), flags); }
inline ssize_t send(int fd, const void *b, size_t n) { return ::send(SOCKET(fd), static_cast<const char *>(b), int(n), 0); }
inline ssize_t recvfrom(int fd, void *b, size_t n, sockaddr *a, socklen_t *len) { return ::recvfrom(SOCKET(fd), static_cast<char *>(b), int(n), 0, a, len); }
inline ssize_t sendto(int fd, const void *b, size_t n, const sockaddr *a, socklen_t len) { return ::sendto(SOCKET(fd), static_cast<const char *>(b), int(n), 0, a, len); }
inline void set(int fd, int level, int name, int v = 1) { ::setsockopt(SOCKET(fd), level, name, reinterpret_cast<const char *>(&v), sizeof v); }
inline int failed(int fd) { // why a connection didn't come up; 0: it did
  int e = 0;
  socklen_t n = sizeof e;
  ::getsockopt(SOCKET(fd), SOL_SOCKET, SO_ERROR, reinterpret_cast<char *>(&e), &n);
  return known(e);
}
inline void half(int fd) { ::shutdown(SOCKET(fd), SD_SEND); }
inline void rebind(int) {} // SO_REUSEADDR lets another program take the port here; without it a new start finds it free all the same
inline bool pending(int e) { return e == EAGAIN || e == EINPROGRESS; } // connect() goes on
// A port of this computer nobody has says so at once: Windows asks it again for two seconds (libuv does the same).
inline int connect(int fd, const sockaddr *a, socklen_t len) {
  const auto *v4 = reinterpret_cast<const sockaddr_in *>(a);
  const auto *v6 = reinterpret_cast<const sockaddr_in6 *>(a);
  if (a->sa_family == AF_INET ? (ntohl(v4->sin_addr.s_addr) >> 24) == 127 : a->sa_family == AF_INET6 && IN6_IS_ADDR_LOOPBACK(&v6->sin6_addr)) {
    struct { USHORT rtt; UCHAR retries; } p{0xffff, 0xfe}; // TCP_INITIAL_RTO_PARAMETERS: the usual time, no retries
    DWORD n = 0;
    WSAIoctl(SOCKET(fd), _WSAIOW(IOC_VENDOR, 17) /* SIO_TCP_INITIAL_RTO */, &p, sizeof p, nullptr, 0, &n, nullptr, nullptr);
  }
  return ::connect(SOCKET(fd), a, len);
}

#else

inline void start() {}
inline int error() { return errno; }
inline void clear() { errno = 0; }
inline void close(int fd) { ::close(fd); }
inline void nonblock(int fd) { ::fcntl(fd, F_SETFL, ::fcntl(fd, F_GETFL) | O_NONBLOCK), ::fcntl(fd, F_SETFD, FD_CLOEXEC); }
inline int socket(int family, int type) { return ::socket(family, type, 0); }
inline int connect(int fd, const sockaddr *a, socklen_t len) { return ::connect(fd, a, len); }
inline int accept(int fd) { return ::accept(fd, nullptr, nullptr); }
inline ssize_t recv(int fd, void *b, size_t n, int flags = 0) { return ::recv(fd, b, n, flags); }
inline ssize_t send(int fd, const void *b, size_t n) { return ::send(fd, b, n, 0); }
inline ssize_t recvfrom(int fd, void *b, size_t n, sockaddr *a, socklen_t *len) { return ::recvfrom(fd, b, n, 0, a, len); }
inline ssize_t sendto(int fd, const void *b, size_t n, const sockaddr *a, socklen_t len) { return ::sendto(fd, b, n, 0, a, len); }
inline void set(int fd, int level, int name, int v = 1) { ::setsockopt(fd, level, name, &v, sizeof v); }
inline int failed(int fd) {
  int e = 0;
  socklen_t n = sizeof e;
  ::getsockopt(fd, SOL_SOCKET, SO_ERROR, &e, &n);
  return e;
}
inline void half(int fd) { ::shutdown(fd, SHUT_WR); }
inline void rebind(int fd) { set(fd, SOL_SOCKET, SO_REUSEADDR); }
inline bool pending(int e) { return e == EINPROGRESS; }

#endif

inline bool again(int e) { return e == EAGAIN || e == EWOULDBLOCK || e == EINTR; }
// For what's being sent. The Mac has no room for a moment when much goes at once, and Node (libuv) waits then too.
inline bool full(int e) { return again(e) || e == ENOBUFS; }

} // namespace td::net
