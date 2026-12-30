// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a TdStream frame holds, the same on every system: 8 bytes, then the encoder's output as Annex B
// (every NAL behind 00 00 00 01; the parameter sets before each key frame).
//   0 codec (1 H.264, 2 H.265) | 1 flags (1: key frame) | 2..4 width | 4..6 height | 6..8 zero   (little-endian)
#pragma once
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <vector>

namespace td {

enum : uint8_t { H264 = 1, H265 = 2 };

struct Picture {
  uint8_t codec = 0;
  bool key = false;
  uint16_t w = 0, h = 0;
  const uint8_t *data = nullptr;
  size_t len = 0;
};
constexpr size_t kHead = 8;

inline void putHead(std::vector<uint8_t> &out, uint8_t codec, bool key, int w, int h) {
  const uint8_t b[kHead] = {codec, uint8_t(key), uint8_t(w), uint8_t(w >> 8), uint8_t(h), uint8_t(h >> 8), 0, 0};
  out.insert(out.end(), b, b + kHead);
}

inline bool read(const uint8_t *d, size_t n, Picture &p) {
  if (n <= kHead || (d[0] != H264 && d[0] != H265)) return false;
  p.codec = d[0];
  p.key = d[1] & 1;
  p.w = uint16_t(d[2] | d[3] << 8);
  p.h = uint16_t(d[4] | d[5] << 8);
  p.data = d + kHead;
  p.len = n - kHead;
  return p.w && p.h;
}

struct Nal {
  const uint8_t *data;
  size_t len;
};

// The NALs of an Annex B buffer (3 and 4 byte start codes).
inline std::vector<Nal> nals(const uint8_t *d, size_t n) {
  std::vector<Nal> out;
  size_t from = 0;
  bool in = false;
  for (size_t i = 0; i + 3 <= n;) {
    if (d[i + 2] > 1) { i += 3; continue; }
    if (d[i] == 0 && d[i + 1] == 0 && d[i + 2] == 1) {
      if (in) {
        size_t end = i;
        while (end > from && d[end - 1] == 0) end--;
        if (end > from) out.push_back({d + from, end - from});
      }
      from = i + 3;
      in = true;
      i += 3;
    } else {
      i++;
    }
  }
  if (in && n > from) out.push_back({d + from, n - from});
  return out;
}

inline int nalType(uint8_t codec, const Nal &n) { return codec == H264 ? n.data[0] & 31 : (n.data[0] >> 1) & 63; }
inline bool isParameter(uint8_t codec, int type) { return codec == H264 ? type == 7 || type == 8 : type >= 32 && type <= 34; }

} // namespace td
