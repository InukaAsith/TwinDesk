// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Frame generation in the viewer's SDL renderer, with its OpenGL. Without OpenGL (ES) 3 it stays off.
#pragma once
#include "../framegen.h"
#include <SDL.h>
#include <memory>

namespace td {

class FrameGen {
public:
  explicit FrameGen(SDL_Renderer *r);
  ~FrameGen();
  bool ok() const { return bool(gl_); }
  void came(SDL_Texture *picture, int w, int h, double now);
  SDL_Texture *refresh(double now); // what to show from now on; null: as it was
  SDL_Texture *now() const { return now_; }

private:
  struct Gl;
  bool sized(int w, int h);
  SDL_Renderer *const r_;
  std::unique_ptr<Gl> gl_;
  FrameTimes times_;
  SDL_Texture *frames_[2] = {}, *out_ = nullptr, *now_ = nullptr; // the older, the newer
  int w_ = 0, h_ = 0;
};

} // namespace td
