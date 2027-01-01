// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugfiles.h"
#include "plugsql.h"
#include "loop.h"
#include "program.h"
#include "../ada/ada.h"
#include "crypto.h"
#include "disk.h"
#include "js.h"
#include "net.h"
#include "plugstore.h"
#include <algorithm>
#include <cmath>
#include <filesystem>
#include <functional>
#include <map>
#include <openssl/bio.h>
#include <openssl/ec.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/pem.h>
#include <openssl/rand.h>
#include <openssl/x509.h>
#include <sys/stat.h>
#ifdef _WIN32
#include "windows/text.h"
#include <io.h>
#include <sys/utime.h>
#include <fcntl.h>
#include <lmcons.h>
#include <iphlpapi.h>
#undef X509_NAME // wincrypt.h has one too
#else
#include <csignal>
#include <dirent.h>
#include <fcntl.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netdb.h>
#include <pwd.h>
#include <sys/resource.h>
#include <sys/statvfs.h>
#include <sys/time.h>
#include <sys/utsname.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach/mach.h>
#include <net/if_dl.h>
#include <sys/clonefile.h>
#include <sys/sysctl.h>
#else
#include <netpacket/packet.h>
#endif
#endif

#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif
#ifndef _WIN32
extern char **environ;
#endif

namespace td::plug {
namespace {

namespace fs = std::filesystem;
constexpr size_t kMost = size_t(1) << 30; // of a file read whole

Out fine() { return {}; }
Out value(Json v) { Out o; o.kind = Out::Value, o.v = std::move(v); return o; }
Out raw(std::string b) { Out o; o.kind = Out::Bytes, o.b = std::move(b); return o; }
Out bad(int e, const char *call, const std::string &path = {}, const std::string &dest = {}) {
  Out o;
  o.kind = Out::Error, o.b = fileError(e, call, path), o.call = call, o.path = path, o.dest = dest;
  if (!dest.empty()) o.b += " -> '" + dest + "'";
#ifdef _WIN32
  if (e == ENOTEMPTY) o.b.replace(0, o.b.find(','), "ENOTEMPTY: directory not empty");
#else
  if (e == ENOTEMPTY || e == EEXIST) if (std::string(call) == "rmdir") o.b.replace(0, o.b.find(','), "ENOTEMPTY: directory not empty");
#endif
  o.code = o.b.substr(0, o.b.find(':'));
  return o;
}
Out wrong(const std::string &code, const std::string &text) {
  Out o;
  o.kind = Out::Error, o.code = code, o.b = text;
  return o;
}

#ifdef _WIN32
int last(DWORD e = GetLastError()) { // Windows' as errno
  if (e == ERROR_DIR_NOT_EMPTY) return ENOTEMPTY;
  if (e == ERROR_SHARING_VIOLATION || e == ERROR_LOCK_VIOLATION) return EBUSY;
  if (e == ERROR_INVALID_NAME) return ENOENT;
  const auto c = std::error_code(int(e), std::system_category()).default_error_condition();
  return c.category() == std::generic_category() ? c.value() : EIO;
}
std::wstring at(const std::string &p) {
  std::wstring w = wide(p);
  for (wchar_t &c : w) if (c == L'/') c = L'\\';
  if (w.size() > 240 && w.size() > 2 && w[1] == L':') w = L"\\\\?\\" + w;
  return w;
}
double when(const FILETIME &t) { return double((uint64_t(t.dwHighDateTime) << 32 | t.dwLowDateTime) / 10) / 1000 - 11644473600000.0; }
FILETIME time(double ms) {
  const auto n = uint64_t((ms + 11644473600000.0) * 10000);
  return {DWORD(n), DWORD(n >> 32)};
}
#else
#endif

// [kind, size, mode, mtime, atime, ctime, birthtime, ino, dev, links, uid, gid]; kind: 1 file, 2 folder, 3 link, 4 other
#ifdef _WIN32
Json told(HANDLE h, bool link) {
  BY_HANDLE_FILE_INFORMATION i{};
  if (GetFileType(h) != FILE_TYPE_DISK) return Json::List{4, 0, 0666, 0, 0, 0, 0, "0", 0, 1, 0, 0};
  if (!GetFileInformationByHandle(h, &i)) return Json();
  const bool dir = i.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY, only = i.dwFileAttributes & FILE_ATTRIBUTE_READONLY;
  FILE_BASIC_INFO b{};
  double changed = when(i.ftLastWriteTime);
  if (GetFileInformationByHandleEx(h, FileBasicInfo, &b, sizeof b)) changed = double(b.ChangeTime.QuadPart / 10) / 1000 - 11644473600000.0;
  return Json::List{link ? 3 : dir ? 2 : 1, double(uint64_t(i.nFileSizeHigh) << 32 | i.nFileSizeLow), (link ? 0120000 : dir ? 040000 : 0100000) | (only ? 0444 : 0666), when(i.ftLastWriteTime), when(i.ftLastAccessTime), changed,
      when(i.ftCreationTime), std::to_string(uint64_t(i.nFileIndexHigh) << 32 | i.nFileIndexLow), double(i.dwVolumeSerialNumber), double(i.nNumberOfLinks), 0, 0};
}
Out stat(const std::string &p, bool link, const char *call) {
  const auto open = [&](DWORD more) { return CreateFileW(at(p).c_str(), FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | more, nullptr); };
  bool is = false;
  HANDLE h = INVALID_HANDLE_VALUE;
  if (link) {
    h = open(FILE_FLAG_OPEN_REPARSE_POINT);
    FILE_ATTRIBUTE_TAG_INFO t{};
    is = h != INVALID_HANDLE_VALUE && GetFileInformationByHandleEx(h, FileAttributeTagInfo, &t, sizeof t) && (t.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) && (t.ReparseTag == IO_REPARSE_TAG_SYMLINK || t.ReparseTag == IO_REPARSE_TAG_MOUNT_POINT);
    if (h != INVALID_HANDLE_VALUE && !is) CloseHandle(h), h = INVALID_HANDLE_VALUE;
  }
  if (h == INVALID_HANDLE_VALUE) h = open(0);
  if (h == INVALID_HANDLE_VALUE) return bad(last(), call, p);
  Json v = told(h, is);
  const DWORD e = GetLastError();
  CloseHandle(h);
  return v.kind() == Json::Null ? bad(last(e), call, p) : value(std::move(v));
}
#else
Json told(const struct stat &s) {
#ifdef __APPLE__
  const auto ms = [](const timespec &t) { return double(t.tv_sec) * 1000 + double(t.tv_nsec) / 1e6; };
  const double m = ms(s.st_mtimespec), a = ms(s.st_atimespec), c = ms(s.st_ctimespec), b = ms(s.st_birthtimespec);
#else
  const auto ms = [](const timespec &t) { return double(t.tv_sec) * 1000 + double(t.tv_nsec) / 1e6; };
  const double m = ms(s.st_mtim), a = ms(s.st_atim), c = ms(s.st_ctim), b = std::min(m, c);
#endif
  return Json::List{S_ISREG(s.st_mode) ? 1 : S_ISDIR(s.st_mode) ? 2 : S_ISLNK(s.st_mode) ? 3 : 4, double(s.st_size), double(s.st_mode), m, a, c, b, std::to_string(s.st_ino), double(s.st_dev), double(s.st_nlink), double(s.st_uid), double(s.st_gid)};
}
Out stat(const std::string &p, bool link, const char *call) {
  struct stat s;
  return (link ? ::lstat(p.c_str(), &s) : ::stat(p.c_str(), &s)) ? bad(errno, call, p) : value(told(s));
}
#endif

int opened(const std::string &p, const std::string &how, int mode) { // -1: errno
  const bool plus = how.find('+') != std::string::npos, only = how.find('x') != std::string::npos;
  const char k = how.empty() ? 'r' : how[0];
#ifdef _WIN32
  const DWORD want = k == 'r' ? GENERIC_READ | (plus ? GENERIC_WRITE : 0) : k == 'a' ? FILE_APPEND_DATA | (plus ? GENERIC_READ : 0) : GENERIC_WRITE | (plus ? GENERIC_READ : 0);
  const DWORD make = k == 'r' ? OPEN_EXISTING : only ? CREATE_NEW : k == 'a' ? OPEN_ALWAYS : CREATE_ALWAYS;
  DWORD looks = k != 'r' && !(mode & 0200) ? FILE_ATTRIBUTE_READONLY : FILE_ATTRIBUTE_NORMAL;
  if (make == CREATE_ALWAYS) if (const DWORD had = GetFileAttributesW(at(p).c_str()); had != INVALID_FILE_ATTRIBUTES) looks |= had & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM); // else it's refused
  const HANDLE h = CreateFileW(at(p).c_str(), want, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, make, looks, nullptr);
  if (h == INVALID_HANDLE_VALUE) {
    const DWORD e = GetLastError(), a = GetFileAttributesW(at(p).c_str());
    errno = a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY) && e == ERROR_ACCESS_DENIED ? EISDIR : last(e);
    return -1;
  }
  return _open_osfhandle(intptr_t(h), (k == 'a' ? _O_APPEND : 0) | _O_BINARY);
#else
  int f = plus ? O_RDWR : k == 'r' ? O_RDONLY : O_WRONLY;
  if (k == 'w') f |= O_CREAT | (only ? O_EXCL : O_TRUNC);
  if (k == 'a') f |= O_CREAT | O_APPEND | (only ? O_EXCL : 0);
  int fd;
  while ((fd = ::open(p.c_str(), f | O_CLOEXEC, mode_t(mode))) < 0 && errno == EINTR) {}
  return fd;
#endif
}
void shut(int fd) {
#ifdef _WIN32
  _close(fd);
#else
  ::close(fd);
#endif
}
#ifdef _WIN32
int64_t some(int fd, char *b, size_t n, int64_t pos) { // pos < 0: where it is
  const HANDLE h = HANDLE(_get_osfhandle(fd));
  DWORD got = 0;
  OVERLAPPED o{};
  LARGE_INTEGER was{};
  if (pos >= 0) o.Offset = DWORD(pos), o.OffsetHigh = DWORD(uint64_t(pos) >> 32), SetFilePointerEx(h, {}, &was, FILE_CURRENT);
  const BOOL ok = ReadFile(h, b, DWORD(std::min<size_t>(n, 1 << 30)), &got, pos >= 0 ? &o : nullptr);
  const DWORD e = GetLastError();
  if (pos >= 0) SetFilePointerEx(h, was, nullptr, FILE_BEGIN);
  if (ok || e == ERROR_HANDLE_EOF || e == ERROR_BROKEN_PIPE) return got;
  return errno = last(e), -1;
}
int64_t put(int fd, const char *b, size_t n, int64_t pos) {
  const HANDLE h = HANDLE(_get_osfhandle(fd));
  DWORD got = 0;
  OVERLAPPED o{};
  LARGE_INTEGER was{};
  if (pos >= 0) o.Offset = DWORD(pos), o.OffsetHigh = DWORD(uint64_t(pos) >> 32), SetFilePointerEx(h, {}, &was, FILE_CURRENT);
  const BOOL ok = WriteFile(h, b, DWORD(std::min<size_t>(n, 1 << 30)), &got, pos >= 0 ? &o : nullptr);
  const DWORD e = GetLastError();
  if (pos >= 0) SetFilePointerEx(h, was, nullptr, FILE_BEGIN);
  if (ok) return got;
  return errno = e == ERROR_DISK_FULL ? ENOSPC : last(e), -1;
}
#else
int64_t some(int fd, char *b, size_t n, int64_t pos) {
  ssize_t r;
  while ((r = pos >= 0 ? ::pread(fd, b, n, off_t(pos)) : ::read(fd, b, n)) < 0 && errno == EINTR) {}
  return r;
}
int64_t put(int fd, const char *b, size_t n, int64_t pos) {
  ssize_t r;
  while ((r = pos >= 0 ? ::pwrite(fd, b, n, off_t(pos)) : ::write(fd, b, n)) < 0 && errno == EINTR) {}
  return r;
}
#endif
int all(int fd, const std::string &b, int64_t pos) { // 0, or errno
  for (size_t k = 0; k < b.size();) {
    const int64_t n = put(fd, b.data() + k, b.size() - k, pos < 0 ? -1 : pos + int64_t(k));
    if (n < 0) return errno;
    k += size_t(n);
  }
  return 0;
}
Out whole(const std::string &p) {
#ifndef _WIN32
  struct stat s;
#endif
  const int fd = opened(p, "r", 0);
  if (fd < 0) {
#ifdef _WIN32
    if (errno == EISDIR) return bad(EISDIR, "read");
#endif
    return bad(errno, "open", p);
  }
  size_t guess = 0;
#ifdef _WIN32
  LARGE_INTEGER size{};
  if (GetFileSizeEx(HANDLE(_get_osfhandle(fd)), &size)) guess = size_t(size.QuadPart);
#else
  if (::fstat(fd, &s) == 0 && s.st_size > 0 && S_ISREG(s.st_mode)) guess = size_t(s.st_size);
#endif
  if (guess > kMost) return shut(fd), wrong("ERR_FS_FILE_TOO_LARGE", "File size (" + std::to_string(guess) + ") is greater than 1 GiB");
  std::string b(guess + 1, 0);
  size_t n = 0;
  for (;;) {
    if (n == b.size()) b.resize(std::min(kMost + 1, b.size() * 2 + 65536));
    if (n > kMost) return shut(fd), wrong("ERR_FS_FILE_TOO_LARGE", "File size is greater than 1 GiB");
    const int64_t got = some(fd, b.data() + n, b.size() - n, -1);
    if (got < 0) {
      const int e = errno;
      return shut(fd), bad(e, "read");
    }
    if (!got) break;
    n += size_t(got);
  }
  shut(fd), b.resize(n);
  return raw(std::move(b));
}
Out store(const In &p, const std::string &b, const std::string &how, int mode) {
  if (p.s.empty() && p.n > 0) { // one that's open
    const int e = all(int(p.i()), b, -1);
    return e ? bad(e, "write") : fine();
  }
  const int fd = opened(p.s, how, mode);
  if (fd < 0) return bad(errno, "open", p.s);
  const int e = all(fd, b, -1);
  shut(fd);
  return e ? bad(e, "write") : fine();
}

