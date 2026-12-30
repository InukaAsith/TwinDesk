// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Between an encoder and TdStream: when to encode, how large, and when it has to be a key frame.
#pragma once
#include "tdstream.h"
#include <cstddef>
#include <cstdint>
#include <mutex>

namespace td {

class Gate {
public:
  explicit Gate(tds *s) : s_(s) {}

  // Room for a picture now? key: it has to be a key frame (the first, or the viewer lost its way). After a
  // yes comes push, or failed.
  bool ask(size_t &bytes, bool &key) {
    std::lock_guard<std::mutex> l(m_);
    uint32_t refs = 0;
    if (!tds_next(s_, &bytes, &refs)) return false;
    // While the key frame asked for is still in the encoder, the next pictures are drawn on it anyway.
    key = !coming_ && (!last_ || refs != last_);
    if (key) coming_ = true;
    return true;
  }
  void failed(bool key) {
    std::lock_guard<std::mutex> l(m_);
    if (key) coming_ = false;
  }
  // The encoder's output, in the order it was asked for. key: it is one, asked for or not.
  void push(uint64_t captureUs, bool key, const uint8_t *data, size_t len) {
    std::lock_guard<std::mutex> l(m_);
    if (key) coming_ = false;
    if (const uint32_t id = tds_push(s_, uint32_t(captureUs), key ? 0 : last_, data, len)) last_ = id;
  }

private:
  tds *s_;
  std::mutex m_;
  uint32_t last_ = 0;
  bool coming_ = false;
};

} // namespace td
