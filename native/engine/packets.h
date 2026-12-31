// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// scrcpy's packets, as a phone's own capture, an iPhone's cable and another computer send them too: twelve bytes, then a frame, or the
// picture's size in those twelve. A frame's bytes are copied once: straight to where they stay.
#pragma once
#include "scrcpy.h"

namespace td {

class Packets {
public:
  enum Fed { More, Stopped, Rubbish }; // Stopped: size or frame said so
  static constexpr size_t kMost = 8u << 20;
  void clear() { buf_.clear(), head_ = false; }
  // size(w, h), frame(Scrcpy::Frame &&): each says whether to go on; false: this may be gone by then.
  template <class S, class F> Fed feed(std::string_view b, S &&size, F &&frame) {
    size_t at = 0;
    const auto fill = [&](size_t n) {
      const size_t k = std::min(n - buf_.size(), b.size() - at);
      buf_.append(b.substr(at, k)), at += k;
      return buf_.size() == n;
    };
    for (;;) {
      if (!head_) {
        if (!fill(12)) return More;
        const std::string h = std::exchange(buf_, {});
        if (uint8_t(h[0]) & 0x80) {
          const uint32_t w = uint32_t(big(h, 4, 4)), t = uint32_t(big(h, 8, 4));
          if (w && t && w < 16384 && t < 16384 && !size(w, t)) return Stopped;
          continue;
        }
        want_ = size_t(big(h, 8, 4)), flags_ = big(h, 0, 8);
        if (want_ > kMost) return Rubbish;
        head_ = true;
      } else {
        if (!fill(want_)) return More;
        head_ = false;
        Scrcpy::Frame f;
        f.config = flags_ >> 62 & 1, f.key = flags_ >> 61 & 1, f.pts = int64_t(flags_ & (kKey - 1)), f.data = std::exchange(buf_, {});
        if (!frame(std::move(f))) return Stopped;
      }
    }
  }
  static std::string size(uint32_t w, uint32_t h) { return std::string("\x80\0\0\0", 4) + be(w, 4) + be(h, 4); }
  static std::string packet(const Scrcpy::Frame &f) {
    std::string o = be(f.config ? kConfig : (uint64_t(std::max<int64_t>(0, f.pts)) & (kKey - 1)) | (f.key ? kKey : 0), 8) + be(f.data.size(), 4);
    return o.reserve(o.size() + f.data.size()), o += f.data;
  }

private:
  static constexpr uint64_t kKey = uint64_t(1) << 61, kConfig = uint64_t(1) << 62;
  static uint64_t big(const std::string &b, size_t at, int n) {
    uint64_t v = 0;
    for (int k = 0; k < n; k++) v = v << 8 | uint8_t(b[at + size_t(k)]);
    return v;
  }
  static std::string be(uint64_t v, int n) {
    std::string o;
    while (n--) o += char(v >> (n * 8) & 255);
    return o;
  }
  std::string buf_;
  size_t want_ = 0; // of the frame that's coming, once its head is in
  bool head_ = false;
  uint64_t flags_ = 0;
};

} // namespace td
