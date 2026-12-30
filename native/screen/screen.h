// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's screen into TdStream, and out of it into a window. One implementation per system
// (mac/, later windows/ and linux/), each on the system's own capture, encoder and decoder.
#pragma once
#include "tdstream.h"
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace td {

// µs on the clock the stamps use.
uint64_t clockUs();

struct ShareOptions {
  uint32_t display = 0; // the system's id; 0: the main one
  int width = 0, height = 0; // 0: as the display is
  int fps = 60;
  bool h265 = true; // where it's in hardware; else H.264
  bool cursor = true;
  // Linux. X11: the part of the screen (0 wide: all of it). Wayland: the portal's stream (fd -1: PipeWire's own).
  int x = 0, y = 0, w = 0, h = 0;
  int pipewireFd = -1;
  uint32_t pipewireNode = 0;
};

struct ShareStats {
  uint64_t captured = 0, encoded = 0, left = 0; // left: the line or the encoder was busy, a newer one came
  double encodeMs = 0;                           // the last one
  bool hardware = false;
  uint8_t codec = 0;
};

class Share {
public:
  virtual ~Share() = default;
  virtual ShareStats stats() const = 0;
  // Starts on its own; error() is empty while it's well.
  virtual std::string error() const = 0;
  static std::unique_ptr<Share> start(tds *stream, const ShareOptions &);
};

class View {
public:
  virtual ~View() = default;
  // A frame from TdStream's callback. False: not decodable (a key frame is needed).
  virtual bool frame(const uint8_t *data, size_t len, uint32_t captureUs) = 0;
  // After each picture is decoded: its capture stamp and size. On the decoder's thread.
  std::function<void(uint32_t captureUs, int w, int h)> decoded;
  // window false: only decodes (tests).
  static std::unique_ptr<View> make(bool window, const std::string &title);
};

} // namespace td
