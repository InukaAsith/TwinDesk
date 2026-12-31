// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "places.h"
#include "crypto.h"
#include "disk.h"
#include "posix.h"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#ifdef __linux__
#include <sys/syscall.h>
#elif defined(__APPLE__)
#include <copyfile.h>
#include <stdio.h>
#endif

namespace td::places {

namespace {

bool slash(char c, bool windows) { return c == '/' || (windows && c == '\\'); }
bool letter(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
std::string ascii(std::string s) { // A–Z only
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
void trim(std::string &s) { s.erase(s.find_last_not_of(". ") + 1); } // Windows drops them, so it wouldn't be the name

// What Windows keeps for itself, with any ending: con, nul, com1… Also as "con .txt", "com¹" and conin$, which it takes for
// the same.
bool reserved(const std::string &name) {
  std::string n = ascii(name.substr(0, name.find('.')));
  trim(n);
  if (n == "con" || n == "prn" || n == "aux" || n == "nul" || n == "conin$" || n == "conout$") return true;
  if (n.size() < 4 || (n.compare(0, 3, "com") && n.compare(0, 3, "lpt"))) return false;
  const std::string d = n.substr(3);
  return (d.size() == 1 && d[0] >= '0' && d[0] <= '9') || d == "\xc2\xb9" || d == "\xc2\xb2" || d == "\xc2\xb3";
}

#ifdef _WIN32
// For Windows: a long one too.
std::wstring wide(const std::string &p) {
  std::string s = p;
  std::replace(s.begin(), s.end(), '/', '\\');
  if (s.size() > 240 && absolute(s) && s.compare(0, 4, "\\\\?\\")) s = s.compare(0, 2, "\\\\") ? "\\\\?\\" + s : "\\\\?\\UNC" + s.substr(1);
  const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0);
  std::wstring o(size_t(n), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), o.data(), n);
  return o;
}
std::filesystem::path os(const std::string &p) { return wide(p); }
int failed() {
  switch (GetLastError()) {
  case ERROR_FILE_NOT_FOUND: case ERROR_PATH_NOT_FOUND: case ERROR_INVALID_NAME: return ENOENT;
  case ERROR_FILE_EXISTS: case ERROR_ALREADY_EXISTS: return EEXIST;
  case ERROR_ACCESS_DENIED: return EPERM;
  case ERROR_SHARING_VIOLATION: case ERROR_LOCK_VIOLATION: return EBUSY;
  case ERROR_NOT_SAME_DEVICE: return EXDEV;
  case ERROR_DISK_FULL: case ERROR_HANDLE_DISK_FULL: return ENOSPC;
  case ERROR_WRITE_PROTECT: return EROFS;
  default: return EIO;
  }
}
int create(const std::string &p) { // never one that's there, a link to nowhere included
  const HANDLE h = CreateFileW(wide(p).c_str(), GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) return errno = failed(), -1;
  return _open_osfhandle(intptr_t(h), 0);
}
#else
const std::string &os(const std::string &p) { return p; }
int create(const std::string &p) { return ::open(p.c_str(), O_RDWR | O_CREAT | O_EXCL | O_CLOEXEC, 0644); }
#endif

int put(int fd, const std::string &text) { // 0, or errno
  for (size_t at = 0; at < text.size();) {
    const auto n = file::write(fd, text.data() + at, text.size() - at);
    if (n < 0 && errno == EINTR) continue;
    if (n <= 0) return n ? errno : EIO;
    at += size_t(n);
  }
  return 0;
}

} // namespace

// ---- paths ----

std::string base(const std::string &p, bool windows) {
  size_t from = windows && p.size() >= 2 && letter(p[0]) && p[1] == ':' ? 2 : 0, to = p.size();
  while (to > from && slash(p[to - 1], windows)) to--;
  size_t at = to;
  while (at > from && !slash(p[at - 1], windows)) at--;
  return p.substr(at, to - at);
}
std::string dir(const std::string &p, bool windows) {
  size_t root = !p.empty() && slash(p[0], windows) ? 1 : 0;
  if (windows && p.size() >= 2 && letter(p[0]) && p[1] == ':') root = p.size() > 2 && slash(p[2], true) ? 3 : 2;
  size_t to = p.size();
  while (to > root && slash(p[to - 1], windows)) to--;
  while (to > root && !slash(p[to - 1], windows)) to--;
  if (to > root) to--;
  return to ? p.substr(0, to) : ".";
}
std::string ext(const std::string &name) {
  const size_t dot = name.rfind('.');
  return dot == std::string::npos || !dot || name == ".." ? "" : name.substr(dot);
}
std::string join(const std::string &d, const std::string &rest) {
  if (rest.empty() || d.empty()) return d + rest;
  return slash(d.back(), kWindows) ? d + rest : d + (kWindows ? '\\' : '/') + rest;
}
bool absolute(const std::string &p, bool windows) {
  if (!p.empty() && slash(p[0], windows)) return true;
  return windows && p.size() > 2 && letter(p[0]) && p[1] == ':' && slash(p[2], true);
}

// As the disk folds names: only what other files on their way have claimed is compared with it, and nothing is ever
// written over, so a letter it doesn't know means a file that says it's already there.
std::string lower(const std::string &s) {
#ifdef _WIN32
  const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0);
  std::wstring w(size_t(n), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), w.data(), n);
  if (n) LCMapStringEx(LOCALE_NAME_INVARIANT, LCMAP_LOWERCASE, w.data(), n, w.data(), n, nullptr, nullptr, 0);
  std::string o(size_t(WideCharToMultiByte(CP_UTF8, 0, w.data(), n, nullptr, 0, nullptr, nullptr)), '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), n, o.data(), int(o.size()), nullptr, nullptr);
  return o;
#else
  std::string o = ascii(s);
  for (size_t k = 0; k + 1 < o.size(); k++) { // letters of two bytes: Latin, Greek, Cyrillic
    const uint8_t a = uint8_t(o[k]), b = uint8_t(o[k + 1]);
    if (a < 0xc3 || a > 0xd1) {
      if (a >= 0xc2) k += a < 0xe0 ? 1 : a < 0xf0 ? 2 : 3;
      continue;
    }
    uint32_t u = uint32_t(a & 31) << 6 | (b & 63);
    if ((u >= 0xc0 && u <= 0xde && u != 0xd7) || (u >= 0x391 && u <= 0x3ab && u != 0x3a2) || (u >= 0x410 && u <= 0x42f)) u += 32;
    else if (u >= 0x400 && u <= 0x40f) u += 80;
    else if (((u >= 0x100 && u <= 0x137 && u != 0x130) || (u >= 0x14a && u <= 0x177) || (u >= 0x460 && u <= 0x481)) && !(u & 1)) u++;
    else if (((u >= 0x139 && u <= 0x148) || (u >= 0x179 && u <= 0x17e)) && u & 1) u++;
    o[k] = char(0xc0 | u >> 6), o[k + 1] = char(0x80 | (u & 63)), k++;
  }
  return o;
#endif
}

