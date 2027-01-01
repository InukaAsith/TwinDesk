// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../overlay.h"
#include <algorithm>
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "user32.lib")

namespace td {
namespace {
struct Gdi final : Fonts {
  Ink text(const std::string &t, double px, double line, bool mono, int most, bool one) override {
    Ink out;
    std::wstring w(t.size() + 1, 0);
    w.resize(size_t(std::max(0, MultiByteToWideChar(CP_UTF8, 0, t.c_str(), int(t.size()), &w[0], int(w.size())))));
    const HDC dc = CreateCompatibleDC(nullptr);
    const HFONT f = CreateFontW(-std::max(1, int(px + 0.5)), 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, OUT_TT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, DEFAULT_PITCH, mono ? L"Consolas" : L"Segoe UI");
    const HGDIOBJ oldFont = SelectObject(dc, f);
    TEXTMETRICW m{};
    GetTextMetricsW(dc, &m);
    const int own = std::max(1, int(m.tmHeight)), each = std::max(1, int(px * line + 0.5));
    RECT r{0, 0, most > 0 ? most : 32000, 32000};
    const UINT how = DT_NOPREFIX | (mono ? DT_LEFT : DT_CENTER) | (one ? DT_SINGLELINE | (most > 0 ? DT_END_ELLIPSIS : 0) : DT_WORDBREAK);
    DrawTextW(dc, w.c_str(), int(w.size()), &r, how | DT_CALCRECT);
    if (most > 0) r.right = std::min<LONG>(r.right, most);
    const int lines = std::max(1, int(r.bottom) / own), high = own * lines;
    out.w = std::max(1, int(r.right)), out.h = each * lines;
    BITMAPINFO b{};
    b.bmiHeader.biSize = sizeof b.bmiHeader, b.bmiHeader.biWidth = out.w, b.bmiHeader.biHeight = -high, b.bmiHeader.biPlanes = 1, b.bmiHeader.biBitCount = 32;
    void *bits = nullptr;
    const HBITMAP map = CreateDIBSection(dc, &b, DIB_RGB_COLORS, &bits, nullptr, 0);
    out.a.assign(size_t(out.w) * out.h, 0);
    if (map) {
      const HGDIOBJ oldMap = SelectObject(dc, map);
      SetTextColor(dc, RGB(255, 255, 255)), SetBkMode(dc, TRANSPARENT);
      RECT to{0, 0, out.w, high};
      DrawTextW(dc, w.c_str(), int(w.size()), &to, how);
      GdiFlush();
      // A line is as high as the page has it, its text in the middle.
      const auto *from = static_cast<const uint32_t *>(bits);
      for (int n = 0; n < lines; n++)
        for (int y = 0; y < own; y++) {
          const int at = n * each + (each - own) / 2 + y;
          if (at < 0 || at >= out.h) continue;
          for (int x = 0; x < out.w; x++) if (const uint8_t a = uint8_t(from[size_t(n * own + y) * out.w + x] >> 8)) out.a[size_t(at) * out.w + x] = a;
        }
      SelectObject(dc, oldMap), DeleteObject(map);
    }
    SelectObject(dc, oldFont), DeleteObject(f), DeleteDC(dc);
    return out;
  }
};
} // namespace
std::unique_ptr<Fonts> Fonts::make() { return std::make_unique<Gdi>(); }
} // namespace td