int made(const std::string &p, int mode) { // 0, or errno
#ifdef _WIN32
  (void)mode;
  return CreateDirectoryW(at(p).c_str(), nullptr) ? 0 : last();
#else
  return ::mkdir(p.c_str(), mode_t(mode)) ? errno : 0;
#endif
}
bool folder(const std::string &p) {
#ifdef _WIN32
  const DWORD a = GetFileAttributesW(at(p).c_str());
  return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY);
#else
  struct stat s;
  return ::stat(p.c_str(), &s) == 0 && S_ISDIR(s.st_mode);
#endif
}
Out mkdirs(const std::string &p, int mode) { // the first one made
  std::vector<std::string> todo;
  std::string q = p, first;
  const auto up = [](const std::string &x) {
#ifdef _WIN32
    const size_t k = x.find_last_of("/\\", x.find_last_not_of("/\\"));
#else
    const size_t k = x.rfind('/', x.find_last_not_of('/'));
#endif
    return k == std::string::npos ? std::string() : x.substr(0, k ? k : 1);
  };
  for (;;) {
    const int e = made(q, mode);
    if (!e) {
      first = q;
      break;
    }
    if (e == ENOENT) {
      const std::string u = up(q);
      if (u.empty() || u == q) return bad(e, "mkdir", p);
      todo.push_back(q), q = u;
      continue;
    }
    if (folder(q)) break;
    return bad(e == EEXIST && q != p ? ENOTDIR : e, "mkdir", p);
  }
  for (; !todo.empty(); todo.pop_back()) {
    if (const int e = made(todo.back(), mode); e && !folder(todo.back())) return bad(e, "mkdir", p);
    if (first.empty()) first = todo.back();
  }
  return first.empty() ? fine() : value(first);
}