// ---- names ----

// Capped in bytes, as a folder counts them (255 at most, and a temp suffix still has to fit). No letter is cut in half.
std::string capName(const std::string &name, size_t most) {
  const std::string e = ext(kWindows && name.size() >= 2 && letter(name[0]) && name[1] == ':' ? name.substr(2) : name); // Node's: "C:.txt" has none there
  const std::string keep = !e.empty() && e != "." && e.size() <= 20 && name[name.size() - e.size() - 1] != '.' ? e : "";
  std::string stem = name.substr(0, name.size() - keep.size());
  const size_t room = most - keep.size();
  if (stem.size() > room) {
    size_t to = room;
    while (to && (uint8_t(stem[to]) & 0xc0) == 0x80) to--;
    stem.resize(to);
    trim(stem);
  } else if (keep.empty()) trim(stem);
  return stem.empty() ? "" : stem + keep;
}

std::string safeName(const std::string &name, bool windows) {
  std::string n = base(name.empty() ? "file" : name, windows);
  for (char &c : n) if (uint8_t(c) < 32 || strchr("<>:\"/\\|?*", c)) c = '_';
  trim(n);
  if (n.empty() || reserved(n)) n = "_" + (n.empty() ? "file" : n);
  n = capName(n);
  return n.empty() ? "file" : n;
}
std::vector<std::string> safeRel(const std::string &rel, bool windows) {
  std::vector<std::string> o;
  size_t units = 0; // as JavaScript counts
  for (const char c : rel) units += (uint8_t(c) & 0xc0) != 0x80, units += uint8_t(c) >= 0xf0;
  if (rel.empty() || units > 4000) return {};
  for (size_t at = 0; at <= rel.size();) {
    const size_t e = std::min(rel.find('/', at), rel.size());
    const std::string s = rel.substr(at, e - at);
    if (s.empty() || s == "." || s == ".." || o.size() == 32) return {};
    o.push_back(safeName(s, windows));
    at = e + 1;
  }
  return o;
}

