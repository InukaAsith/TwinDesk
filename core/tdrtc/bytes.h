// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Numbers in network order, read and written with every length checked.
#pragma once
#include <cstdint>
#include <string>
#include <string_view>

namespace td::rtc {

using Bytes = std::string;
using View = std::string_view;

inline void put8(Bytes &o, unsigned v) { o += char(v); }
inline void put16(Bytes &o, unsigned v) { o += char(v >> 8), o += char(v); }
inline void put24(Bytes &o, unsigned v) { o += char(v >> 16), put16(o, v); }
inline void put32(Bytes &o, uint32_t v) { put16(o, v >> 16), put16(o, v); }
inline void put64(Bytes &o, uint64_t v) { put32(o, uint32_t(v >> 32)), put32(o, uint32_t(v)); }
inline void set16(Bytes &o, size_t at, unsigned v) { o[at] = char(v >> 8), o[at + 1] = char(v); }

// Reads past the end give 0 and leave ok false: checked once, at the end.
struct In {
  View b;
  size_t at = 0;
  bool ok = true;
  size_t left() const { return b.size() - at; }
  uint8_t u8() { return at < b.size() ? uint8_t(b[at++]) : (ok = false, uint8_t(0)); }
  uint16_t u16() { const unsigned a = u8(); return uint16_t(a << 8 | u8()); }
  uint32_t u24() { const uint32_t a = u8(); return a << 16 | u16(); }
  uint32_t u32() { const uint32_t a = u16(); return a << 16 | u16(); }
  uint64_t u64() { const uint64_t a = u32(); return a << 32 | u32(); }
  View take(size_t n) {
    if (n > left()) return ok = false, View();
    at += n;
    return b.substr(at - n, n);
  }
};

} // namespace td::rtc