int remove(const std::string &p, bool dir) { // 0, or errno
#ifdef _WIN32
  const auto w = at(p);
  const auto go = [&] { return dir ? RemoveDirectoryW(w.c_str()) : DeleteFileW(w.c_str()); };
  if (go()) return 0;
  DWORD e = GetLastError();
  const DWORD a = GetFileAttributesW(w.c_str());
  if (e == ERROR_ACCESS_DENIED && a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_READONLY)) {
    SetFileAttributesW(w.c_str(), a & ~DWORD(FILE_ATTRIBUTE_READONLY));
    if (go()) return 0;
    e = GetLastError();
  }
  if (e == ERROR_ACCESS_DENIED) return !dir && a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY) ? EPERM : EPERM;
  if (dir && e == ERROR_DIRECTORY) return ENOENT; // as Node has it there
  return last(e);
#else
  return (dir ? ::rmdir(p.c_str()) : ::unlink(p.c_str())) ? errno : 0;
#endif
}
std::vector<std::pair<std::string, int>> within(const std::string &p, int &e) {
  std::vector<std::pair<std::string, int>> o;
  e = 0;
#ifdef _WIN32
  WIN32_FIND_DATAW d;
  const HANDLE h = FindFirstFileExW((at(p) + L"\\*").c_str(), FindExInfoBasic, &d, FindExSearchNameMatch, nullptr, FIND_FIRST_EX_LARGE_FETCH);
  if (h == INVALID_HANDLE_VALUE) {
    e = last();
    if (e == EINVAL || GetLastError() == ERROR_DIRECTORY) e = ENOTDIR;
    return o;
  }
  do {
    const std::wstring_view n = d.cFileName;
    const bool link = (d.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) && (d.dwReserved0 == IO_REPARSE_TAG_SYMLINK || d.dwReserved0 == IO_REPARSE_TAG_MOUNT_POINT);
    if (n != L"." && n != L"..") o.emplace_back(narrow(n), link ? 3 : d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY ? 2 : 1);
  } while (FindNextFileW(h, &d));
  FindClose(h);
#else
  DIR *d = ::opendir(p.c_str());
  if (!d) return e = errno, o;
  while (const dirent *x = ::readdir(d)) {
    const std::string n = x->d_name;
    if (n == "." || n == "..") continue;
    int k = x->d_type == DT_REG ? 1 : x->d_type == DT_DIR ? 2 : x->d_type == DT_LNK ? 3 : 4;
    struct stat s;
    if (x->d_type == DT_UNKNOWN && ::lstat((p + "/" + n).c_str(), &s) == 0) k = S_ISREG(s.st_mode) ? 1 : S_ISDIR(s.st_mode) ? 2 : S_ISLNK(s.st_mode) ? 3 : 4;
    o.emplace_back(n, k);
  }
  ::closedir(d);
#endif
  std::sort(o.begin(), o.end());
  return o;
}
Out rmAll(const std::string &p, bool deep, bool force) {
  Out s = stat(p, true, "lstat");
  if (s.kind == Out::Error) return force && s.code == "ENOENT" ? fine() : s;
  if (s.v.list()[0].num() == 2) {
    if (!deep) return wrong("ERR_FS_EISDIR", "Path is a directory: rm returned EISDIR (is a directory) " + p);
    int e;
    for (const auto &x : within(p, e)) if (Out o = rmAll(p + "/" + x.first, true, true); o.kind == Out::Error) return o;
    if (e) return bad(e, "scandir", p);
    e = remove(p, true);
    return e && e != ENOENT ? bad(e, "rmdir", p) : fine();
  }
  bool dir = false;
#ifdef _WIN32
  const DWORD a = GetFileAttributesW(at(p).c_str());
  dir = a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY); // a link to one goes as one
#endif
  const int e = remove(p, dir);
  return e && !(e == ENOENT && force) ? bad(e, "unlink", p) : fine();
}

// ---- hashes and keys ----
using Md = std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)>;
using Pkey = std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)>;
using Bio = std::unique_ptr<BIO, decltype(&BIO_free)>;
Pkey keyOf(const std::string &pem) {
  const Bio b(BIO_new_mem_buf(pem.data(), int(pem.size())), BIO_free);
  return Pkey(PEM_read_bio_PrivateKey(b.get(), nullptr, nullptr, nullptr), EVP_PKEY_free);
}
template <class F> std::string der(F f) {
  unsigned char *p = nullptr;
  const int n = f(&p);
  std::string o(n > 0 ? reinterpret_cast<char *>(p) : "", n > 0 ? size_t(n) : 0);
  OPENSSL_free(p);
  return o;
}
std::string pemOf(EVP_PKEY *k) {
  const Bio b(BIO_new(BIO_s_mem()), BIO_free);
  char *p = nullptr;
  PEM_write_bio_PKCS8PrivateKey(b.get(), k, nullptr, nullptr, 0, nullptr, nullptr);
  const long n = BIO_get_mem_data(b.get(), &p);
  return std::string(p ? p : "", p ? size_t(n) : 0);
}
Out certificate(const std::string &text, const std::string &key) {
  const Bio b(BIO_new_mem_buf(text.data(), int(text.size())), BIO_free);
  std::unique_ptr<X509, decltype(&X509_free)> x(PEM_read_bio_X509(b.get(), nullptr, nullptr, nullptr), X509_free);
  if (!x) {
    auto *p = reinterpret_cast<const unsigned char *>(text.data());
    x.reset(d2i_X509(nullptr, &p, long(text.size())));
  }
  if (!x) return wrong("ERR_OSSL_PEM_NO_START_LINE", "This isn’t a certificate");
  const auto print = [](auto f) {
    const Bio o(BIO_new(BIO_s_mem()), BIO_free);
    f(o.get());
    char *p = nullptr;
    const long n = BIO_get_mem_data(o.get(), &p);
    return std::string(p ? p : "", p ? size_t(n) : 0);
  };
  bool fits = false;
  if (!key.empty()) if (const Pkey k = keyOf(key); k) fits = X509_check_private_key(x.get(), k.get()) == 1;
  const auto name = [&](const X509_NAME *n) { return print([&](BIO *o) { X509_NAME_print_ex(o, n, 0, XN_FLAG_MULTILINE & ~(ASN1_STRFLGS_ESC_MSB | XN_FLAG_FN_MASK | XN_FLAG_SPC_EQ | XN_FLAG_FN_ALIGN)); }); };
  return value(Json{{"raw", js::base64(der([&](unsigned char **p) { return i2d_X509(x.get(), p); }))}, {"fits", fits}, {"subject", name(X509_get_subject_name(x.get()))}, {"issuer", name(X509_get_issuer_name(x.get()))},
      {"validFrom", print([&](BIO *o) { ASN1_TIME_print(o, X509_get0_notBefore(x.get())); })}, {"validTo", print([&](BIO *o) { ASN1_TIME_print(o, X509_get0_notAfter(x.get())); })}});
}