std::string macName(const std::string &name) {
  std::string n = base(name, false);
  for (char &c : n) if (uint8_t(c) < 32 || c == ':' || c == '\\') c = '_';
  // JavaScript's trim().
  static const std::vector<std::string> spaces = {" ", "\xc2\xa0", "\xe1\x9a\x80", "\xe2\x80\x80", "\xe2\x80\x81", "\xe2\x80\x82", "\xe2\x80\x83", "\xe2\x80\x84", "\xe2\x80\x85", "\xe2\x80\x86",
      "\xe2\x80\x87", "\xe2\x80\x88", "\xe2\x80\x89", "\xe2\x80\x8a", "\xe2\x80\xa8", "\xe2\x80\xa9", "\xe2\x80\xaf", "\xe2\x81\x9f", "\xe3\x80\x80", "\xef\xbb\xbf"};
  for (bool more = true; more;) {
    more = false;
    for (const auto &w : spaces) {
      if (n.size() >= w.size() && !n.compare(0, w.size(), w)) n.erase(0, w.size()), more = true;
      if (n.size() >= w.size() && !n.compare(n.size() - w.size(), w.size(), w)) n.resize(n.size() - w.size()), more = true;
    }
  }
  if (n.empty() || n == "." || n == "..") n = "file";
  if (reserved(n)) n = "_" + n; // the folder may be shared with a PC
  n = capName(n);
  return n.empty() ? "file" : n;
}
std::vector<std::string> macRel(const std::string &rel) {
  std::vector<std::string> o;
  for (size_t at = 0; at < rel.size();) {
    const size_t e = std::min(rel.find('/', at), rel.size());
    if (e > at) o.push_back(macName(rel.substr(at, e - at)));
    at = e + 1;
  }
  return o;
}

// ---- what's there ----

