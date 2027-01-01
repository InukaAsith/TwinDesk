// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Screen share codec (shared/screencodec.js): which encoder this computer sends its screen with, and the sizes a phone
// that zooms in may ask for. The order of the codecs and `steady` are tdrtc's (Peer::add, Peer::showAtOnce).
#pragma once
#include "json.h"
#include <cmath>
#include <cstring>
#include <cstdlib>

namespace td::screencodec {

// The mode to send with: TWINDESK_SCREEN_CODEC, else the setting, else H.264.
inline std::string mode(const std::string &setting) {
  const char *e = getenv("TWINDESK_SCREEN_CODEC");
  if (e && (!strcmp(e, "h264") || !strcmp(e, "h265"))) return e;
  return setting == "h265" ? setting : "h264";
}

struct Size { int width = 0, height = 0; };

// Keep the configured resolution as the baseline. Advertise only larger, aspect-preserving
// sizes within the capture source and the viewer's 4K detail limit.
inline std::vector<Size> detailSizes(double w, double h, int width, int height) {
  std::vector<Size> out;
  if (!(w > 0) || !(h > 0)) return out;
  const double most = std::floor(std::min({2160.0, h, 4096 * h / w}) / 2) * 2;
  for (const double t : {1440.0, most}) {
    if (!(t > height && t <= most) || (!out.empty() && out[0].height == t)) continue;
    const double x = std::floor(w * t / h / 2 + 0.5) * 2;
    if (x > width && x <= w) out.push_back({int(x), int(t)});
  }
  return out;
}

} // namespace td::screencodec
