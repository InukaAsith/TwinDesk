// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "zipstream.h"
#include "js.h"
#include "places.h"
#include <algorithm>
#include <array>
#include <cstring>
#include <ctime>
#include <filesystem>
#include <stdexcept>

namespace td::zip {
namespace {
constexpr uint64_t kMax32 = 0xffffffff;
constexpr size_t kMost = 200000; // a folder this big is refused rather than walked for ever
constexpr size_t kPiece = 1 << 20;

uint32_t crc32(std::string_view b, uint32_t crc) {
  static const auto t = [] {
    std::array<std::array<uint32_t, 256>, 8> o{};
    for (uint32_t n = 0; n < 256; n++) {
      uint32_t c = n;
      for (int k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >> 1) : c >> 1;
      o[0][n] = c;
    }
    for (size_t k = 1; k < 8; k++) for (size_t n = 0; n < 256; n++) o[k][n] = o[0][o[k - 1][n] & 255] ^ (o[k - 1][n] >> 8);
    return o;
  }();
  uint32_t c = ~crc;
  const auto *p = reinterpret_cast<const uint8_t *>(b.data());
  size_t n = b.size();
  for (; n >= 8; n -= 8, p += 8) {
    const uint32_t a = c ^ (uint32_t(p[0]) | uint32_t(p[1]) << 8 | uint32_t(p[2]) << 16 | uint32_t(p[3]) << 24);
    c = t[7][a & 255] ^ t[6][a >> 8 & 255] ^ t[5][a >> 16 & 255] ^ t[4][a >> 24] ^ t[3][p[4]] ^ t[2][p[5]] ^ t[1][p[6]] ^ t[0][p[7]];
  }
  while (n--) c = t[0][(c ^ *p++) & 255] ^ (c >> 8);
  return ~c;
}

template <int N> void put(std::string &o, uint64_t v) { for (int k = 0; k < N; k++) o += char(v >> (8 * k) & 255); }
void u16(std::string &o, uint64_t v) { put<2>(o, v); }
void u32(std::string &o, uint64_t v) { put<4>(o, v); }
void u64(std::string &o, uint64_t v) { put<8>(o, v); }

struct Dos { unsigned time, date; };
Dos dos(int64_t ms) {
  const time_t t = time_t(ms >= 0 ? ms / 1000 : (ms - 999) / 1000);
  tm d{};
#ifdef _WIN32
  if (localtime_s(&d, &t)) d = {};
#else
  localtime_r(&t, &d);
#endif
  return {unsigned(d.tm_hour << 11 | d.tm_min << 5 | d.tm_sec >> 1) & 0xffff, unsigned((std::max(1980, d.tm_year + 1900) - 1980) << 9 | (d.tm_mon + 1) << 5 | d.tm_mday) & 0xffff};
}
std::string prefix(const std::string &root) {
  std::string o = root;
  for (char &c : o) if (c == '/' || c == '\\') c = '_';
  return o.empty() ? o : o + "/";
}
void walk(const std::string &abs, const std::string &rel, std::vector<Entry> &out) {
  std::vector<places::Entry> in;
  if (places::entries(abs, in)) {
    if (!rel.empty() && !places::look(abs).there) return; // a folder in it that just went
    throw std::runtime_error("it can't be read: " + abs);
  }
  std::sort(in.begin(), in.end(), [](const auto &a, const auto &b) { return js::before(a.name, b.name); });
  for (const auto &e : in) {
    if (out.size() >= kMost) throw std::runtime_error("too many files");
    const std::string a = places::join(abs, e.name), r = rel.empty() ? e.name : rel + "/" + e.name;
    const places::Stat st = places::look(a);
    if (!st.there) continue; // gone since it was listed (PR 999); one that changes or goes while it's read still ends the download
    if (st.folder) out.push_back({r, a, 0, st.mtime, true}), walk(a, r, out);
    else if (st.file) out.push_back({r, a, uint64_t(st.size), st.mtime, false});
  }
}
[[noreturn]] void changed(const Entry &e) { throw std::runtime_error(e.rel + " changed while it was shared"); }
} // namespace

std::vector<Entry> list(const std::string &dir) {
  std::vector<Entry> o;
  walk(dir, "", o);
  return o;
}

uint64_t size(const std::vector<Entry> &list, const std::string &root) {
  const uint64_t before = prefix(root).size();
  uint64_t cd = 0, off = 0;
  for (const Entry &e : list) {
    const uint64_t name = before + e.rel.size() + (e.folder ? 1 : 0), at = off;
    const bool big = !e.folder && e.size >= kMax32;
    off += 30 + name + (big ? 20 : 0);
    if (!e.folder) off += e.size + (big ? 24 : 16);
    const unsigned x = (e.size >= kMax32 ? 2 : 0) + (at >= kMax32 ? 1 : 0);
    cd += 46 + name + (x ? 4 + 8 * x : 0);
  }
  return off + cd + (list.size() >= 0xffff || off >= kMax32 || cd >= kMax32 ? 76 : 0) + 22;
}

Writer::Writer(std::vector<Entry> list, const std::string &root) : list_(std::move(list)), prefix_(prefix(root)), crc_(list_.size()) { at_.reserve(list_.size()); }

bool Writer::next(std::string &out) {
  if (ended_) return false;
  piece_.clear();
  if (now_ < list_.size()) {
    const Entry &e = list_[now_];
    const bool big = !e.folder && e.size >= kMax32;
    if (!open_) { // its header: the sizes are known; the CRC comes after it (flag 3)
      const std::string name = prefix_ + e.rel + (e.folder ? "/" : "");
      const Dos t = dos(e.mtime);
      at_.push_back(offset_);
      std::string h;
      u32(h, 0x04034b50), u16(h, big ? 45 : 20), u16(h, e.folder ? 0x0800 : 0x0808), u16(h, 0), u16(h, t.time), u16(h, t.date), u32(h, 0);
      u32(h, big ? kMax32 : e.size), u32(h, big ? kMax32 : e.size), u16(h, name.size()), u16(h, big ? 20 : 0);
      h += name;
      if (big) u16(h, 1), u16(h, 16), u64(h, e.size), u64(h, e.size);
      add(std::move(h));
      if (e.folder) now_++;
      else open_ = true, got_ = 0;
    } else if (!file_.is_open()) {
      const places::Stat st = places::look(e.abs);
      if (!st.file || uint64_t(st.size) != e.size) changed(e);
      file_.clear();
      file_.open(std::filesystem::u8path(e.abs), std::ios::binary);
      if (!file_) changed(e);
      return next(out);
    } else {
      std::string b(kPiece, 0);
      file_.read(b.data(), std::streamsize(b.size()));
      b.resize(size_t(file_.gcount()));
      if (!b.empty()) {
        if ((got_ += b.size()) > e.size) changed(e);
        crc_[now_] = crc32(b, crc_[now_]);
        add(std::move(b));
      } else {
        file_.close();
        if (got_ != e.size) changed(e);
        std::string d;
        u32(d, 0x08074b50), u32(d, crc_[now_]);
        if (big) u64(d, e.size), u64(d, e.size);
        else u32(d, e.size), u32(d, e.size);
        add(std::move(d));
        open_ = false, now_++;
      }
    }
    if (now_ == list_.size()) directory_ = offset_;
  } else if (central_ < list_.size()) {
    std::string r;
    for (; central_ < list_.size() && r.size() < kPiece / 4; central_++) {
      const Entry &e = list_[central_];
      const uint64_t at = at_[central_];
      const bool size = e.size >= kMax32, far_ = at >= kMax32;
      const unsigned x = (size ? 2 : 0) + (far_ ? 1 : 0);
      const std::string name = prefix_ + e.rel + (e.folder ? "/" : "");
      const Dos t = dos(e.mtime);
      u32(r, 0x02014b50), u16(r, 3 << 8 | 45), u16(r, x ? 45 : 20), u16(r, e.folder ? 0x0800 : 0x0808), u16(r, 0), u16(r, t.time), u16(r, t.date);
      u32(r, crc_[central_]), u32(r, size ? kMax32 : e.size), u32(r, size ? kMax32 : e.size), u16(r, name.size()), u16(r, x ? 4 + 8 * x : 0);
      u16(r, 0), u16(r, 0), u16(r, 0), u32(r, e.folder ? uint32_t(040755) << 16 | 0x10 : uint32_t(0100644) << 16), u32(r, far_ ? kMax32 : at);
      r += name;
      if (x) u16(r, 1), u16(r, 8 * x);
      if (size) u64(r, e.size), u64(r, e.size);
      if (far_) u64(r, at);
    }
    add(std::move(r));
  } else {
    const uint64_t cd = offset_ - directory_, n = list_.size();
    const bool big = n >= 0xffff || directory_ >= kMax32 || cd >= kMax32;
    std::string r;
    if (big) {
      u32(r, 0x06064b50), u64(r, 44), u16(r, 45), u16(r, 45), u32(r, 0), u32(r, 0), u64(r, n), u64(r, n), u64(r, cd), u64(r, directory_);
      u32(r, 0x07064b50), u32(r, 0), u64(r, offset_), u32(r, 1);
    }
    u32(r, 0x06054b50), u16(r, 0), u16(r, 0), u16(r, big ? 0xffff : n), u16(r, big ? 0xffff : n), u32(r, big ? kMax32 : cd), u32(r, big ? kMax32 : directory_), u16(r, 0);
    add(std::move(r));
    ended_ = true;
  }
  out = std::move(piece_);
  return true;
}

} // namespace td::zip
