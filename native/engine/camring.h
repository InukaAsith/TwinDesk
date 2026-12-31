// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A camera's pictures from the program that decodes them (native/screen, `tdscreen camera`) to the engine: a few places in
// memory both see, so that 1.4 MB thirty times a second go neither through a pipe nor through JSON. The program writes one and
// says its number; the engine takes it before it comes round again.
#pragma once
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#ifdef _WIN32
#include <windows.h>
#else
#include <fcntl.h>
#include <sys/mman.h>
#include <unistd.h>
#endif

namespace td {

class CamRing {
public:
  static constexpr size_t kFrame = 1280 * 720 * 3 / 2; // NV12, 1280x720
  static constexpr int kPlaces = 4;

  // name: short, letters and digits; made: by the program, else taken from it (and the name is free again).
  static std::unique_ptr<CamRing> open(const std::string &name, bool make) {
    if (name.empty() || name.size() > 24 || name.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789-") != std::string::npos) return nullptr;
    auto r = std::unique_ptr<CamRing>(new CamRing);
#ifdef _WIN32
    const std::wstring w = L"Local\\" + std::wstring(name.begin(), name.end());
    r->map_ = make ? CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0, DWORD(kAll), w.c_str()) : OpenFileMappingW(FILE_MAP_READ, FALSE, w.c_str());
    if (!r->map_ || (make && GetLastError() == ERROR_ALREADY_EXISTS)) return nullptr;
    r->at_ = static_cast<uint8_t *>(MapViewOfFile(r->map_, make ? FILE_MAP_WRITE : FILE_MAP_READ, 0, 0, kAll));
#else
    const std::string path = "/" + name;
    const int fd = make ? shm_open(path.c_str(), O_CREAT | O_EXCL | O_RDWR, 0600) : shm_open(path.c_str(), O_RDONLY, 0);
    if (fd < 0) return nullptr;
    if (make) r->name_ = path;
    else shm_unlink(path.c_str());
    if (!make || ftruncate(fd, off_t(kAll)) == 0) {
      void *p = mmap(nullptr, kAll, make ? PROT_READ | PROT_WRITE : PROT_READ, MAP_SHARED, fd, 0);
      if (p != MAP_FAILED) r->at_ = static_cast<uint8_t *>(p);
    }
    close(fd);
#endif
    return r->at_ ? std::move(r) : nullptr;
  }
  ~CamRing() {
#ifdef _WIN32
    if (at_) UnmapViewOfFile(at_);
    if (map_) CloseHandle(map_);
#else
    if (at_) munmap(at_, kAll);
    if (!name_.empty()) shm_unlink(name_.c_str()); // nobody took it
#endif
  }
  CamRing(const CamRing &) = delete;
  CamRing &operator=(const CamRing &) = delete;

  uint8_t *place(int n) const { return at_ + size_t(n) * kFrame; }

private:
  static constexpr size_t kAll = kFrame * kPlaces;
  CamRing() = default;
  uint8_t *at_ = nullptr;
#ifdef _WIN32
  HANDLE map_ = nullptr;
#else
  std::string name_;
#endif
};

} // namespace td