// ---- a page's address ----
Json parts(const ada::url_aggregator &u) {
  Json l = Json::List{};
  for (const std::string &x : {std::string(u.get_href()), u.get_origin(), std::string(u.get_protocol()), std::string(u.get_username()), std::string(u.get_password()), std::string(u.get_host()), std::string(u.get_hostname()),
           std::string(u.get_port()), std::string(u.get_pathname()), std::string(u.get_search()), std::string(u.get_hash())}) l.push(x);
  return l;
}

#ifdef _WIN32
std::string var(const wchar_t *n) {
  std::wstring b(32767, 0);
  b.resize(GetEnvironmentVariableW(n, b.data(), DWORD(b.size())));
  return narrow(b);
}
#else
std::string var(const char *n) {
  const char *v = getenv(n);
  return v ? v : "";
}
#endif

Json networks() {
  Json o = Json::List{};
  const auto add = [&](const std::string &name, const sockaddr *a, const sockaddr *mask, int prefix, const std::string &mac, bool in) {
    char t[64] = "", m[64] = "";
    if (a->sa_family == AF_INET) {
      inet_ntop(AF_INET, &reinterpret_cast<const sockaddr_in *>(a)->sin_addr, t, sizeof t);
      in_addr n{};
      if (mask) n = reinterpret_cast<const sockaddr_in *>(mask)->sin_addr;
      else n.s_addr = htonl(prefix ? ~0u << (32 - prefix) : 0);
      if (mask) for (prefix = 0; prefix < 32 && (ntohl(n.s_addr) >> (31 - prefix) & 1);) prefix++;
      inet_ntop(AF_INET, &n, m, sizeof m);
      o.push(Json{{"name", name}, {"address", t}, {"netmask", m}, {"family", "IPv4"}, {"mac", mac}, {"internal", in}, {"cidr", std::string(t) + "/" + std::to_string(prefix)}});
    } else if (a->sa_family == AF_INET6) {
      const auto *x = reinterpret_cast<const sockaddr_in6 *>(a);
      inet_ntop(AF_INET6, &x->sin6_addr, t, sizeof t);
      in6_addr n{};
      if (mask) {
        n = reinterpret_cast<const sockaddr_in6 *>(mask)->sin6_addr;
        for (prefix = 0; prefix < 128 && (n.s6_addr[prefix / 8] >> (7 - prefix % 8) & 1);) prefix++;
      } else for (int k = 0; k < prefix; k++) n.s6_addr[k / 8] = uint8_t(n.s6_addr[k / 8] | 0x80 >> k % 8);
      inet_ntop(AF_INET6, &n, m, sizeof m);
      o.push(Json{{"name", name}, {"address", t}, {"netmask", m}, {"family", "IPv6"}, {"mac", mac}, {"internal", in}, {"cidr", std::string(t) + "/" + std::to_string(prefix)}, {"scopeid", double(x->sin6_scope_id)}});
    }
  };
  const auto hex = [](const uint8_t *b) {
    char t[18];
    snprintf(t, sizeof t, "%02x:%02x:%02x:%02x:%02x:%02x", b[0], b[1], b[2], b[3], b[4], b[5]);
    return std::string(t);
  };
#ifdef _WIN32
  ULONG n = 32768;
  std::vector<char> b;
  ULONG r = ERROR_BUFFER_OVERFLOW;
  for (int k = 0; k < 4 && r == ERROR_BUFFER_OVERFLOW; k++) b.resize(n), r = GetAdaptersAddresses(AF_UNSPEC, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER, nullptr, reinterpret_cast<IP_ADAPTER_ADDRESSES *>(b.data()), &n);
  if (r == NO_ERROR) for (auto *a = reinterpret_cast<IP_ADAPTER_ADDRESSES *>(b.data()); a; a = a->Next) {
    if (a->OperStatus != IfOperStatusUp) continue;
    for (auto *u = a->FirstUnicastAddress; u; u = u->Next) add(narrow(a->FriendlyName), u->Address.lpSockaddr, nullptr, u->OnLinkPrefixLength, a->PhysicalAddressLength == 6 ? hex(a->PhysicalAddress) : "00:00:00:00:00:00", a->IfType == IF_TYPE_SOFTWARE_LOOPBACK);
  }
#else
  ifaddrs *all = nullptr;
  if (::getifaddrs(&all) != 0) return o;
  std::map<std::string, std::string> macs;
  for (auto *a = all; a; a = a->ifa_next) if (a->ifa_addr) {
#ifdef __APPLE__
    if (a->ifa_addr->sa_family == AF_LINK) if (const auto *d = reinterpret_cast<const sockaddr_dl *>(a->ifa_addr); d->sdl_alen == 6) macs[a->ifa_name] = hex(reinterpret_cast<const uint8_t *>(LLADDR(d)));
#else
    if (a->ifa_addr->sa_family == AF_PACKET) if (const auto *d = reinterpret_cast<const sockaddr_ll *>(a->ifa_addr); d->sll_halen == 6) macs[a->ifa_name] = hex(d->sll_addr);
#endif
  }
  for (auto *a = all; a; a = a->ifa_next) if (a->ifa_addr && a->ifa_netmask && (a->ifa_flags & IFF_UP) && (a->ifa_flags & IFF_RUNNING)) add(a->ifa_name, a->ifa_addr, a->ifa_netmask, 0, macs.count(a->ifa_name) ? macs[a->ifa_name] : "00:00:00:00:00:00", a->ifa_flags & IFF_LOOPBACK);
  freeifaddrs(all);
#endif
  return o;
}

