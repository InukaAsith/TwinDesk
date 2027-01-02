// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Exercise the same capture class as the encoder on a real, covered Win32 window.
#include "../windows/share.cpp"
#include <cassert>
#include <iostream>

namespace {
LRESULT CALLBACK paint(HWND w, UINT message, WPARAM a, LPARAM b) {
  if (message == WM_PRINT || message == WM_PAINT) {
    PAINTSTRUCT ps{};
    HDC dc = message == WM_PRINT ? reinterpret_cast<HDC>(a) : BeginPaint(w, &ps);
    RECT r{};
    GetClientRect(w, &r);
    HBRUSH brush = CreateSolidBrush(RGB(40, 120, 220));
    FillRect(dc, &r, brush);
    DeleteObject(brush);
    if (message == WM_PAINT) EndPaint(w, &ps);
    return 0;
  }
  return DefWindowProcW(w, message, a, b);
}
}
int main() {
  WNDCLASSW cls{};
  cls.lpfnWndProc = paint;
  cls.lpszClassName = L"TwinDeskCaptureTest";
  cls.hInstance = GetModuleHandleW(nullptr);
  assert(RegisterClassW(&cls));
  HWND w = CreateWindowW(cls.lpszClassName, L"Test", WS_POPUP | WS_VISIBLE, 20, 20, 320, 200, nullptr, nullptr, cls.hInstance, nullptr);
  assert(w);
  HWND cover = CreateWindowW(L"STATIC", L"Cover", WS_POPUP | WS_VISIBLE | SS_BLACKRECT, 0, 0, 640, 480, nullptr, nullptr, cls.hInstance, nullptr);
  assert(cover);
  td::ShareOptions options;
  options.cursor = false;
  options.window = uintptr_t(w);
  td::Screen capture;
  assert(capture.open(options));
  for (int width : {320, 480, 240}) {
    assert(SetWindowPos(w, HWND_BOTTOM, 20, 20, width, 200, SWP_NOACTIVATE));
    assert(capture.bounds() && capture.w == width && capture.h == 200);
    // Its first picture can be from before it was painted: the painted one comes, in 5 seconds at most.
    bool painted = false;
    for (const ULONGLONG end = GetTickCount64() + 5000; !painted && GetTickCount64() < end;) {
      InvalidateRect(w, nullptr, FALSE);
      UpdateWindow(w);
      if (!capture.changed(100)) continue;
      capture.compose();
      assert(capture.read([&](const uint8_t *pixels, int stride) {
        const auto p = pixels + stride * 40 + 40 * 4;
        painted = p[0] == 220 && p[1] == 120 && p[2] == 40;
      }));
    }
    assert(painted);
  }
  DestroyWindow(w);
  assert(!capture.bounds());
  DestroyWindow(cover);
  options.window = uintptr_t(GetDesktopWindow());
  td::Screen desktop;
  assert(!desktop.open(options));
  std::cout << "Covered window captured and resized, closed window and desktop refused\n";
}
