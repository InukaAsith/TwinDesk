// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdloop on Windows (measure.h), with a moving page of text.
#include "win.h"
#include "../measure.h"
#include <chrono>
#include <thread>
#include <mmsystem.h>

int main(int argc, char **argv) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  timeBeginPeriod(1);
  const td::Args a(argc, argv);
  const int sw = GetSystemMetrics(SM_CXSCREEN), sh = GetSystemMetrics(SM_CYSCREEN);
  WNDCLASSW c{};
  c.lpfnWndProc = DefWindowProcW;
  c.hInstance = GetModuleHandleW(nullptr);
  c.lpszClassName = L"TwinDeskPage";
  RegisterClassW(&c);
  HWND w = CreateWindowExW(WS_EX_NOACTIVATE, c.lpszClassName, L"", WS_POPUP | WS_VISIBLE, 0, 0, sw, sh, nullptr, nullptr, c.hInstance, nullptr);
  HDC to = GetDC(w), mem = CreateCompatibleDC(to);
  SelectObject(mem, CreateCompatibleBitmap(to, sw, sh));
  SelectObject(mem, CreateFontW(-14, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, FIXED_PITCH, L"Consolas"));
  HBRUSH paper = CreateSolidBrush(RGB(0xf4, 0xf1, 0xea));
  SetBkMode(mem, TRANSPARENT);
  auto turn = std::chrono::steady_clock::now();
  return td::measure(a, {}, [&](int n) {
    const RECT all{0, 0, sw, sh};
    FillRect(mem, &all, paper);
    for (int y = 0; y * 17 < sh; y++) {
      char s[200];
      const int k = y + n, len = snprintf(s, sizeof s, "%06d  const auto row%d = stream.next(%d) * %d; // TdStream, line %d of the moving page, %d", k, k % 97, k * 31 % 1009, k * 7 % 613, k, k * 17 % 4099);
      SetTextColor(mem, COLORREF(unsigned(k) * 2654435761u >> 9 & 0x7f7f7f));
      TextOutA(mem, 12 + k % 5 * 18, y * 17, s, len);
    }
    BitBlt(to, 0, 0, sw, sh, mem, 0, 0, SRCCOPY);
    GdiFlush();
    MSG m;
    while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&m);
    std::this_thread::sleep_until(turn += std::chrono::microseconds(1000000 / a.fps));
  });
}
