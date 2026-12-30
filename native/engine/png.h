// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pictures on Linux, through libpng, and on Windows, through WIC (windows/png_win.cpp): opened, made smaller, written, as Electron's
// nativeImage and shared/clipimage.js (pngOf, sigOf, the 40 high preview) have them. Any thread.
#pragma once
#include <memory>
#include <string>

namespace td::png {

struct Bitmap {
  unsigned w = 0, h = 0;
  std::string px; // BGRA, 8 bits each
};
using Ptr = std::shared_ptr<const Bitmap>;

Ptr open(const std::string &file); // null: no picture, a broken one, or too many pixels (clip::fits)
bool whole(const std::string &file); // down to its end mark (open looks)
Ptr sized(const Bitmap &b, unsigned w, unsigned h);
std::string write(const Bitmap &b, bool quick = false); // the pixels and nothing else; quick: a bigger file, sooner
std::string look(const Bitmap &b);
std::string thumb(const Bitmap &b); // a data: URL

} // namespace td::png