Stat look(const std::string &p) {
  Stat o;
#ifdef _WIN32
  const HANDLE h = CreateFileW(wide(p).c_str(), FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  BY_HANDLE_FILE_INFORMATION x;
  if (h == INVALID_HANDLE_VALUE) return o.error = failed(), o;
  const bool ok = GetFileInformationByHandle(h, &x) != 0;
  if (!ok) o.error = failed();
  FILE_ATTRIBUTE_TAG_INFO tag{};
  // A link, or a mount: another place. Not OneDrive's files, which are here once they're opened.
  const bool link = ok && x.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT && GetFileInformationByHandleEx(h, FileAttributeTagInfo, &tag, sizeof tag) && IsReparseTagNameSurrogate(tag.ReparseTag);
  FILE_STANDARD_INFO more{};
  if (ok && GetFileInformationByHandleEx(h, FileStandardInfo, &more, sizeof more)) o.blocks = more.AllocationSize.QuadPart / 512;
  CloseHandle(h);
  if (!ok) return o;
  o.there = true;
  o.folder = !link && x.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY;
  o.file = !link && !o.folder;
  o.size = int64_t(uint64_t(x.nFileSizeHigh) << 32 | x.nFileSizeLow);
  o.links = x.nNumberOfLinks, o.dev = x.dwVolumeSerialNumber;
  o.mtime = int64_t(((uint64_t(x.ftLastWriteTime.dwHighDateTime) << 32 | x.ftLastWriteTime.dwLowDateTime) + 5000) / 10000) - 11644473600000;
  o.whole = int64_t((uint64_t(x.ftLastWriteTime.dwHighDateTime) << 32 | x.ftLastWriteTime.dwLowDateTime) / 10000) - 11644473600000;
  const uint64_t id = uint64_t(x.nFileIndexHigh) << 32 | x.nFileIndexLow;
  if (id) o.id = std::to_string(id);
#else
  struct stat s;
  if (lstat(p.c_str(), &s) != 0) return o.error = errno, o;
  o.there = true, o.file = S_ISREG(s.st_mode), o.folder = S_ISDIR(s.st_mode);
  o.size = int64_t(s.st_size), o.blocks = int64_t(s.st_blocks), o.links = uint64_t(s.st_nlink), o.dev = uint64_t(s.st_dev);
#ifdef __APPLE__
  o.mtime = int64_t(s.st_mtimespec.tv_sec) * 1000 + (s.st_mtimespec.tv_nsec + 500000) / 1000000, o.whole = int64_t(s.st_mtimespec.tv_sec) * 1000 + s.st_mtimespec.tv_nsec / 1000000;
#else
  o.mtime = int64_t(s.st_mtim.tv_sec) * 1000 + (s.st_mtim.tv_nsec + 500000) / 1000000, o.whole = int64_t(s.st_mtim.tv_sec) * 1000 + s.st_mtim.tv_nsec / 1000000;
#endif
  if (s.st_ino) o.id = std::to_string(uint64_t(s.st_ino));
#endif
  return o;
}
bool isFolder(const std::string &p) {
  std::error_code e;
  return std::filesystem::is_directory(os(p), e);
}
bool taken(const std::string &p) {
  const Stat s = look(p);
  return s.there || s.error != ENOENT; // can't say: it is
}
bool plain(const std::string &p) {
  const Stat s = look(p);
  return s.file && s.links == 1;
}

std::string read(const std::string &p) {
  std::ifstream f(os(p), std::ios::binary);
  return std::string((std::istreambuf_iterator<char>(f)), {});
}
std::string folder(const std::string &p) {
  if (isFolder(p)) return "";
  std::error_code e;
  std::filesystem::create_directories(os(p), e);
  if (isFolder(p)) return "";
  const int n = e ? e.default_error_condition().value() : ENOTDIR;
  return fileError(n, "mkdir", p);
}
std::string create(const std::string &p, const std::string &text) {
  const int fd = create(p);
  if (fd < 0) return fileError(errno, "open", p);
  const int e = put(fd, text);
  file::close(fd);
  return e ? fileError(e, "write") : "";
}
std::string resize(const std::string &p, int64_t size) {
  const int fd = file::open(p.c_str(), file::kBoth);
  if (fd < 0) return fileError(errno, "open", p);
  const int e = file::size(fd, size) ? 0 : errno;
  file::close(fd);
  return e ? fileError(e, "ftruncate") : "";
}
std::string add(const std::string &p, const std::string &text) {
  if (!plain(p)) return fileError(ENOENT, "open", p);
  const int fd = file::open(p.c_str(), file::kAppend);
  if (fd < 0) return fileError(errno, "open", p);
  const int e = put(fd, text);
  file::close(fd);
  return e ? fileError(e, "write") : "";
}
std::string remove(const std::string &p) {
#ifdef _WIN32
  if (!DeleteFileW(wide(p).c_str())) return fileError(failed(), "unlink", p);
#else
  if (::unlink(p.c_str()) != 0) return fileError(errno, "unlink", p);
#endif
  return "";
}
bool removeFolder(const std::string &p) {
#ifdef _WIN32
  return RemoveDirectoryW(wide(p).c_str()) != 0;
#else
  return ::rmdir(p.c_str()) == 0;
#endif
}
std::string write(const std::string &p, const std::string &text) {
  const std::string tmp = p + "." + randomHex(4) + ".tmp";
  std::string e = create(tmp, text);
  if (!e.empty()) return remove(tmp), e;
#ifdef _WIN32
  if (!MoveFileExW(wide(tmp).c_str(), wide(p).c_str(), MOVEFILE_REPLACE_EXISTING)) e = fileError(failed(), "rename", p);
#else
  if (::rename(tmp.c_str(), p.c_str()) != 0) e = fileError(errno, "rename", p);
#endif
  if (!e.empty()) remove(tmp);
  return e;
}

std::string over(const std::string &tmp, const std::string &dest) {
#ifdef _WIN32
  // As on Unix: who reads the old one goes on with it (Windows 10 1709 on, NTFS). Else the plain way, tried for 0.3 s.
  struct Info { // FILE_RENAME_INFO, with its flags
    DWORD flags;
    HANDLE root;
    DWORD bytes;
    wchar_t name[1];
  };
  const std::wstring to = wide(dest);
  const HANDLE h = CreateFileW(wide(tmp).c_str(), DELETE | SYNCHRONIZE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
  if (h != INVALID_HANDLE_VALUE) {
    std::string b(sizeof(Info) + to.size() * sizeof(wchar_t), '\0');
    auto *i = reinterpret_cast<Info *>(b.data());
    i->flags = 3 /* REPLACE_IF_EXISTS | POSIX_SEMANTICS */, i->bytes = DWORD(to.size() * sizeof(wchar_t));
    memcpy(i->name, to.data(), i->bytes);
    const bool ok = SetFileInformationByHandle(h, FILE_INFO_BY_HANDLE_CLASS(22 /* FileRenameInfoEx */), i, DWORD(b.size())) != 0;
    CloseHandle(h);
    if (ok) return "";
  }
  for (DWORD ms = 10;; ms *= 2) {
    if (MoveFileExW(wide(tmp).c_str(), to.c_str(), MOVEFILE_REPLACE_EXISTING)) return "";
    const int e = failed();
    if ((e != EBUSY && e != EPERM) || ms > 160) return fileError(e, "rename", dest);
    Sleep(ms);
  }
#else
  return ::rename(tmp.c_str(), dest.c_str()) == 0 ? "" : fileError(errno, "rename", dest);
#endif
}

std::string place(const std::string &tmp, const std::string &dest) {
  int e = 0;
  // Moved only if nothing is there, in one go: not even something that came this moment is written over.
#ifdef _WIN32
  // Held by a virus scanner or the indexer for a moment (windows/store.js): again, 0.3 s in all. On a disk thread.
  for (DWORD ms = 10;; ms *= 2) {
    if (MoveFileExW(wide(tmp).c_str(), wide(dest).c_str(), 0)) return "";
    e = failed();
    if ((e != EBUSY && e != EPERM) || ms > 160 || taken(dest)) break;
    Sleep(ms);
  }
#elif defined(__APPLE__)
  if (renamex_np(tmp.c_str(), dest.c_str(), RENAME_EXCL) == 0) return "";
  e = errno;
#elif defined(__linux__) && defined(SYS_renameat2)
  if (syscall(SYS_renameat2, AT_FDCWD, tmp.c_str(), AT_FDCWD, dest.c_str(), 1u /* RENAME_NOREPLACE */) == 0) return "";
  e = errno;
#endif
  if (e == EEXIST || taken(dest)) return kTaken + base(dest);
  if (e == ENOENT || e == ENOSPC || e == EROFS) return fileError(e, "rename", dest);
#ifndef _WIN32
  // A disk that can't: a second name for it, then the first one goes.
  if (::link(tmp.c_str(), dest.c_str()) == 0) return ::unlink(tmp.c_str()), "";
  if (errno == EEXIST) return kTaken + base(dest);
#endif
  // Another disk, or one without second names: a copy.
  const int from = file::open(tmp.c_str(), file::kRead);
  if (from < 0) return fileError(errno, "open", tmp);
  const int to = create(dest);
  if (to < 0) return e = errno, file::close(from), fileError(e, "copyfile", dest);
  std::string b(1 << 20, '\0');
  for (e = 0; !e;) {
    const auto n = file::read(from, b.data(), b.size());
    if (n < 0 && errno == EINTR) continue;
    if (n < 0) e = errno;
    if (n <= 0) break;
    for (ssize_t at = 0; at < n && !e;) {
      const auto w = file::write(to, b.data() + at, size_t(n - at));
      if (w > 0) at += w;
      else if (w == 0 || errno != EINTR) e = w ? errno : EIO;
    }
  }
  file::close(from), file::close(to);
  remove(e ? dest : tmp);
  return e ? fileError(e, "copyfile", dest) : "";
}

int64_t room(const std::string &d) {
  std::error_code e;
  const auto s = std::filesystem::space(os(d), e);
  return e || s.available > uint64_t(INT64_MAX) ? -1 : int64_t(s.available);
}

// ---- a place for each ----

std::string key(const std::string &p, bool fold) { return fold ? lower(p) : p; }
std::string unique(const std::string &d, const std::string &name, const Paths &reserved, bool fold) {
  const std::string e = ext(name), stem = name.substr(0, name.size() - e.size());
  std::string p = join(d, name);
  for (int i = 2; taken(p) || reserved.count(key(p, fold)); i++) p = join(d, stem + " " + std::to_string(i) + e);
  return p;
}
std::string inBatch(const std::string &d, const std::vector<std::string> &rest, Paths &seen, bool fold) {
  std::string p = d;
  for (const auto &s : rest) p = join(p, s);
  if (seen.count(key(p, fold)) || taken(p)) p = unique(dir(p), base(p), seen, fold);
  seen.insert(key(p, fold));
  return p;
}

std::vector<std::string> names(const std::string &d) {
  std::error_code e;
  std::vector<std::string> l;
  for (std::filesystem::directory_iterator x(os(d), e), end; !e && x != end; x.increment(e)) {
    const auto name = x->path().filename().u8string();
    l.emplace_back(name.begin(), name.end());
  }
  return l;
}

int entries(const std::string &d, std::vector<Entry> &out) {
  std::error_code e;
  for (std::filesystem::directory_iterator x(os(d), e), end; !e && x != end; x.increment(e)) {
    const auto name = x->path().filename().u8string();
    Entry i{std::string(name.begin(), name.end())};
#ifdef _WIN32
    const Stat s = look(join(d, i.name)); // a mount is a folder to the library, not to us
    i.file = s.file, i.folder = s.folder;
#else
    std::error_code no;
    const auto t = x->symlink_status(no).type();
    i.file = t == std::filesystem::file_type::regular, i.folder = t == std::filesystem::file_type::directory;
#endif
    out.push_back(std::move(i));
  }
  return e ? e.default_error_condition().value() : 0;
}
int touch(const std::string &p, double ms) {
#ifdef _WIN32
  const HANDLE h = CreateFileW(wide(p).c_str(), FILE_WRITE_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
  if (h == INVALID_HANDLE_VALUE) return failed();
  const uint64_t n = uint64_t((ms + 11644473600000.0) * 10000);
  const FILETIME t{DWORD(n), DWORD(n >> 32)};
  const int e = SetFileTime(h, nullptr, &t, &t) ? 0 : failed();
  CloseHandle(h);
  return e;
#else
  const double s = std::floor(ms / 1000);
  const timespec t{time_t(s), long(ms - s * 1000) * 1000000};
  const timespec both[2] = {t, t};
  return ::utimensat(AT_FDCWD, p.c_str(), both, 0) ? errno : 0;
#endif
}

int sweep(const std::string &d, bool plainPart, int64_t now, const std::set<std::string> &keep, int64_t olderMs) {
  const auto ends = [](const std::string &s, const std::string &e) { return s.size() >= e.size() && !s.compare(s.size() - e.size(), e.size(), e); };
  int n = 0;
  for (const auto &name : names(d)) {
    if (!ends(name, ".macshare-part") && !(plainPart && ends(name, ".part"))) continue;
    const std::string p = join(d, name);
    const Stat s = look(p);
    if (keep.count(p) || !s.file || now - s.mtime < olderMs) continue;
    n += remove(p).empty();
  }
  return n;
}

std::string Received::folder(const std::string &chosen, const std::string &downloads, int64_t now) {
  if (!dir_.empty() && now <= until_ && isFolder(dir_)) return dir_;
  dir_.clear();
  return absolute(chosen) && isFolder(chosen) ? chosen : downloads; // a drive that's unplugged: Downloads meanwhile
}

} // namespace td::places
