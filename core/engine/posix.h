// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files by number, as Unix has them, on Windows too. Its programs have a manifest that makes text UTF-8 (Windows 10 1903 on), so
// names are the same there.
#pragma once
#include <cerrno>
#include <cstdint>
#include <fcntl.h>
#include <sys/stat.h>
#include <algorithm>
#include <string>
#ifdef _WIN32
#include "net.h"
#include <io.h>
#else
#include <unistd.h>
#endif

namespace td::file {

#ifdef _WIN32

constexpr int kRead = _O_RDONLY | _O_BINARY | _O_NOINHERIT, kAppend = _O_WRONLY | _O_APPEND | _O_BINARY | _O_NOINHERIT, kBoth = _O_RDWR | _O_BINARY | _O_NOINHERIT, kCreate = _O_CREAT;

// A path for Windows, as Node gives it: a long one works too, and a name that ends in a dot or a space is that name.
inline std::wstring wide(const std::string &p) {
  std::string s = p;
  for (char &c : s) if (c == '/') c = '\\';
  const bool share = s.size() > 2 && s[0] == '\\' && s[1] == '\\' && s[2] != '?' && s[2] != '.';
  const bool drive = s.size() > 2 && ((s[0] | 32) >= 'a' && (s[0] | 32) <= 'z') && s[1] == ':' && s[2] == '\\';
  if (share || drive) {
    bool odd = false, dots = false; // dots: "." and "..", which this form doesn't follow
    for (size_t at = share ? 2 : 3, end; at < s.size(); at = end + 1) {
      end = std::min(s.find('\\', at), s.size());
      const std::string n = s.substr(at, end - at);
      if (n == "." || n == "..") dots = true;
      else if (!n.empty() && (n.back() == '.' || n.back() == ' ')) odd = true;
    }
    if (s.size() > 240 || (odd && !dots)) s = share ? "\\\\?\\UNC" + s.substr(1) : "\\\\?\\" + s;
  }
  const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0);
  std::wstring o(size_t(n), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), o.data(), n);
  return o;
}

// Others may delete or rename it while it's open, as on Unix.
inline int open(const char *path, int how) {
  const bool writes = (how & (_O_WRONLY | _O_RDWR)) != 0;
  const std::wstring at = wide(path);
  const wchar_t *name = at.c_str();
  if (at.empty()) return errno = ENOENT, -1;
  const DWORD access = how & _O_APPEND ? FILE_APPEND_DATA | SYNCHRONIZE : writes ? GENERIC_READ | GENERIC_WRITE : GENERIC_READ;
  const HANDLE h = CreateFileW(name, access, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, how & _O_CREAT ? OPEN_ALWAYS : OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL | (writes ? 0 : FILE_FLAG_BACKUP_SEMANTICS), nullptr); // a folder opens for reading, as on Unix
  if (h == INVALID_HANDLE_VALUE) {
    const DWORD e = GetLastError(), a = e == ERROR_ACCESS_DENIED ? GetFileAttributesW(name) : INVALID_FILE_ATTRIBUTES;
    errno = a != INVALID_FILE_ATTRIBUTES && a & FILE_ATTRIBUTE_DIRECTORY ? EISDIR : e == ERROR_FILE_NOT_FOUND || e == ERROR_PATH_NOT_FOUND || e == ERROR_INVALID_NAME ? ENOENT : e == ERROR_ACCESS_DENIED || e == ERROR_SHARING_VIOLATION ? EACCES : e == ERROR_DISK_FULL ? ENOSPC : EIO;
    return -1;
  }
  const int fd = _open_osfhandle(intptr_t(h), how & _O_APPEND);
  if (fd < 0) CloseHandle(h);
  return fd;
}
inline int close(int fd) { return ::_close(fd); }
inline ssize_t read(int fd, void *b, size_t n) { return ::_read(fd, b, unsigned(n)); }
inline ssize_t write(int fd, const void *b, size_t n) { return ::_write(fd, b, unsigned(n)); }
inline bool went(BOOL ok) {
  if (ok) return true;
  const DWORD e = GetLastError();
  errno = e == ERROR_DISK_FULL || e == ERROR_HANDLE_DISK_FULL ? ENOSPC : e == ERROR_ACCESS_DENIED ? EACCES : e == ERROR_INVALID_FUNCTION ? EISDIR : EIO; // EISDIR: a folder's reading
  return false;
}
inline ssize_t pread(int fd, void *b, size_t n, int64_t at) {
  OVERLAPPED o{};
  o.Offset = DWORD(at), o.OffsetHigh = DWORD(at >> 32);
  DWORD got = 0;
  if (!ReadFile(HANDLE(_get_osfhandle(fd)), b, DWORD(n), &got, &o)) return GetLastError() == ERROR_HANDLE_EOF ? 0 : went(FALSE) ? 0 : -1;
  return got;
}
inline ssize_t pwrite(int fd, const void *b, size_t n, int64_t at) {
  OVERLAPPED o{};
  o.Offset = DWORD(at), o.OffsetHigh = DWORD(at >> 32);
  DWORD put = 0;
  return went(WriteFile(HANDLE(_get_osfhandle(fd)), b, DWORD(n), &put, &o)) ? ssize_t(put) : -1;
}
inline bool size(int fd, int64_t to) { // makes it that long
  const int e = _chsize_s(fd, to);
  if (e) errno = e;
  return !e;
}
struct Info { bool ok = false, plain = false, folder = false; int64_t size = 0; };
inline Info info(int fd) {
  const HANDLE h = HANDLE(_get_osfhandle(fd));
  BY_HANDLE_FILE_INFORMATION x;
  if (!GetFileInformationByHandle(h, &x)) return {};
  const bool folder = (x.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
  return {true, !folder && GetFileType(h) == FILE_TYPE_DISK, folder, int64_t(uint64_t(x.nFileSizeHigh) << 32 | x.nFileSizeLow)};
}

#else

constexpr int kRead = O_RDONLY | O_CLOEXEC | O_NONBLOCK, kAppend = O_WRONLY | O_APPEND | O_CLOEXEC, kBoth = O_RDWR | O_CLOEXEC, kCreate = O_CREAT; // kRead: a pipe with nobody at its other end doesn't hold us

inline int open(const char *path, int how) { return ::open(path, how, 0644); }
inline int close(int fd) { return ::close(fd); }
inline ssize_t read(int fd, void *b, size_t n) { return ::read(fd, b, n); }
inline ssize_t write(int fd, const void *b, size_t n) { return ::write(fd, b, n); }
inline ssize_t pread(int fd, void *b, size_t n, int64_t at) { return ::pread(fd, b, n, off_t(at)); }
inline ssize_t pwrite(int fd, const void *b, size_t n, int64_t at) { return ::pwrite(fd, b, n, off_t(at)); }
inline bool size(int fd, int64_t to) { return ::ftruncate(fd, off_t(to)) == 0; }
struct Info { bool ok = false, plain = false, folder = false; int64_t size = 0; };
inline Info info(int fd) {
  struct stat s;
  if (::fstat(fd, &s) != 0) return {};
  return {true, S_ISREG(s.st_mode), S_ISDIR(s.st_mode), int64_t(s.st_size)};
}

#endif

} // namespace td::file