Json computer() {
  Json env = Json(std::initializer_list<std::pair<std::string, Json>>{});
  std::string home, user, release, host(256, 0);
  double total = 0, free = 0;
  net::start();
  if (gethostname(host.data(), 255) != 0) host = "";
  host = host.c_str();
#ifdef _WIN32
  if (wchar_t *all = GetEnvironmentStringsW()) {
    for (const wchar_t *p = all; *p; p += wcslen(p) + 1) if (const wchar_t *e = wcschr(p + 1, L'='); e && *p != L'=') env.set(narrow({p, size_t(e - p)}), narrow(e + 1));
    FreeEnvironmentStringsW(all);
  }
  home = var(L"USERPROFILE");
  wchar_t u[UNLEN + 1];
  DWORD n = UNLEN + 1;
  if (GetUserNameW(u, &n)) user = narrow(u);
  MEMORYSTATUSEX m{};
  m.dwLength = sizeof m;
  if (GlobalMemoryStatusEx(&m)) total = double(m.ullTotalPhys), free = double(m.ullAvailPhys);
  struct Info { DWORD size, major, minor, build, platform; wchar_t pack[128]; } v{};
  v.size = sizeof v;
  if (const auto f = reinterpret_cast<LONG(WINAPI *)(Info *)>(reinterpret_cast<void *>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion"))); f && f(&v) == 0) release = std::to_string(v.major) + "." + std::to_string(v.minor) + "." + std::to_string(v.build);
  SYSTEM_INFO si{};
  GetSystemInfo(&si);
  const double cpus = si.dwNumberOfProcessors;
  std::wstring cwd(32767, 0), exe(32767, 0);
  cwd.resize(GetCurrentDirectoryW(DWORD(cwd.size()), cwd.data())), exe.resize(GetModuleFileNameW(nullptr, exe.data(), DWORD(exe.size())));
  const std::string here = narrow(cwd), self = narrow(exe);
  const double pid = double(GetCurrentProcessId()), uid = -1;
#else
  for (char **p = environ; p && *p; p++) if (const char *e = strchr(*p, '=')) env.set(js::utf8({*p, size_t(e - *p)}), js::utf8(e + 1));
  const passwd *w = getpwuid(getuid());
  home = !var("HOME").empty() ? var("HOME") : w ? w->pw_dir : "/";
  if (w) user = w->pw_name;
  utsname s{};
  if (uname(&s) == 0) release = s.release;
  const double cpus = double(sysconf(_SC_NPROCESSORS_ONLN));
#ifdef __APPLE__
  uint64_t bytes = 0;
  size_t len = sizeof bytes;
  if (sysctlbyname("hw.memsize", &bytes, &len, nullptr, 0) == 0) total = double(bytes);
  vm_statistics_data_t vm{};
  mach_msg_type_number_t c = HOST_VM_INFO_COUNT;
  if (host_statistics(mach_host_self(), HOST_VM_INFO, reinterpret_cast<host_info_t>(&vm), &c) == KERN_SUCCESS) free = double(vm.free_count) * double(sysconf(_SC_PAGESIZE));
  std::string self(4096, 0);
  uint32_t room = uint32_t(self.size());
  self = _NSGetExecutablePath(self.data(), &room) == 0 ? self.c_str() : "";
  if (char *real = realpath(self.c_str(), nullptr)) self = real, std::free(real);
#else
  const double page = double(sysconf(_SC_PAGESIZE));
  total = double(sysconf(_SC_PHYS_PAGES)) * page, free = double(sysconf(_SC_AVPHYS_PAGES)) * page;
  std::string self(4096, 0);
  const ssize_t k = ::readlink("/proc/self/exe", self.data(), self.size());
  self.resize(k > 0 ? size_t(k) : 0);
#endif
  std::string here(4096, 0);
  here = getcwd(here.data(), here.size()) ? here.c_str() : "";
  const double pid = double(getpid()), uid = double(getuid());
#endif
  return Json{{"env", std::move(env)}, {"home", home}, {"user", user}, {"release", release}, {"host", js::utf8(host)}, {"total", total}, {"free", free}, {"cpus", cpus}, {"cwd", here}, {"exe", self}, {"pid", pid}, {"uid", uid},
#ifdef _WIN32
              {"os", "win32"},
#elif defined(__APPLE__)
              {"os", "darwin"},
#else
              {"os", "linux"},
#endif
#if defined(__aarch64__) || defined(_M_ARM64)
              {"arch", "arm64"}};
#else
              {"arch", "x64"}};
#endif
}

using Op = Out (*)(std::vector<In> &);
Out done(int e, const char *call, const std::string &p, const std::string &to = {}) { return e ? bad(e, call, p, to) : fine(); }
const std::map<std::string, Op> &ops() {
  using A = std::vector<In>;
  static const std::map<std::string, Op> table = {
      // files: read path · write path|fd bytes how mode · stat path · readdir path …
      {"read", [](A &a) { return whole(a[0].s); }},
      {"write", [](A &a) { return store(a[0], a[1].s, a[2].s, int(a[3].i())); }},
      {"stat", [](A &a) { return stat(a[0].s, false, "stat"); }},
      {"lstat", [](A &a) { return stat(a[0].s, true, "lstat"); }},
      {"readdir", [](A &a) {
         int e;
         Json l = Json::List{};
         for (const auto &x : within(a[0].s, e)) l.push(Json::List{js::utf8(x.first), x.second});
         return e ? bad(e, "scandir", a[0].s) : value(std::move(l));
       }},
      {"mkdir", [](A &a) { return a[1].n != 0 ? mkdirs(a[0].s, int(a[2].i())) : done(made(a[0].s, int(a[2].i())), "mkdir", a[0].s); }},
      {"rm", [](A &a) { return rmAll(a[0].s, a[1].n != 0, a[2].n != 0); }},
      {"rmdir", [](A &a) { return done(remove(a[0].s, true), "rmdir", a[0].s); }},
      {"unlink", [](A &a) { return done(remove(a[0].s, false), "unlink", a[0].s); }},
      {"rename", [](A &a) {
#ifdef _WIN32
         return done(MoveFileExW(at(a[0].s).c_str(), at(a[1].s).c_str(), MOVEFILE_REPLACE_EXISTING) ? 0 : GetLastError() == ERROR_ACCESS_DENIED ? EPERM : last(), "rename", a[0].s, a[1].s);
#else
         return done(::rename(a[0].s.c_str(), a[1].s.c_str()) ? errno : 0, "rename", a[0].s, a[1].s);
#endif
       }},
      {"copy", [](A &a) { // from to only-if-it-isn't-there
#ifdef _WIN32
         return done(CopyFileW(at(a[0].s).c_str(), at(a[1].s).c_str(), a[2].n != 0) ? 0 : GetLastError() == ERROR_FILE_EXISTS ? EEXIST : last(), "copyfile", a[0].s, a[1].s);
#else
         struct stat s, t;
         const int from = ::open(a[0].s.c_str(), O_RDONLY | O_CLOEXEC);
         if (from < 0) return bad(errno, "copyfile", a[0].s, a[1].s);
         int e = ::fstat(from, &s) ? errno : S_ISDIR(s.st_mode) ? EISDIR : 0;
         const int to = e ? -1 : ::open(a[1].s.c_str(), O_WRONLY | O_CREAT | O_CLOEXEC | (a[2].n != 0 ? O_EXCL : 0), s.st_mode & 0777);
         if (!e && to < 0) e = errno;
         if (!e && ::fstat(to, &t) == 0 && t.st_ino == s.st_ino && t.st_dev == s.st_dev) return ::close(from), ::close(to), fine(); // itself
         if (!e && ::ftruncate(to, 0)) e = errno;
         std::vector<char> b(1 << 18);
         for (int64_t n; !e && (n = some(from, b.data(), b.size(), -1)) != 0;) {
           if (n < 0) e = errno;
           for (int64_t k = 0, w; !e && k < n; k += w) if ((w = put(to, b.data() + k, size_t(n - k), -1)) < 0) e = errno;
         }
         ::close(from);
         if (to >= 0 && ::close(to) && !e) e = errno;
         if (e && to >= 0) ::unlink(a[1].s.c_str());
         return done(e, "copyfile", a[0].s, a[1].s);
#endif
       }},
      {"realpath", [](A &a) {
#ifdef _WIN32
         const HANDLE h = CreateFileW(at(a[0].s).c_str(), 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
         if (h == INVALID_HANDLE_VALUE) return bad(last(), "realpath", a[0].s);
         std::wstring b(32767, 0);
         b.resize(GetFinalPathNameByHandleW(h, b.data(), DWORD(b.size()), VOLUME_NAME_DOS));
         CloseHandle(h);
         std::string o = narrow(b);
         if (o.rfind("\\\\?\\UNC\\", 0) == 0) o = "\\\\" + o.substr(8);
         else if (o.rfind("\\\\?\\", 0) == 0) o = o.substr(4);
         return value(o);
#else
         char *p = ::realpath(a[0].s.c_str(), nullptr);
         if (!p) return bad(errno, "realpath", a[0].s);
         const std::string o = p;
         ::free(p);
         return value(js::utf8(o));
#endif
       }},
      {"readlink", [](A &a) {
#ifdef _WIN32
         std::error_code e;
         const auto p = fs::read_symlink(fs::path(at(a[0].s)), e);
         return e ? bad(EINVAL, "readlink", a[0].s) : value(narrow(p.native()));
#else
         std::string b(4096, 0);
         const ssize_t n = ::readlink(a[0].s.c_str(), b.data(), b.size());
         return n < 0 ? bad(errno, "readlink", a[0].s) : (b.resize(size_t(n)), value(js::utf8(b)));
#endif
       }},
      {"symlink", [](A &a) { // to, where, a folder?
#ifdef _WIN32
         const DWORD k = (a[2].n != 0 ? SYMBOLIC_LINK_FLAG_DIRECTORY : 0) | SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE;
         return done(CreateSymbolicLinkW(at(a[1].s).c_str(), at(a[0].s).c_str(), k) ? 0 : last(), "symlink", a[0].s, a[1].s);
#else
         return done(::symlink(a[0].s.c_str(), a[1].s.c_str()) ? errno : 0, "symlink", a[0].s, a[1].s);
#endif
       }},
      {"link", [](A &a) {
#ifdef _WIN32
         return done(CreateHardLinkW(at(a[1].s).c_str(), at(a[0].s).c_str(), nullptr) ? 0 : last(), "link", a[0].s, a[1].s);
#else
         return done(::link(a[0].s.c_str(), a[1].s.c_str()) ? errno : 0, "link", a[0].s, a[1].s);
#endif
       }},
      {"chmod", [](A &a) {
#ifdef _WIN32
         return done(_wchmod(at(a[0].s).c_str(), a[1].i() & 0200 ? _S_IREAD | _S_IWRITE : _S_IREAD) ? errno : 0, "chmod", a[0].s);
#else
         return done(::chmod(a[0].s.c_str(), mode_t(a[1].i())) ? errno : 0, "chmod", a[0].s);
#endif
       }},
      {"utimes", [](A &a) { // path, read, written: ms
#ifdef _WIN32
         const HANDLE h = CreateFileW(at(a[0].s).c_str(), FILE_WRITE_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
         if (h == INVALID_HANDLE_VALUE) return bad(last(), "utime", a[0].s);
         const FILETIME r = time(a[1].n), w = time(a[2].n);
         const int e = SetFileTime(h, nullptr, &r, &w) ? 0 : last();
         CloseHandle(h);
         return done(e, "utime", a[0].s);
#else
         const auto of = [](double ms) {
           const double s = std::floor(ms / 1000);
           return timespec{time_t(s), long((ms - s * 1000) * 1e6)};
         };
         const timespec t[2] = {of(a[1].n), of(a[2].n)};
         return done(::utimensat(AT_FDCWD, a[0].s.c_str(), t, 0) ? errno : 0, "utime", a[0].s);
#endif
       }},
      {"access", [](A &a) { // 4 read, 2 write, 1 run
#ifdef _WIN32
         const DWORD x = GetFileAttributesW(at(a[0].s).c_str());
         return done(x == INVALID_FILE_ATTRIBUTES ? last() : (a[1].i() & 2) && (x & FILE_ATTRIBUTE_READONLY) && !(x & FILE_ATTRIBUTE_DIRECTORY) ? EPERM : 0, "access", a[0].s);
#else
         return done(::access(a[0].s.c_str(), int(a[1].i())) ? errno : 0, "access", a[0].s);
#endif
       }},
      {"open", [](A &a) {
         const int fd = opened(a[0].s, a[1].s, int(a[2].i()));
         return fd < 0 ? bad(errno, "open", a[0].s) : value(fd);
       }},
      {"close", [](A &a) {
#ifdef _WIN32
         return done(_close(int(a[0].i())) ? EBADF : 0, "close", "");
#else
         return done(::close(int(a[0].i())) ? errno : 0, "close", "");
#endif
       }},
      {"pread", [](A &a) { // fd, how many, from
         std::string b(size_t(std::clamp<double>(a[1].n, 0, 1 << 30)), 0);
         const int64_t n = b.empty() ? 0 : some(int(a[0].i()), b.data(), b.size(), a[2].there ? a[2].i() : -1);
         if (n < 0) return bad(errno, "read");
         return b.resize(size_t(n)), raw(std::move(b));
       }},
      {"pwrite", [](A &a) {
         const int e = all(int(a[0].i()), a[1].s, a[2].there ? a[2].i() : -1);
         return done(e, "write", "");
       }},
      {"fstat", [](A &a) {
#ifdef _WIN32
         Json v = told(HANDLE(_get_osfhandle(int(a[0].i()))), false);
         return v.kind() == Json::Null ? bad(last(), "fstat") : value(std::move(v));
#else
         struct stat s;
         return ::fstat(int(a[0].i()), &s) ? bad(errno, "fstat") : value(told(s));
#endif
       }},
      {"fsync", [](A &a) {
#ifdef _WIN32
         return done(FlushFileBuffers(HANDLE(_get_osfhandle(int(a[0].i())))) ? 0 : last(), "fsync", "");
#else
         return done(::fsync(int(a[0].i())) ? errno : 0, "fsync", "");
#endif
       }},
      {"ftruncate", [](A &a) {
#ifdef _WIN32
         return done(_chsize_s(int(a[0].i()), a[1].i()), "ftruncate", "");
#else
         return done(::ftruncate(int(a[0].i()), off_t(a[1].i())) ? errno : 0, "ftruncate", "");
#endif
       }},
      {"mkdtemp", [](A &a) {
         for (int k = 0; k < 100; k++) {
           unsigned char r[6];
           RAND_bytes(r, sizeof r);
           std::string p = a[0].s;
           for (const unsigned char c : r) p += "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"[c % 62];
           const int e = made(p, 0700);
           if (!e) return value(p);
           if (e != EEXIST) return bad(e, "mkdtemp", a[0].s + "XXXXXX");
         }
         return bad(EEXIST, "mkdtemp", a[0].s + "XXXXXX");
       }},
      {"statfs", [](A &a) {
#ifdef _WIN32
         ULARGE_INTEGER mine, whole_, free;
         if (!GetDiskFreeSpaceExW(at(a[0].s).c_str(), &mine, &whole_, &free)) return bad(last(), "statfs", a[0].s);
         return value(Json::List{4096, double(whole_.QuadPart / 4096), double(free.QuadPart / 4096), double(mine.QuadPart / 4096)});
#else
         struct statvfs s;
         if (::statvfs(a[0].s.c_str(), &s)) return bad(errno, "statfs", a[0].s);
         return value(Json::List{double(s.f_frsize), double(s.f_blocks), double(s.f_bfree), double(s.f_bavail)});
#endif
       }},
      // hashes, keys, compression
      {"hash", [](A &a) {
         const EVP_MD *m = EVP_get_digestbyname(a[0].s.c_str());
         unsigned char h[EVP_MAX_MD_SIZE];
         unsigned n = 0;
         if (!m || !EVP_Digest(a[1].s.data(), a[1].s.size(), h, &n, m, nullptr)) return wrong("ERR_CRYPTO_INVALID_DIGEST", "Digest method not supported");
         return raw(std::string(reinterpret_cast<char *>(h), n));
       }},
      {"hmac", [](A &a) {
         const EVP_MD *m = EVP_get_digestbyname(a[0].s.c_str());
         unsigned char h[EVP_MAX_MD_SIZE];
         unsigned n = 0;
         if (!m || !HMAC(m, a[1].s.data(), int(a[1].s.size()), reinterpret_cast<const unsigned char *>(a[2].s.data()), a[2].s.size(), h, &n)) return wrong("ERR_CRYPTO_INVALID_DIGEST", "Invalid digest: " + a[0].s);
         return raw(std::string(reinterpret_cast<char *>(h), n));
       }},
      {"random", [](A &a) {
         std::string b(size_t(std::clamp<double>(a[0].n, 0, 1 << 26)), 0);
         if (!b.empty() && RAND_bytes(reinterpret_cast<unsigned char *>(b.data()), int(b.size())) != 1) return wrong("ERR_OSSL", "No random numbers");
         return raw(std::move(b));
       }},
      {"newKey", [](A &) { // P-256
         const Pkey k(EVP_EC_gen("P-256"), EVP_PKEY_free);
         return k ? value(pemOf(k.get())) : wrong("ERR_OSSL", "No key could be made");
       }},
      {"key", [](A &a) { // whether it's one
         const Pkey k = keyOf(a[0].s);
         return k ? value(pemOf(k.get())) : wrong("ERR_OSSL_UNSUPPORTED", "This isn’t a private key");
       }},
      {"spki", [](A &a) {
         const Pkey k = keyOf(a[0].s);
         return k ? raw(der([&](unsigned char **p) { return i2d_PUBKEY(k.get(), p); })) : wrong("ERR_OSSL_UNSUPPORTED", "This isn’t a private key");
       }},
      {"sign", [](A &a) { // digest, bytes, key
         const Pkey k = keyOf(a[2].s);
         const Md c(EVP_MD_CTX_new(), EVP_MD_CTX_free);
         size_t n = 0;
         std::string o;
         auto *d = reinterpret_cast<const unsigned char *>(a[1].s.data());
         if (!k || EVP_DigestSignInit(c.get(), nullptr, EVP_get_digestbyname(a[0].s.c_str()), nullptr, k.get()) != 1 || EVP_DigestSign(c.get(), nullptr, &n, d, a[1].s.size()) != 1) return wrong("ERR_OSSL", "It couldn’t be signed");
         o.resize(n);
         if (EVP_DigestSign(c.get(), reinterpret_cast<unsigned char *>(o.data()), &n, d, a[1].s.size()) != 1) return wrong("ERR_OSSL", "It couldn’t be signed");
         return o.resize(n), raw(std::move(o));
       }},
      {"x509", [](A &a) { return certificate(a[0].s, a.size() > 1 ? a[1].s : ""); }},
      {"deflate", [](A &a) { return raw(zip(a[0].s)); }},
      {"inflate", [](A &a) { // bytes, at most
         std::string o;
         const double most = a.size() > 1 && a[1].there ? a[1].n : double(kMost);
         return inflate(a[0].s, size_t(std::clamp<double>(most, 0, double(kMost))), o) ? raw(std::move(o)) : wrong("Z_DATA_ERROR", "invalid data, or too much of it");
       }},
      {"crc", [](A &a) {
         uint32_t c = ~0u;
         static const std::vector<uint32_t> t = [] {
           std::vector<uint32_t> o(256);
           for (uint32_t n = 0; n < 256; n++) {
             uint32_t x = n;
             for (int k = 0; k < 8; k++) x = x & 1 ? 0xedb88320u ^ x >> 1 : x >> 1;
             o[n] = x;
           }
           return o;
         }();
         if (a.size() > 1 && a[1].there) c = 0xffffffffu ^ uint32_t(a[1].i());
         for (const char x : a[0].s) c = t[(c ^ uint8_t(x)) & 255] ^ c >> 8;
         return value(double(c ^ 0xffffffffu));
       }},
      // addresses and the computer
      {"url", [](A &a) {
         if (a.size() < 2 || !a[1].there) {
           const auto u = ada::parse<ada::url_aggregator>(a[0].s);
           return u ? value(parts(*u)) : fine();
         }
         const auto base = ada::parse<ada::url_aggregator>(a[1].s);
         if (!base) return fine();
         const auto u = ada::parse<ada::url_aggregator>(a[0].s, &*base);
         return u ? value(parts(*u)) : fine();
       }},
      {"urlWith", [](A &a) { // address, part, value
         auto u = ada::parse<ada::url_aggregator>(a[0].s);
         if (!u) return fine();
         const std::string &p = a[1].s, &v = a[2].s;
         if (p == "protocol") u->set_protocol(v);
         else if (p == "username") u->set_username(v);
         else if (p == "password") u->set_password(v);
         else if (p == "host") u->set_host(v);
         else if (p == "hostname") u->set_hostname(v);
         else if (p == "port") u->set_port(v);
         else if (p == "pathname") u->set_pathname(v);
         else if (p == "search") u->set_search(v);
         else if (p == "hash") u->set_hash(v);
         return value(parts(*u));
       }},
      {"lookup", [](A &a) {
         net::start();
         addrinfo want{}, *all_ = nullptr;
         want.ai_socktype = SOCK_STREAM;
         const int e = ::getaddrinfo(a[0].s.c_str(), nullptr, &want, &all_);
         Json l = Json::List{};
         for (auto *x = all_; x; x = x->ai_next) {
           char t[64] = "";
           if (x->ai_family == AF_INET) inet_ntop(AF_INET, &reinterpret_cast<sockaddr_in *>(x->ai_addr)->sin_addr, t, sizeof t);
           else if (x->ai_family == AF_INET6) inet_ntop(AF_INET6, &reinterpret_cast<sockaddr_in6 *>(x->ai_addr)->sin6_addr, t, sizeof t);
           if (*t) l.push(t);
         }
         if (all_) freeaddrinfo(all_);
         if (e || l.list().empty()) return wrong("ENOTFOUND", "getaddrinfo ENOTFOUND " + a[0].s);
         return value(std::move(l));
       }},
      {"sql.open", [](A &a) { int n = 0; const std::string e = sql::open(a[0].s, n); return e.empty() ? value(n) : wrong("ERR_SQLITE_ERROR", e); }},
      {"sql.wait", [](A &a) { return sql::wait(int(a[0].n), int(std::clamp(a[1].n, 0.0, 5000.0))), fine(); }},
      {"sql.close", [](A &a) { return sql::close(int(a[0].n)), fine(); }},
      {"sql.run", [](A &a) { // which, its text, what goes in, rows at most
         Json with, rows;
         if (!Json::parse(a[2].s, with)) return wrong("ERR_SQLITE_ERROR", "what goes in");
         const std::string e = sql::run(int(a[0].n), a[1].s, with, int(a[3].n), rows);
         return e.empty() ? value(std::move(rows)) : wrong("ERR_SQLITE_ERROR", e);
       }},
      {"networks", [](A &) { return value(networks()); }},
      {"computer", [](A &) { return value(computer()); }},
      {"chdir", [](A &a) {
#ifdef _WIN32
         return done(SetCurrentDirectoryW(at(a[0].s).c_str()) ? 0 : last(), "chdir", a[0].s);
#else
         return done(::chdir(a[0].s.c_str()) ? errno : 0, "chdir", a[0].s);
#endif
       }},
      {"zone", [](A &a) { // the clock's, from now on; "": the computer's
#ifdef _WIN32
         _putenv_s("TZ", a[0].s.c_str()), _tzset();
#else
         a[0].s.empty() ? unsetenv("TZ") : setenv("TZ", a[0].s.c_str(), 1);
         tzset();
#endif
         return fine();
       }},
      {"alive", [](A &a) { // a process
#ifdef _WIN32
         const HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, DWORD(a[0].i()));
         if (!h && GetLastError() == ERROR_ACCESS_DENIED) return wrong("EPERM", "kill EPERM");
         if (!h) return wrong("ESRCH", "kill ESRCH");
         DWORD code = 0;
         const bool on = GetExitCodeProcess(h, &code) && code == STILL_ACTIVE;
         CloseHandle(h);
         return on ? fine() : wrong("ESRCH", "kill ESRCH");
#else
         return ::kill(pid_t(a[0].i()), 0) == 0 ? fine() : errno == EPERM ? wrong("EPERM", "kill EPERM") : wrong("ESRCH", "kill ESRCH");
#endif
       }},
      {"kill", [](A &a) { // a process, signal
#ifdef _WIN32
         const HANDLE h = OpenProcess(PROCESS_TERMINATE, FALSE, DWORD(a[0].i()));
         const bool did = h && TerminateProcess(h, 1);
         const int e = did ? 0 : GetLastError() == ERROR_ACCESS_DENIED ? EPERM : ESRCH;
         if (h) CloseHandle(h);
         return e == 0 ? fine() : wrong(e == EPERM ? "EPERM" : "ESRCH", e == EPERM ? "kill EPERM" : "kill ESRCH");
#else
         if (a[0].i() == getpid() && a.size() > 2 && !a[2].n) ::signal(int(a[1].i()), SIG_DFL); // nobody listens for it: it ends us
         return ::kill(pid_t(a[0].i()), int(a[1].i())) == 0 ? fine() : errno == EPERM ? wrong("EPERM", "kill EPERM") : wrong("ESRCH", "kill ESRCH");
#endif
       }},
      {"run", [](A &a) { // {command, cwd, env, ms, most} its stdin → {code, signal, started, why, out, err}: a program, waited for
         Json q;
         Json::parse(a[0].s, q);
         std::vector<std::string> command;
         for (const auto &x : q["command"].list()) command.push_back(x.s());
         Loop loop;
         Program::Options o;
         o.cwd = q["cwd"].s(), o.ms = q["ms"].i(), o.most = size_t(std::max(1.0, q["most"].num())), o.input = a[1].s;
         if (q["env"].kind() == Json::Array) {
           o.env.emplace();
           for (const auto &x : q["env"].list()) o.env->push_back(x.s());
         }
         std::string out, err;
         o.err = [&](const std::string &b) { err += b; };
         o.out = [&](const std::string &b) { out += b; };
         Program::Result r;
         Program p(loop, command, std::move(o), [&](const Program::Result &x) { r = x, loop.stop(); });
         loop.run();
         return value(Json{{"code", r.code}, {"signal", r.signal}, {"started", r.started}, {"why", r.err}, {"out", js::base64(out)}, {"err", js::base64(err)}});
       }},
      {"calm", [](A &a) { // our own, below the others
#ifdef _WIN32
         SetPriorityClass(GetCurrentProcess(), a[0].n > 14 ? IDLE_PRIORITY_CLASS : a[0].n > 0 ? BELOW_NORMAL_PRIORITY_CLASS : NORMAL_PRIORITY_CLASS);
         return fine();
#else
         return done(::setpriority(PRIO_PROCESS, 0, int(a[0].i())) ? errno : 0, "setpriority", "");
#endif
       }},
#ifdef _WIN32
      {"offset", [](A &a) { // zone, ms → how far its clock is from UTC's then, ms; none: no such zone
         struct Icu {
           void *(*open)(const wchar_t *, int32_t, const char *, int, int *) = nullptr;
           void (*close)(void *) = nullptr;
           void (*set)(void *, double, int *) = nullptr;
           int32_t (*get)(const void *, int, int *) = nullptr;
           int32_t (*real)(const wchar_t *, int32_t, wchar_t *, int32_t, int8_t *, int *) = nullptr;
         };
         static const Icu c = [] {
           Icu i;
           const HMODULE m = LoadLibraryExW(L"icu.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
           const auto name = [&](auto &f, const char *n) { f = m ? reinterpret_cast<std::decay_t<decltype(f)>>(reinterpret_cast<void *>(GetProcAddress(m, n))) : nullptr; };
           name(i.open, "ucal_open"), name(i.close, "ucal_close"), name(i.set, "ucal_setMillis"), name(i.get, "ucal_get"), name(i.real, "ucal_getCanonicalTimeZoneID");
           return i;
         }();
         if (!c.open || !c.close || !c.set || !c.get || !c.real) return fine();
         const std::wstring z = wide(a[0].s);
         wchar_t t[128];
         int8_t known = 0;
         int e = 0;
         if (c.real(z.c_str(), int32_t(z.size()), t, 128, &known, &e); e > 0) return fine();
         e = 0;
         void *cal = c.open(z.c_str(), int32_t(z.size()), "en", 0, &e);
         if (e > 0 || !cal) return fine();
         c.set(cal, a[1].n, &e);
         const int32_t o = c.get(cal, 15, &e) + c.get(cal, 16, &e); // UCAL_ZONE_OFFSET, UCAL_DST_OFFSET
         c.close(cal);
         return e > 0 ? fine() : value(o);
       }},
#endif
  };
  return table;
}

} // namespace

Out ask(const std::string &what, std::vector<In> a) {
  const auto x = ops().find(what);
  if (x == ops().end()) return wrong("ERR_INVALID_ARG_VALUE", "no " + what);
  a.resize(std::max<size_t>(a.size(), 4));
  return x->second(a);
}

// One block with the fixed codes; looks back for what was there already, as zlib's fastest does.
std::string zip(std::string_view b) {
  static const uint16_t base[] = {3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258};
  static const uint8_t more[] = {0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0};
  static const uint16_t dists[] = {1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577};
  std::string o;
  uint64_t held = 0;
  int have = 0;
  const auto put = [&](uint32_t v, int n) {
    held |= uint64_t(v) << have, have += n;
    for (; have >= 8; have -= 8, held >>= 8) o += char(held & 255);
  };
  const auto code = [&](uint32_t v, int n) { // Huffman's go from the highest bit
    uint32_t r = 0;
    for (int k = 0; k < n; k++) r |= (v >> k & 1) << (n - 1 - k);
    put(r, n);
  };
  const auto symbol = [&](uint32_t s) { s < 144 ? code(0x30 + s, 8) : s < 256 ? code(0x190 + s - 144, 9) : s < 280 ? code(s - 256, 7) : code(0xc0 + s - 280, 8); };
  put(1, 1), put(1, 2);
  std::vector<int64_t> head(1 << 15, -1), prev(1 << 15, -1);
  const auto hash = [&](size_t k) { return (uint32_t(uint8_t(b[k])) << 16 | uint32_t(uint8_t(b[k + 1])) << 8 | uint8_t(b[k + 2])) * 2654435761u >> 17; };
  const auto keep = [&](size_t k) {
    if (k + 3 > b.size()) return;
    const uint32_t h = hash(k);
    prev[k & 32767] = head[h], head[h] = int64_t(k);
  };
  for (size_t k = 0; k < b.size();) {
    size_t len = 0, back = 0;
    if (k + 3 <= b.size()) {
      int64_t c = head[hash(k)];
      for (int tries = 0; tries < 32 && c >= 0 && k - size_t(c) <= 32768; tries++) {
        size_t n = 0;
        const size_t most = std::min<size_t>(258, b.size() - k);
        while (n < most && b[size_t(c) + n] == b[k + n]) n++;
        if (n > len) len = n, back = k - size_t(c);
        if (n == most) break;
        const int64_t p = prev[size_t(c) & 32767];
        if (p >= c) break;
        c = p;
      }
    }
    if (len < 3) {
      symbol(uint8_t(b[k])), keep(k++);
      continue;
    }
    size_t l = 28, d = 29;
    while (base[l] > len) l--;
    while (dists[d] > back) d--;
    symbol(uint32_t(257 + l)), put(uint32_t(len - base[l]), more[l]);
    code(uint32_t(d), 5), put(uint32_t(back - dists[d]), d < 2 ? 0 : int(d / 2) - 1);
    for (size_t n = 0; n < len; n++) keep(k++);
  }
  symbol(256);
  if (have) put(0, 8 - have);
  return o;
}

} // namespace td::plug
