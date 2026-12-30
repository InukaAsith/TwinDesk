// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Between an encoder and what carries its pictures: when to encode, how large, and when it has to be a key frame.
#pragma once
#include "tdstream.h"
#include <cstddef>
#include <cstdint>
#include <mutex>

namespace td {

// Another way than TdStream (rtc.cpp): the same questions as tds_next and tds_push. Called on the encoder's threads.
class Way {
public:
  virtual ~Way() = default;
  virtual bool next(size_t &bytes, uint32_t &refs) = 0;
  virtual uint32_t push(uint64_t captureUs, bool key, const uint8_t *data, size_t len) = 0;
  virtual bool asks() = 0; // a key frame is wanted now, also of a screen that stands still
};
struct To { // where a Share's pictures go
  tds *s = nullptr;
  Way *w = nullptr;
  bool strict = false; // as tds_strict
  To(tds *x) : s(x) {}
  To(Way *x) : w(x) {}
};

class Gate {
public:
  explicit Gate(To to) : to_(to) {}

  bool asked() const { return to_.w; } // can it ask at all? TdStream keeps what it needs itself
  bool asks() const { return to_.w && to_.w->asks(); }

  // Room for a picture now? key: it has to be a key frame (the first, or the viewer lost its way). After a
  // yes comes push, or failed.
  bool ask(size_t &bytes, bool &key) {
    std::lock_guard<std::mutex> l(m_);
    uint32_t refs = 0;
    if (to_.w ? !to_.w->next(bytes, refs) : !tds_next(to_.s, &bytes, &refs)) return false;
    // While the key frame asked for is still in the encoder, the next pictures are drawn on it anyway.
    key = !coming_ && (!last_ || refs != last_);
    if (key) coming_ = true, others_ = 0;
    return true;
  }
  void failed(bool key) {
    std::lock_guard<std::mutex> l(m_);
    if (key) coming_ = false;
  }
  // The encoder's output, in the order it was asked for. key: it is one, asked for or not.
  void push(uint64_t captureUs, bool key, const uint8_t *data, size_t len) {
    std::lock_guard<std::mutex> l(m_);
    // A few were in the encoder before it; one that never makes it is asked again, as nothing else helps the viewer.
    if (key || (to_.strict && coming_ && ++others_ > 8)) coming_ = false;
    if (const uint32_t id = to_.w ? to_.w->push(captureUs, key, data, len) : tds_push(to_.s, uint32_t(captureUs), key ? 0 : last_, data, len)) last_ = id;
  }

private:
  const To to_;
  std::mutex m_;
  uint32_t last_ = 0;
  bool coming_ = false;
  int others_ = 0; // pictures since it was asked for a key frame
};

} // namespace td
